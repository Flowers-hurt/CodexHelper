'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const patcher = require('./lib/patcher');
const sys = require('./lib/system');

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 584,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#10161F',
    title: 'Codex 生图修复器',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // 开发用：SCREENSHOT_PATH=/tmp/x.png npm start 会截图后自动退出
  if (process.env.SCREENSHOT_PATH) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.SCREENSHOT_PATH, img.toPNG());
        app.quit();
      }, 2500);
    });
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------- IPC ----------

ipcMain.handle('status:get', async () => {
  const configPath = sys.getConfigPath();
  const exists = fs.existsSync(configPath);
  let analysis = null;
  if (exists) {
    try {
      analysis = patcher.analyze(fs.readFileSync(configPath, 'utf8'));
    } catch (e) {
      analysis = { ok: false, error: 'read-failed', detail: String(e.message || e) };
    }
  }
  const processes = await sys.detectProcesses();
  return { platform: process.platform, configPath, exists, analysis, processes };
});

ipcMain.handle('config:reveal', () => {
  const p = sys.getConfigPath();
  if (fs.existsSync(p)) shell.showItemInFolder(p);
  else shell.openPath(path.dirname(p));
});

let fixing = false;
ipcMain.handle('fix:run', async (event) => {
  if (fixing) return { ok: false, error: 'busy' };
  fixing = true;
  const log = (msg) => { try { event.sender.send('fix:log', msg); } catch {} };
  try {
    const configPath = sys.getConfigPath();
    if (!fs.existsSync(configPath)) {
      log(`未找到配置文件: ${configPath}`);
      return { ok: false, error: 'no-config' };
    }

    // 1. 优雅退出桌面端 / 结束 codex 进程
    const closedApps = await sys.stopAll(log);

    // 2. 打补丁
    const content = fs.readFileSync(configPath, 'utf8');
    const result = patcher.patch(content);
    if (result.error === 'no-provider') {
      log('配置中没有找到任何自定义 Provider（[model_providers.xxx] 段）。');
      return { ok: false, error: 'no-provider' };
    }
    if (result.error === 'provider-section-missing') {
      log(`model_provider = "${result.provider}"，但找不到对应的 [model_providers.${result.provider}] 段。`);
      return { ok: false, error: 'provider-section-missing' };
    }
    log(`当前使用的 Provider: ${result.provider}`);

    let backupPath = null;
    if (result.changed) {
      backupPath = sys.backupAndWrite(configPath, result.content);
      for (const c of result.changes) log(c);
      log(`已备份原配置: ${path.basename(backupPath)}`);
    } else {
      log('所有配置均已存在，无需修改。');
    }

    // 3. 重启之前退出的桌面端
    await sys.relaunchApps(closedApps, log);
    log('完成。请在新会话 / 新 task 中测试图片生成。');
    return { ok: true, changed: result.changed, changes: result.changes, backupPath };
  } catch (e) {
    log(`出错: ${String(e.message || e)}`);
    return { ok: false, error: 'exception', detail: String(e.message || e) };
  } finally {
    fixing = false;
  }
});
