'use strict';

// 跨平台系统操作：配置路径、进程检测/退出/重启、备份写回
const os = require('os');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getConfigPath() {
  const dir = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(dir, 'config.toml');
}

// ---------- 进程检测 ----------
// 返回 { desktopApps: ['ChatGPT', ...], codexCli: true/false }
async function detectProcesses() {
  const result = { desktopApps: [], codexCli: false };
  if (process.platform === 'darwin' || process.platform === 'linux') {
    if (process.platform === 'darwin') {
      for (const app of ['ChatGPT', 'Codex']) {
        const r = await run('pgrep', ['-xq', app]);
        if (r.code === 0) result.desktopApps.push(app);
      }
    }
    const r = await run('pgrep', ['-x', 'codex']);
    result.codexCli = r.code === 0;
  } else if (process.platform === 'win32') {
    const ps = (script) => run('powershell.exe', ['-NoProfile', '-Command', script]);
    const a = await ps("(Get-Process -Name 'ChatGPT*' -ErrorAction SilentlyContinue) -ne $null");
    if (a.stdout.trim() === 'True') result.desktopApps.push('ChatGPT');
    const c = await ps("(Get-Process -Name 'codex*' -ErrorAction SilentlyContinue) -ne $null");
    result.codexCli = c.stdout.trim() === 'True';
  }
  return result;
}

// ---------- 优雅退出桌面端 + 清理 codex 进程 ----------
// 新版 ChatGPT 桌面端内置 codex(app-server)，直接杀 codex 进程会让 App
// 弹出"意外停止"，所以桌面端必须先走优雅退出。
async function stopAll(log) {
  const before = await detectProcesses();

  for (const app of before.desktopApps) {
    log(`检测到 ${app} 桌面端正在运行，正在优雅退出...`);
    if (process.platform === 'darwin') {
      await run('osascript', ['-e', `tell application "${app}" to quit`]);
    } else if (process.platform === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-Command',
        `Get-Process -Name '${app}*' -ErrorAction SilentlyContinue | ForEach-Object { $null = $_.CloseMainWindow() }`]);
    }
  }
  if (before.desktopApps.length) {
    for (let i = 0; i < 10; i++) {
      await sleep(1000);
      const now = await detectProcesses();
      if (now.desktopApps.length === 0) break;
    }
    // 超时仍未退出则强制结束
    if (process.platform === 'darwin') {
      for (const app of before.desktopApps) await run('pkill', ['-9', '-x', app]);
    } else if (process.platform === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-Command',
        "Get-Process -Name 'ChatGPT*' -ErrorAction SilentlyContinue | Stop-Process -Force"]);
    }
    log('桌面端已退出。');
  }

  const after = await detectProcesses();
  if (after.codexCli) {
    log('正在结束残留的 codex 进程...');
    if (process.platform === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-Command',
        "Get-Process -Name 'codex*' -ErrorAction SilentlyContinue | Stop-Process -Force"]);
    } else {
      await run('pkill', ['-x', 'codex']);
      await sleep(1000);
      await run('pkill', ['-9', '-x', 'codex']);
    }
    log('codex 进程已结束。');
  } else if (!before.desktopApps.length) {
    log('Codex / ChatGPT 均未在运行。');
  }
  return before.desktopApps;
}

async function relaunchApps(apps, log) {
  for (const app of apps) {
    if (process.platform === 'darwin') {
      await run('open', ['-a', app]);
      log(`已重新启动 ${app}。`);
    } else if (process.platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-Command',
        "$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'ChatGPT.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1; if ($exe) { Start-Process $exe.FullName; 'ok' }"]);
      if (r.stdout.includes('ok')) log(`已重新启动 ${app}。`);
      else log(`请手动重新打开 ${app}。`);
    }
  }
}

// ---------- 备份 + 写回 ----------
function backupAndWrite(configPath, newContent) {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const backupPath = `${configPath}.bak.${stamp}`;
  fs.copyFileSync(configPath, backupPath);
  fs.writeFileSync(configPath, newContent, 'utf8');
  return backupPath;
}

module.exports = { getConfigPath, detectProcesses, stopAll, relaunchApps, backupAndWrite };
