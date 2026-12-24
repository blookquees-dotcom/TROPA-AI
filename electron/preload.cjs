const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tropaDesktop', {
  isDesktopApp: true,
  getPrefs: () => ipcRenderer.invoke('tropa:get-prefs'),
  setPrefs: (partial) => ipcRenderer.invoke('tropa:set-prefs', partial),
  getPermissions: () => ipcRenderer.invoke('tropa:get-permissions'),
  savePermissions: (store) => ipcRenderer.invoke('tropa:save-permissions', store),
  getMicAccessStatus: () => ipcRenderer.invoke('tropa:get-mic-access-status'),
  openWindowsPrivacyMic: () => ipcRenderer.invoke('tropa:open-windows-privacy-mic'),
  getDeviceInfo: () => ipcRenderer.invoke('tropa:get-device-info'),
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
  openExternalUrl: (url, options) => ipcRenderer.invoke('tropa:open-external-url', url, options),
  listTabs: () => ipcRenderer.invoke('tropa:list-tabs'),
  switchTab: (tabId) => ipcRenderer.invoke('tropa:switch-tab', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tropa:close-tab', tabId),
  readActiveTab: (tabId) => ipcRenderer.invoke('tropa:read-active-tab', tabId),
  inspectTab: (tabId) => ipcRenderer.invoke('tropa:inspect-tab', tabId),
  interactTab: (payload) => ipcRenderer.invoke('tropa:interact-tab', payload),
  captureScreenshot: (payload) => ipcRenderer.invoke('tropa:capture-screenshot', payload),
  openEditor: (payload) => ipcRenderer.invoke('tropa:open-editor', payload),
  openLocalPath: (targetPath) => ipcRenderer.invoke('tropa:open-local-path', targetPath),
  trashItem: (targetPath) => ipcRenderer.invoke('tropa:trash-item', targetPath),
  launchApp: (appName) => ipcRenderer.invoke('tropa:launch-app', appName),
  closeApp: (appName) => ipcRenderer.invoke('tropa:close-app', appName),
  mediaControl: (action) => ipcRenderer.invoke('tropa:media-control', action),
  mediaStatus: () => ipcRenderer.invoke('tropa:media-status'),
  systemPower: (payload) => ipcRenderer.invoke('tropa:system-power', payload),
  listWindows: () => ipcRenderer.invoke('tropa:list-windows'),
  focusWindow: (titleContains) => ipcRenderer.invoke('tropa:focus-window', titleContains),
  runCommand: (payload) => ipcRenderer.invoke('tropa:run-command', payload),
  stopCommand: () => ipcRenderer.invoke('tropa:stop-command'),
  restoreWindow: () => ipcRenderer.invoke('tropa:restore-window'),
  quitApp: () => ipcRenderer.invoke('tropa:quit-app'),
  getWindowsCursorStatus: () => ipcRenderer.invoke('tropa:get-windows-cursor-status'),
  importCursorFile: () => ipcRenderer.invoke('tropa:import-cursor-file'),
  applyWindowsCursor: (payload) => ipcRenderer.invoke('tropa:apply-windows-cursor', payload),
  restoreWindowsCursor: () => ipcRenderer.invoke('tropa:restore-windows-cursor'),
  setPillVisible: (visible, options) => ipcRenderer.invoke('tropa:set-pill-visible', visible, options),
  getPillStatus: () => ipcRenderer.invoke('tropa:get-pill-status'),
  movePillWindow: (x, y) => ipcRenderer.invoke('tropa:move-pill-window', x, y),
  resizePillWindow: (width, height) => ipcRenderer.invoke('tropa:resize-pill-window', width, height),
  wakePill: (reason) => ipcRenderer.invoke('tropa:wake-pill', reason),
  setPillIgnoreMouse: (ignore) => ipcRenderer.invoke('tropa:set-pill-ignore-mouse', ignore),
  alarmsList: () => ipcRenderer.invoke('tropa:alarms-list'),
  alarmsUpsert: (alarm) => ipcRenderer.invoke('tropa:alarms-upsert', alarm),
  alarmsSync: (alarms) => ipcRenderer.invoke('tropa:alarms-sync', alarms),
  alarmsDelete: (alarmId) => ipcRenderer.invoke('tropa:alarms-delete', alarmId),
  alarmsTestSound: () => ipcRenderer.invoke('tropa:alarms-test-sound'),
  findInstalledApps: (query) => ipcRenderer.invoke('tropa:find-installed-apps', query),
  visualAutomate: (payload) => ipcRenderer.invoke('tropa:visual-automate', payload),
  getLocalModelsDir: () => ipcRenderer.invoke('tropa:get-local-models-dir'),
  openLocalModelsDir: () => ipcRenderer.invoke('tropa:open-local-models-dir'),
  pickModelFile: () => ipcRenderer.invoke('tropa:pick-model-file'),
  pickModelFolder: () => ipcRenderer.invoke('tropa:pick-model-folder'),
  onCursorVisibility: (callback) => {
    const listener = (_event, visible) => callback(Boolean(visible));
    ipcRenderer.on('tropa:cursor-visibility', listener);
    return () => ipcRenderer.removeListener('tropa:cursor-visibility', listener);
  },
  onOpenLiveCall: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('tropa:open-live-call', listener);
    return () => ipcRenderer.removeListener('tropa:open-live-call', listener);
  },
  onPillWake: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('tropa:pill-wake', listener);
    return () => ipcRenderer.removeListener('tropa:pill-wake', listener);
  },
  onPillVisibilityChanged: (callback) => {
    const listener = (_event, visible) => callback(Boolean(visible));
    ipcRenderer.on('tropa:pill-visibility-changed', listener);
    return () => ipcRenderer.removeListener('tropa:pill-visibility-changed', listener);
  },
  onAlarmFired: (callback) => {
    const listener = (_event, alarm) => callback(alarm);
    ipcRenderer.on('tropa:alarm-fired', listener);
    return () => ipcRenderer.removeListener('tropa:alarm-fired', listener);
  },
});
