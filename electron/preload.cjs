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
  getAuthorizedFolders: () => ipcRenderer.invoke('tropa:get-authorized-folders'),
  pickFolder: (addAuthorized = true) => ipcRenderer.invoke('tropa:pick-folder', addAuthorized),
  removeAuthorizedFolder: (folderPath) => ipcRenderer.invoke('tropa:remove-authorized-folder', folderPath),
  pickFiles: () => ipcRenderer.invoke('tropa:pick-files'),
  saveWorkspaceFile: (payload) => ipcRenderer.invoke('tropa:save-workspace-file', payload),
  openExternalUrl: (url) => ipcRenderer.invoke('tropa:open-external-url', url),
  openLocalPath: (targetPath) => ipcRenderer.invoke('tropa:open-local-path', targetPath),
  trashItem: (targetPath) => ipcRenderer.invoke('tropa:trash-item', targetPath),
  launchApp: (appName) => ipcRenderer.invoke('tropa:launch-app', appName),
  listWindows: () => ipcRenderer.invoke('tropa:list-windows'),
  focusWindow: (titleContains) => ipcRenderer.invoke('tropa:focus-window', titleContains),
  runCommand: (payload) => ipcRenderer.invoke('tropa:run-command', payload),
  stopCommand: () => ipcRenderer.invoke('tropa:stop-command'),
  restoreWindow: () => ipcRenderer.invoke('tropa:restore-window'),
  quitApp: () => ipcRenderer.invoke('tropa:quit-app'),
  onOpenLiveCall: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('tropa:open-live-call', listener);
    return () => ipcRenderer.removeListener('tropa:open-live-call', listener);
  },
});
