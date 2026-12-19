const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

let mainWindow = null;
let tray = null;
let backendProcess = null;
let isQuitting = false;

const PREFS_FILE = () => path.join(app.getPath('userData'), 'desktop-prefs.json');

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

function startLocalBackend() {
  const distServer = path.join(__dirname, '..', 'dist-server', 'server.js');
  if (!fs.existsSync(distServer)) return;

  backendProcess = spawn(process.execPath, [distServer], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: '3000',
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
    title: 'TROPA AI',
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
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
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
      if (backendProcess) backendProcess.kill();
      app.quit();
      return true;
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (backendProcess) backendProcess.kill();
  });

  app.on('window-all-closed', () => {
    const prefs = readPrefs();
    if (!prefs.minimizeToTray || isQuitting) {
      app.quit();
    }
  });
}
