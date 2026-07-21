'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getStatus: () => ipcRenderer.invoke('status:get'),
  runFix: () => ipcRenderer.invoke('fix:run'),
  revealConfig: () => ipcRenderer.invoke('config:reveal'),
  onFixLog: (cb) => {
    const listener = (_e, msg) => cb(msg);
    ipcRenderer.on('fix:log', listener);
    return () => ipcRenderer.removeListener('fix:log', listener);
  },
});
