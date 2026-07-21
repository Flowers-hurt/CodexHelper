'use strict';

// 用 Electron 离屏渲染 scripts/icon.html，输出 build/icon-1024.png（透明背景）
// 运行: npx electron scripts/render-icon.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  win.loadFile(path.join(__dirname, 'icon.html'));
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
      const out = path.join(__dirname, '..', 'build', 'icon-1024.png');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, img.toPNG());
      console.log('written:', out, img.getSize());
      app.quit();
    }, 800);
  });
});
