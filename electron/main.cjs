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
const { spawn, execFile } = require('child_process');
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
let activeCommandProcess = null;
let isQuitting = false;

const PREFS_FILE = () => path.join(app.getPath('userData'), 'desktop-prefs.json');
const PERMISSIONS_FILE = () => path.join(app.getPath('userData'), 'permissions.json');
const AUTH_FOLDERS_FILE = () => path.join(app.getPath('userData'), 'authorized-folders.json');
const WORKSPACE_DIR = () => path.join(app.getPath('userData'), 'workspace');

function readAuthorizedFolders() {
  try {
    const file = AUTH_FOLDERS_FILE();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.path === 'string') : [];
    }
  } catch {
    // Fallback empty
  }
  return [];
}

function writeAuthorizedFolders(list) {
  try {
    fs.writeFileSync(AUTH_FOLDERS_FILE(), JSON.stringify(list, null, 2), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

function isPathInsideAllowedRoots(candidatePath) {
  try {
    const resolved = path.resolve(String(candidatePath || ''));
    const roots = [WORKSPACE_DIR(), ...readAuthorizedFolders().map((f) => f.path)];
    return roots.some((root) => {
      const r = path.resolve(root);
      const prefix = r.endsWith(path.sep) ? r : r + path.sep;
      return resolved === r || resolved.startsWith(prefix);
    });
  } catch {
    return false;
  }
}

function killActiveCommand() {
  if (!activeCommandProcess) return false;
  try {
    const pid = activeCommandProcess.pid;
    if (process.platform === 'win32' && pid) {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      activeCommandProcess.kill('SIGTERM');
    }
  } catch {
    // Ignore kill error
  }
  activeCommandProcess = null;
  return true;
}

const WIN_APP_ALIASES = {
  notepad: { cmd: 'notepad.exe', args: [] },
  'bloco de notas': { cmd: 'notepad.exe', args: [] },
  calc: { cmd: 'calc.exe', args: [] },
  calculadora: { cmd: 'calc.exe', args: [] },
  explorer: { cmd: 'explorer.exe', args: [] },
  arquivos: { cmd: 'explorer.exe', args: [] },
  paint: { cmd: 'mspaint.exe', args: [] },
  cmd: { cmd: 'cmd.exe', args: [] },
  powershell: { cmd: 'powershell.exe', args: [] },
  terminal: { cmd: 'wt.exe', args: [] },
  vscode: { cmd: 'code', args: [] },
  'visual studio code': { cmd: 'code', args: [] },
  edge: { cmd: 'msedge.exe', args: [] },
  chrome: { cmd: 'chrome.exe', args: [] },
  'google chrome': { cmd: 'chrome.exe', args: [] },
  taskmgr: { cmd: 'taskmgr.exe', args: [] },
  'gerenciador de tarefas': { cmd: 'taskmgr.exe', args: [] },
  spotify: { cmd: 'explorer.exe', args: ['spotify:'] },
  configuracoes: { cmd: 'explorer.exe', args: ['ms-settings:'] },
  settings: { cmd: 'explorer.exe', args: ['ms-settings:'] },
  blender: { cmd: 'blender.exe', args: [] },
};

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
  const workspaceDir = WORKSPACE_DIR();
  fs.mkdirSync(workspaceDir, { recursive: true });
  backendProcess = spawn(process.execPath, [distServer], {
    cwd: path.dirname(distServer),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: '3000',
      TROPA_VAULT_FILE: vaultFile,
      TROPA_WORKSPACE_DIR: workspaceDir,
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
    title: 'TROPA AI 4.1',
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

    const getOAuthResourcesDir = () =>
      app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'build');

    ipcMain.handle('tropa:google-oauth-status', () => {
      return getDesktopOAuthStatus(app.getPath('userData'), safeStorage, getOAuthResourcesDir());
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
      return clearDesktopOAuthConfig(app.getPath('userData'), getOAuthResourcesDir());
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
          resourcesDir: getOAuthResourcesDir(),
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

    // ---- v4.1 Native Desktop Agent IPC Handlers ----
    ipcMain.handle('tropa:get-authorized-folders', () => readAuthorizedFolders());

    ipcMain.handle('tropa:pick-folder', async (_event, addAuthorized = true) => {
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: 'Selecionar pasta no Windows',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true };
      }
      const folderPath = path.resolve(result.filePaths[0]);
      if (addAuthorized) {
        const list = readAuthorizedFolders();
        if (!list.some((f) => path.resolve(f.path).toLowerCase() === folderPath.toLowerCase())) {
          list.push({
            path: folderPath,
            label: path.basename(folderPath) || folderPath,
            addedAt: new Date().toISOString(),
          });
          writeAuthorizedFolders(list);
        }
      }
      return { canceled: false, path: folderPath, authorizedFolders: readAuthorizedFolders() };
    });

    ipcMain.handle('tropa:remove-authorized-folder', (_event, folderPath) => {
      const target = path.resolve(String(folderPath || '')).toLowerCase();
      const next = readAuthorizedFolders().filter(
        (f) => path.resolve(f.path).toLowerCase() !== target
      );
      writeAuthorizedFolders(next);
      return next;
    });

    ipcMain.handle('tropa:pick-files', async () => {
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: 'Selecionar arquivos para enviar ao TROPA AI',
        properties: ['openFile', 'multiSelections'],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true, files: [] };
      }
      const files = [];
      for (const fp of result.filePaths.slice(0, 10)) {
        try {
          const stat = fs.statSync(fp);
          if (stat.size > 15 * 1024 * 1024) continue;
          const buf = fs.readFileSync(fp);
          files.push({
            name: path.basename(fp),
            size: stat.size,
            dataBase64: buf.toString('base64'),
          });
        } catch {
          // Skip unreadable file
        }
      }
      return { canceled: false, files };
    });

    ipcMain.handle('tropa:save-workspace-file', async (_event, payload) => {
      const relPath = typeof payload?.relativePath === 'string' ? payload.relativePath : '';
      const suggestedName = typeof payload?.filename === 'string' ? payload.filename : path.basename(relPath || 'arquivo');
      if (!relPath) return { canceled: true, ok: false, error: 'Caminho inválido.' };

      const wsRoot = path.resolve(WORKSPACE_DIR());
      const wsPrefix = wsRoot.endsWith(path.sep) ? wsRoot : wsRoot + path.sep;
      const srcAbs = path.resolve(wsRoot, relPath);
      if (!srcAbs.startsWith(wsPrefix) || !fs.existsSync(srcAbs)) {
        return { canceled: false, ok: false, error: 'Arquivo não encontrado no workspace.' };
      }

      const saveResult = await dialog.showSaveDialog(mainWindow || undefined, {
        title: 'Salvar arquivo em pasta do Windows',
        defaultPath: suggestedName,
      });
      if (saveResult.canceled || !saveResult.filePath) {
        return { canceled: true };
      }
      try {
        fs.copyFileSync(srcAbs, saveResult.filePath);
        return { canceled: false, ok: true, savedPath: saveResult.filePath };
      } catch (err) {
        return { canceled: false, ok: false, error: err?.message || 'Erro ao salvar arquivo.' };
      }
    });

    ipcMain.handle('tropa:open-external-url', async (_event, rawUrl) => {
      try {
        const parsed = new URL(String(rawUrl || ''));
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return { ok: false, error: 'Apenas URLs HTTP/HTTPS são permitidas.' };
        }
        if (parsed.pathname.startsWith('/__/auth/handler')) {
          return { ok: false, error: 'URL de autenticação bloqueada.' };
        }
        await shell.openExternal(parsed.toString());
        return { ok: true, url: parsed.toString() };
      } catch {
        return { ok: false, error: 'URL inválida.' };
      }
    });

    ipcMain.handle('tropa:open-local-path', async (_event, rawPath) => {
      const target = path.resolve(String(rawPath || ''));
      if (!isPathInsideAllowedRoots(target)) {
        return { ok: false, error: 'Pasta ou arquivo fora das pastas autorizadas.' };
      }
      const errMsg = await shell.openPath(target);
      if (errMsg) return { ok: false, error: errMsg };
      return { ok: true, path: target };
    });

    ipcMain.handle('tropa:trash-item', async (_event, rawPath) => {
      const target = path.resolve(String(rawPath || ''));
      if (!isPathInsideAllowedRoots(target)) {
        return { ok: false, error: 'Item fora das pastas autorizadas.' };
      }
      try {
        await shell.trashItem(target);
        return { ok: true, path: target };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível mover para a Lixeira.' };
      }
    });

    ipcMain.handle('tropa:launch-app', (_event, appName) => {
      const key = String(appName || '').trim().toLowerCase();
      if (!key) return { ok: false, error: 'Informe o nome do aplicativo.' };
      if (process.platform !== 'win32') {
        return {
          ok: false,
          unsupported: true,
          error: `Abertura nativa do app "${appName}" disponível somente no Windows 11.`,
        };
      }
      const mapped = WIN_APP_ALIASES[key];
      if (!mapped) {
        // Strict allowlist check for safe .exe names without path traversal or shell metacharacters
        if (!/^[a-zA-Z0-9 _.-]{2,40}$/.test(key)) {
          return { ok: false, error: `Aplicativo não reconhecido ou bloqueado: ${appName}` };
        }
        try {
          const child = spawn('explorer.exe', [`shell:AppsFolder`], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          child.unref();
          return {
            ok: false,
            error: `Aplicativo "${appName}" não está na lista direta. Abri a pasta de aplicativos do Windows para você escolher.`,
          };
        } catch (err) {
          return { ok: false, error: err?.message || 'Falha ao iniciar aplicativo.' };
        }
      }
      try {
        const child = spawn(mapped.cmd, mapped.args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return { ok: true, app: key, command: mapped.cmd };
      } catch (err) {
        return { ok: false, error: err?.message || `Falha ao abrir ${appName}.` };
      }
    });

    ipcMain.handle('tropa:list-windows', () => {
      return new Promise((resolve) => {
        if (process.platform !== 'win32') {
          resolve({
            ok: false,
            unsupported: true,
            windows: [],
            error: 'Listagem de janelas disponível somente no Windows 11.',
          });
          return;
        }
        const psScript =
          'Get-Process | Where-Object {$_.MainWindowTitle -ne ""} | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress';
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
          if (err) {
            resolve({ ok: false, windows: [], error: err.message });
            return;
          }
          try {
            const raw = String(stdout || '').trim();
            if (!raw) {
              resolve({ ok: true, windows: [] });
              return;
            }
            const parsed = JSON.parse(raw);
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            resolve({
              ok: true,
              windows: arr.map((w) => ({
                processId: Number(w.Id) || 0,
                processName: String(w.ProcessName || ''),
                title: String(w.MainWindowTitle || ''),
              })),
            });
          } catch (parseErr) {
            resolve({ ok: false, windows: [], error: String(parseErr) });
          }
        });
      });
    });

    ipcMain.handle('tropa:focus-window', (_event, titleContains) => {
      return new Promise((resolve) => {
        const needle = String(titleContains || '').trim();
        if (!needle) {
          resolve({ ok: false, error: 'Informe parte do título da janela.' });
          return;
        }
        if (process.platform !== 'win32') {
          resolve({
            ok: false,
            unsupported: true,
            error: 'Foco de janela disponível somente no Windows 11.',
          });
          return;
        }
        const psScript = [
          '$needle = $env:TROPA_TARGET_TITLE',
          '$proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*$needle*" } | Select-Object -First 1',
          'if (-not $proc) { Write-Output "NOT_FOUND"; exit 1 }',
          '$ws = New-Object -ComObject WScript.Shell',
          '$ok = $ws.AppActivate($proc.Id)',
          'if ($ok) { Write-Output $proc.MainWindowTitle; exit 0 } else { Write-Output "FOCUS_FAILED"; exit 1 }',
        ].join('; ');
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          {
            windowsHide: true,
            timeout: 8000,
            env: { ...process.env, TROPA_TARGET_TITLE: needle },
          },
          (err, stdout) => {
            const out = String(stdout || '').trim();
            if (err || out === 'NOT_FOUND' || out === 'FOCUS_FAILED') {
              resolve({ ok: false, error: `Janela contendo "${needle}" não encontrada.` });
              return;
            }
            resolve({ ok: true, title: out });
          }
        );
      });
    });

    ipcMain.handle('tropa:run-command', (_event, payload) => {
      return new Promise((resolve) => {
        const command = typeof payload?.command === 'string' ? payload.command.trim() : '';
        if (!command) {
          resolve({ ok: false, stdout: '', stderr: '', error: 'Comando vazio.' });
          return;
        }
        if (payload?.approvedByUser !== true) {
          resolve({ ok: false, stdout: '', stderr: '', error: 'Comando exige autorização explícita.' });
          return;
        }
        const requestedCwd = typeof payload?.cwd === 'string' && payload.cwd.trim() ? path.resolve(payload.cwd) : WORKSPACE_DIR();
        const cwd = isPathInsideAllowedRoots(requestedCwd) && fs.existsSync(requestedCwd) ? requestedCwd : WORKSPACE_DIR();

        killActiveCommand();

        const exe = process.platform === 'win32' ? 'powershell.exe' : 'sh';
        const args =
          process.platform === 'win32'
            ? ['-NoProfile', '-NonInteractive', '-Command', command]
            : ['-c', command];

        let stdout = '';
        let stderr = '';
        let settled = false;

        const finish = (resObj) => {
          if (settled) return;
          settled = true;
          activeCommandProcess = null;
          resolve(resObj);
        };

        try {
          const child = spawn(exe, args, {
            cwd,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          activeCommandProcess = child;

          const timer = setTimeout(() => {
            killActiveCommand();
            finish({ ok: false, stdout, stderr, error: 'Comando excedeu o tempo limite (60s).', aborted: true });
          }, 60_000);

          child.stdout?.on('data', (chunk) => {
            if (stdout.length < 32_000) stdout += chunk.toString('utf-8');
          });
          child.stderr?.on('data', (chunk) => {
            if (stderr.length < 32_000) stderr += chunk.toString('utf-8');
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            finish({ ok: false, stdout, stderr, error: err.message });
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            finish({
              ok: code === 0,
              code,
              stdout: stdout.trim(),
              stderr: stderr.trim(),
              error: code === 0 ? undefined : stderr.trim() || `Processo encerrado com código ${code}.`,
            });
          });
        } catch (err) {
          finish({ ok: false, stdout: '', stderr: '', error: err?.message || 'Erro ao iniciar comando.' });
        }
      });
    });

    ipcMain.handle('tropa:stop-command', () => {
      return killActiveCommand();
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
      killActiveCommand();
      if (backendProcess) backendProcess.kill();
      app.quit();
      return true;
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    cancelActiveGoogleOAuth();
    killActiveCommand();
    if (backendProcess) backendProcess.kill();
  });

  app.on('window-all-closed', () => {
    const prefs = readPrefs();
    if (!prefs.minimizeToTray || isQuitting) {
      app.quit();
    }
  });
}
