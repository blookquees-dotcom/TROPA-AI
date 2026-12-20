const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  nativeImage,
  shell,
  systemPreferences,
  dialog,
  safeStorage,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const {
  getDesktopOAuthStatus,
  saveDesktopOAuthConfig,
  clearDesktopOAuthConfig,
  startDesktopGoogleOAuth,
  cancelActiveGoogleOAuth,
} = require('./googleOAuth.cjs');

let mainWindow = null;
let tray = null;
let backendProcess = null;
let isQuitting = false;

const PREFS_FILE = () => path.join(app.getPath('userData'), 'desktop-prefs.json');
const PERMISSIONS_FILE = () => path.join(app.getPath('userData'), 'permissions.json');

function readPermissions() {
  try {
    const file = PERMISSIONS_FILE();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    }
  } catch {
    // Return null if missing or invalid
  }
  return null;
}

function writePermissions(data) {
  try {
    if (data && typeof data === 'object') {
      fs.writeFileSync(PERMISSIONS_FILE(), JSON.stringify(data, null, 2), 'utf-8');
      return true;
    }
  } catch {
    // Ignore write failure
  }
  return false;
}

const DEFAULT_PREFS = {
  minimizeToTray: true,
  startMinimized: false,
  autoStartWindows: false,
  bridgeAutoStart: false,
};

function readPrefs() {
  try {
    const file = PREFS_FILE();
    if (fs.existsSync(file)) {
      return { ...DEFAULT_PREFS, ...JSON.parse(fs.readFileSync(file, 'utf-8')) };
    }
  } catch {
    // Fallback to defaults
  }
  return { ...DEFAULT_PREFS };
}

function writePrefs(next) {
  try {
    fs.writeFileSync(PREFS_FILE(), JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // Ignore write failure
  }
}

function getAppIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'public', 'icon.png'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return nativeImage.createFromPath(file);
    }
  }
  return nativeImage.createEmpty();
}

const http = require('http');

function waitForBackend(url, retries = 30) {
  return new Promise((resolve) => {
    const attempt = (left) => {
      http
        .get(url, (res) => {
          res.resume();
          resolve(true);
        })
        .on('error', () => {
          if (left <= 0) return resolve(false);
          setTimeout(() => attempt(left - 1), 250);
        });
    };
    attempt(retries);
  });
}

function resolveServerEntry() {
  if (app.isPackaged) {
    const packagedPath = path.join(process.resourcesPath, 'dist-server', 'server.js');
    if (fs.existsSync(packagedPath)) return packagedPath;
  }
  return path.join(__dirname, '..', 'dist-server', 'server.js');
}

function startLocalBackend() {
  const distServer = resolveServerEntry();
  if (!fs.existsSync(distServer)) return;

  const vaultFile = path.join(app.getPath('userData'), 'provider-vault.enc');
  backendProcess = spawn(process.execPath, [distServer], {
    cwd: path.dirname(distServer),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: '3000',
      TROPA_VAULT_FILE: vaultFile,
    },
    stdio: 'ignore',
    windowsHide: true,
  });
}

