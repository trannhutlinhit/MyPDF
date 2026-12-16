/* Cầu nối an toàn giữa giao diện web và tiến trình chính của Electron. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  version: ipcRenderer.sendSync('app-version'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, file) => cb(file)),
  onUpdate: (cb) => ipcRenderer.on('update-status', (_e, s) => cb(s)),
  checkForUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  fetchAds: () => ipcRenderer.invoke('ads-fetch'),
});
