'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('ide', {
  call: async (name, ...args) => { const r = await ipcRenderer.invoke('call', name, args); if (r.error !== undefined) throw new Error(r.error); return r.ok; },
  on: f => ipcRenderer.on('ev', (_, name, data) => f(name, data)),
  pathOf: f => { const p = webUtils.getPathForFile(f); return process.platform === 'win32' ? p.replaceAll('\\', '/') : p; },
});