async function createWindow(startMinimized) {
  const icon = getAppIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    show: !startMinimized,
    backgroundColor: '#000000',
    title: 'TROPA AI 4.0',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        // Never send Firebase popup auth handler URLs to the external browser,
        // because /__/auth/handler requires window.opener and breaks outside a popup.
        if (parsed.pathname.startsWith('/__/auth/handler')) {
          return { action: 'deny' };
        }
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.TROPA_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const ready = await waitForBackend('http://127.0.0.1:3000/api/health');
    if (ready) {
      await mainWindow.loadURL('http://127.0.0.1:3000');
    } else {
      const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
      if (fs.existsSync(distIndex)) {
        await mainWindow.loadFile(distIndex);
      }
    }
  }

  mainWindow.on('close', (event) => {
    const prefs = readPrefs();
    if (!isQuitting && prefs.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  const icon = getAppIcon();
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('TROPA AI — Em execução em segundo plano');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Abrir TROPA AI',
      click: () => {
        if (!mainWindow) {
          createWindow(false);
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Iniciar Live Call',
      click: () => {
        if (!mainWindow) createWindow(false);
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('tropa:open-live-call');
      },
    },
    { type: 'separator' },
    {
      label: 'Sair do TROPA AI',
      click: () => {
        isQuitting = true;
        if (backendProcess) backendProcess.kill();
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    if (!mainWindow) createWindow(false);
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const prefs = readPrefs();
    const launchedMinimized = process.argv.includes('--minimized') || prefs.startMinimized;

    startLocalBackend();
    createWindow(launchedMinimized);
    createTray();

    ipcMain.handle('tropa:get-prefs', () => readPrefs());

    ipcMain.handle('tropa:set-prefs', (_event, partial) => {
      const next = { ...readPrefs(), ...(partial || {}) };
      writePrefs(next);
      if (typeof partial?.autoStartWindows === 'boolean') {
        app.setLoginItemSettings({
          openAtLogin: partial.autoStartWindows,
          args: next.startMinimized ? ['--minimized'] : [],
        });
      }
      return next;
    });

    ipcMain.handle('tropa:get-permissions', () => readPermissions());

    ipcMain.handle('tropa:save-permissions', (_event, store) => writePermissions(store));

    ipcMain.handle('tropa:get-mic-access-status', () => {
      try {
        if (typeof systemPreferences.getMediaAccessStatus === 'function') {
          return systemPreferences.getMediaAccessStatus('microphone');
        }
      } catch {
        // Not supported on this platform
      }
      return 'unknown';
    });

    ipcMain.handle('tropa:open-windows-privacy-mic', async () => {
      if (process.platform === 'win32') {
        await shell.openExternal('ms-settings:privacy-microphone');
        return true;
      }
      return false;
    });

    ipcMain.handle('tropa:set-tray-status', (_event, tooltip) => {
      if (tray && typeof tooltip === 'string' && tooltip.trim()) {
        tray.setToolTip(tooltip.trim().slice(0, 120));
        return true;
      }
      return false;
    });

    ipcMain.handle('tropa:google-oauth-status', () => {
      return getDesktopOAuthStatus(app.getPath('userData'), safeStorage);
    });

    ipcMain.handle('tropa:google-oauth-import-json', async () => {
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: 'Selecionar credencial Google OAuth (App para computador)',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { canceled: true };
      }
      try {
        const selectedFile = result.filePaths[0];
        const raw = fs.readFileSync(selectedFile, 'utf-8');
        const status = saveDesktopOAuthConfig(app.getPath('userData'), safeStorage, raw);
        return { canceled: false, ok: true, status };
      } catch (err) {
        return {
          canceled: false,
          ok: false,
          code: err?.code || 'OAUTH_IMPORT_FAILED',
          error: err?.message || 'Não foi possível importar o arquivo JSON.',
        };
      }
    });

    ipcMain.handle('tropa:google-oauth-clear-config', () => {
      clearDesktopOAuthConfig(app.getPath('userData'));
      return getDesktopOAuthStatus(app.getPath('userData'), safeStorage);
    });

    ipcMain.handle('tropa:google-oauth-signin', async (_event, extraScopes) => {
      const focusWindow = () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      };
      try {
        const tokens = await startDesktopGoogleOAuth({
          userDataDir: app.getPath('userData'),
          safeStorage,
          openExternal: (url) => shell.openExternal(url),
          onFocusWindow: focusWindow,
          extraScopes: Array.isArray(extraScopes) ? extraScopes : [],
        });
        return { ok: true, idToken: tokens.idToken, accessToken: tokens.accessToken };
      } catch (err) {
        return {
          ok: false,
          code: err?.code || 'OAUTH_FAILED',
          error: err?.message || 'Não foi possível concluir o login com Google.',
        };
      }
    });

    ipcMain.handle('tropa:google-oauth-cancel', () => {
      return cancelActiveGoogleOAuth();
    });

    ipcMain.handle('tropa:restore-window', () => {
      if (!mainWindow) createWindow(false);
      else {
        mainWindow.show();
        mainWindow.focus();
      }
      return true;
    });

    ipcMain.handle('tropa:quit-app', () => {
      isQuitting = true;
      cancelActiveGoogleOAuth();
      if (backendProcess) backendProcess.kill();
      app.quit();
      return true;
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    cancelActiveGoogleOAuth();
    if (backendProcess) backendProcess.kill();
  });

  app.on('window-all-closed', () => {
    const prefs = readPrefs();
    if (!prefs.minimizeToTray || isQuitting) {
      app.quit();
    }
  });
}
