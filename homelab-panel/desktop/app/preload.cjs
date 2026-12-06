// ---------------------------------------------------------------------------
//  پلِ امن بینِ پنجره و پروسهٔ اصلی
//  فقط همین چند کار از رابط کاربری قابلِ صدا زدن است — نه چیزِ بیشتری.
// ---------------------------------------------------------------------------
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cc', {
  getState: () => ipcRenderer.invoke('state'),
  getLogs: () => ipcRenderer.invoke('logs'),
  restart: () => ipcRenderer.invoke('restart'),
  openInBrowser: () => ipcRenderer.invoke('open-browser'),
  onServiceAdmin: (fn) => {
    const handler = (_event, url) => fn(url);
    ipcRenderer.on('show-service-admin', handler);
    return () => ipcRenderer.off('show-service-admin', handler);
  },
  openDataFolder: () => ipcRenderer.invoke('open-data'),
  offlineKitAvailable: process.platform === 'win32',
  openOfflineKit: () => ipcRenderer.invoke('open-offline-kit'),
  copyAppIntoData: () => ipcRenderer.invoke('copy-app-into-data'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  clearLogs: () => ipcRenderer.invoke('clear-logs'),

  // ترمینال: داخلِ برنامه یا در پنجرهٔ خودش
  popOutTerminal: () => ipcRenderer.invoke('terminal-popout'),
  dockTerminal: () => ipcRenderer.invoke('terminal-dock'),
  terminalPlace: () => ipcRenderer.invoke('terminal-place'),
  toggleFullScreen: () => ipcRenderer.invoke('terminal-fullscreen'),
  focusMain: () => ipcRenderer.invoke('focus-main'),

  updateApplied: () => ipcRenderer.invoke('update-applied'),
  relaunch: () => ipcRenderer.invoke('relaunch'),
  getAutostart: () => ipcRenderer.invoke('autostart'),
  setAutostart: (on) => ipcRenderer.invoke('set-autostart', on),

  getUi: () => ipcRenderer.invoke('get-ui'),
  setUi: (patch) => ipcRenderer.invoke('set-ui', patch),

  setupNeeded: () => ipcRenderer.invoke('setup-needed'),
  defaultDataDir: () => ipcRenderer.invoke('default-data-dir'),
  chooseFolder: (current) => ipcRenderer.invoke('choose-folder', current),
  saveSetup: (dir) => ipcRenderer.invoke('save-setup', dir),

  onLog: (fn) => {
    const handler = (_e, entry) => fn(entry);
    ipcRenderer.on('log', handler);
    return () => ipcRenderer.off('log', handler);
  },
  onStatus: (fn) => {
    const handler = (_e, s) => fn(s);
    ipcRenderer.on('status', handler);
    return () => ipcRenderer.off('status', handler);
  },
  onUpdateApplied: (fn) => {
    const handler = (_e, applied) => fn(applied);
    ipcRenderer.on('update-applied', handler);
    return () => ipcRenderer.off('update-applied', handler);
  },
  onTerminalPlace: (fn) => {
    const handler = (_e, place) => fn(place);
    ipcRenderer.on('terminal-place', handler);
    return () => ipcRenderer.off('terminal-place', handler);
  },
});
