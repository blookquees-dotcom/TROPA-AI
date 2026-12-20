const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tropaDesktop', {
  isDesktopApp: true,
  getPrefs: () => ipcRenderer.invoke('tropa:get-prefs'),
  setPrefs: (partial) => ipcRenderer.invoke('tropa:set-prefs', partial),
  getPermissions: () => ipcRenderer.invoke('tropa:get-permissions'),
  savePermissions: (store) => ipcRenderer.invoke('tropa:save-permissions', store),
  getMicAccessStatus: () => ipcRenderer.invoke('tropa:get-mic-access-status'),
  openWindowsPrivacyMic: () => ipcRenderer.invoke('tropa:open-windows-privacy-mic'),
  setTrayStatus: (tooltip) => ipcRenderer.invoke('tropa:set-tray-status', tooltip),
  getGoogleOAuthStatus: () => ipcRenderer.invoke('tropa:google-oauth-status'),
  importGoogleOAuthJson: () => ipcRenderer.invoke('tropa:google-oauth-import-json'),
  clearGoogleOAuthConfig: () => ipcRenderer.invoke('tropa:google-oauth-clear-config'),
  googleOAuthSignIn: (scopes) => ipcRenderer.invoke('tropa:google-oauth-signin', scopes),
  cancelGoogleOAuth: () => ipcRenderer.invoke('tropa:google-oauth-cancel'),
  restoreWindow: () => ipcRenderer.invoke('tropa:restore-window'),
  quitApp: () => ipcRenderer.invoke('tropa:quit-app'),
  onOpenLiveCall: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('tropa:open-live-call', listener);
    return () => ipcRenderer.removeListener('tropa:open-live-call', listener);
  },
});
