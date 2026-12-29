'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Ответы идут тем же каналом, что и события: у invoke канал свой, и ответ мог обогнать события, которые случились до него
// номера не с нуля, чтобы запоздавший ответ прошлой страницы не приняли за свой
let seq = Date.now() * 1000; const waits = new Map();
ipcRenderer.on('ret', (_, id, r) => { const w = waits.get(id); waits.delete(id); w?.(r); });
contextBridge.exposeInMainWorld('ide', {
  call: async (name, ...args) => { const r = await new Promise(ok => { const id = ++seq; waits.set(id, ok); ipcRenderer.send('call', id, name, args); }); if (r.error !== undefined) throw new Error(r.error); return r.ok; },
  on: f => ipcRenderer.on('ev', (_, name, data) => f(name, data)),
  pathOf: f => { const p = webUtils.getPathForFile(f); return process.platform === 'win32' ? p.replaceAll('\\', '/') : p; },
});
