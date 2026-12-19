const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tropaDesktop', {
  isDesktopApp: true,
  getPrefs: () => ipcRenderer.invoke('tropa:get-prefs'),
  setPrefs: (partial) => ipcRenderer.invoke('tropa:set-prefs', partial),
  restoreWindow: () => ipcRenderer.invoke('tropa:restore-window'),
  quitApp: () => ipcRenderer.invoke('tropa:quit-app'),
  onOpenLiveCall: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('tropa:open-live-call', listener);
    return () => ipcRenderer.removeListener('tropa:open-live-call', listener);
  },
});
