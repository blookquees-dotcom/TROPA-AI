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
  desktopCapturer,
  screen,
  Notification,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const {
  getDesktopOAuthStatus,
  saveDesktopOAuthConfig,
  clearDesktopOAuthConfig,
  startDesktopGoogleOAuth,
  cancelActiveGoogleOAuth,
} = require('./googleOAuth.cjs');

let mainWindow = null;
let pillWindow = null;
let pillLoaded = false;
let pillCreatingPromise = null;
let pillWantVisible = true;
let pillSavePosTimer = null;
let pillRetryTimer = null;
let pillRetryCount = 0;
let tray = null;
let backendProcess = null;
let activeCommandProcess = null;
let isQuitting = false;

function resolveTropaDataDir() {
  const configured = (process.env.TROPA_DATA_DIR || '').trim();
  if (configured) return path.resolve(configured);
  if (process.platform === 'win32') {
    const localAppData = (process.env.LOCALAPPDATA || '').trim()
      || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'TROPA AI', 'data');
  }
  return path.join(app.getPath('userData'), 'data');
}

function ensureDirSafe(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch {
    // Ignore if unavailable; callers handle write failures safely
  }
  return dirPath;
}

function migrateLegacyDesktopFile(legacyPath, targetPath) {
  try {
    if (!legacyPath || !targetPath) return false;
    const resolvedLegacy = path.resolve(legacyPath);
    const resolvedTarget = path.resolve(targetPath);
    if (resolvedLegacy === resolvedTarget) return false;
    if (fs.existsSync(resolvedTarget)) return false;
    if (!fs.existsSync(resolvedLegacy)) return false;
    const stat = fs.statSync(resolvedLegacy);
    if (!stat.isFile()) return false;
    fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
    fs.copyFileSync(resolvedLegacy, resolvedTarget, fs.constants.COPYFILE_EXCL);
    return true;
  } catch {
    return false;
  }
}

function migrateLegacyDesktopDir(legacyDir, targetDir) {
  try {
    if (!legacyDir || !targetDir) return 0;
    const resolvedLegacy = path.resolve(legacyDir);
    const resolvedTarget = path.resolve(targetDir);
    if (resolvedLegacy === resolvedTarget) return 0;
    if (!fs.existsSync(resolvedLegacy)) return 0;
    const stat = fs.statSync(resolvedLegacy);
    if (!stat.isDirectory()) return 0;
    let migrated = 0;
    const entries = fs.readdirSync(resolvedLegacy, { withFileTypes: true });
    for (const entry of entries) {
      const src = path.join(resolvedLegacy, entry.name);
      const dst = path.join(resolvedTarget, entry.name);
      if (entry.isDirectory()) {
        migrated += migrateLegacyDesktopDir(src, dst);
      } else if (entry.isFile()) {
        if (migrateLegacyDesktopFile(src, dst)) migrated += 1;
      }
    }
    return migrated;
  } catch {
    return 0;
  }
}

const DATA_DIR = () => ensureDirSafe(resolveTropaDataDir());
const RELAY_DIR = () => ensureDirSafe(path.join(DATA_DIR(), 'relay'));
const PREFS_FILE = () => path.join(DATA_DIR(), 'desktop-prefs.json');
const PERMISSIONS_FILE = () => path.join(DATA_DIR(), 'permissions.json');
const AUTH_FOLDERS_FILE = () => path.join(DATA_DIR(), 'authorized-folders.json');
const ALARMS_FILE = () => path.join(DATA_DIR(), 'alarms.json');
const WORKSPACE_DIR = () => ensureDirSafe(path.join(DATA_DIR(), 'workspace'));

let alarmSchedulerTimer = null;

function readPersistentAlarms() {
  try {
    const file = ALARMS_FILE();
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePersistentAlarms(alarms) {
  try {
    const safe = Array.isArray(alarms) ? alarms.slice(0, 200) : [];
    fs.writeFileSync(ALARMS_FILE(), JSON.stringify(safe, null, 2), 'utf-8');
    return safe;
  } catch {
    return [];
  }
}

function notifyWindowsAlarm(alarm) {
  try {
    if (Notification.isSupported()) {
      const n = new Notification({
        title: `Alarme TROPA AI — ${alarm.timeHm || ''}`,
        body: alarm.label || 'Alarme agendado',
        silent: false,
      });
      n.show();
    }
  } catch {
    // Ignore native notification failure on unsupported platforms
  }
  const payload = { ...alarm, firedAt: new Date().toISOString() };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tropa:alarm-fired', payload);
  }
  if (pillWindow && !pillWindow.isDestroyed()) {
    pillWindow.showInactive();
    pillWindow.webContents.send('tropa:alarm-fired', payload);
  }
}

function checkDueAlarms() {
  const alarms = readPersistentAlarms();
  if (!alarms.length) return;
  const now = new Date();
  const y = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const todayIso = `${y}-${mo}-${d}`;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const timeHm = `${hh}:${mm}`;
  const day = now.getDay();
  const triggerKey = `${todayIso} ${timeHm}`;
  let changed = false;

  for (const alarm of alarms) {
    if (!alarm || alarm.enabled === false) continue;
    if (alarm.timeHm !== timeHm) continue;
    if (alarm.lastTriggeredKey === triggerKey) continue;
    let due = false;
    if (alarm.repeat === 'daily') due = true;
    else if (alarm.repeat === 'weekdays') due = day >= 1 && day <= 5;
    else if (alarm.repeat === 'weekends') due = day === 0 || day === 6;
    else due = alarm.dateIso === todayIso;

    if (!due) continue;
    alarm.lastTriggeredKey = triggerKey;
    if (!alarm.repeat || alarm.repeat === 'once') {
      alarm.enabled = false;
    }
    changed = true;
    notifyWindowsAlarm(alarm);
  }

  if (changed) {
    writePersistentAlarms(alarms);
  }
}

function startAlarmScheduler() {
  if (alarmSchedulerTimer) clearInterval(alarmSchedulerTimer);
  alarmSchedulerTimer = setInterval(checkDueAlarms, 10000);
  // Check soon after startup in case an alarm is due right now
  setTimeout(checkDueAlarms, 2500);
}

function clampPillBounds(x, y, width, height) {
  const numX = Number(x);
  const numY = Number(y);
  const primary = screen.getPrimaryDisplay();
  const display =
    (Number.isFinite(numX) && Number.isFinite(numY)
      ? screen.getDisplayNearestPoint({ x: Math.round(numX), y: Math.round(numY) })
      : null) || primary;
  const area = display?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const safeW = Math.min(Math.max(220, Math.round(Number(width) || 380)), Math.max(220, area.width - 16));
  const safeH = Math.min(Math.max(84, Math.round(Number(height) || 140)), Math.max(84, area.height - 16));
  const minX = area.x + 8;
  const maxX = area.x + Math.max(8, area.width - safeW - 8);
  const minY = area.y + 8;
  const maxY = area.y + Math.max(8, area.height - safeH - 8);
  const fallbackX = area.x + Math.round((area.width - safeW) / 2);
  const fallbackY = area.y + 12;
  const safeX = Math.min(Math.max(Math.round(Number.isFinite(numX) ? numX : fallbackX), minX), maxX);
  const safeY = Math.min(Math.max(Math.round(Number.isFinite(numY) ? numY : fallbackY), minY), maxY);
  return { x: safeX, y: safeY, width: safeW, height: safeH };
}

function getLocalModelsDirPath() {
  const configured = (process.env.TROPA_MODELS_DIR || '').trim();
  if (configured) return path.resolve(configured);
  const preferred = path.join(DATA_DIR(), 'models');
  // Preserve multi-GB legacy %LOCALAPPDATA%\TROPA AI\Models without copying if already populated
  if (process.platform === 'win32' && (process.env.LOCALAPPDATA || '').trim()) {
    const legacyModelsDir = path.join(process.env.LOCALAPPDATA.trim(), 'TROPA AI', 'Models');
    try {
      if (
        !fs.existsSync(path.join(preferred, 'library.json')) &&
        fs.existsSync(path.join(legacyModelsDir, 'library.json'))
      ) {
        return legacyModelsDir;
      }
    } catch {
      // Ignore probe error and fall back to preferred path
    }
  }
  return preferred;
}

function migrateAllLegacyDesktopData(installServerDir) {
  const dataDir = DATA_DIR();
  const relayDir = RELAY_DIR();
  const legacyUserData = app.getPath('userData');
  const legacyFiles = [
    'desktop-prefs.json',
    'permissions.json',
    'authorized-folders.json',
    'provider-vault.enc',
    'private-call-history.enc',
    'mcp-connections.json',
    'api-usage.json',
    'windows-cursor-backup.json',
    'google-oauth-desktop.enc',
    '.oauth-key',
  ];
  for (const name of legacyFiles) {
    migrateLegacyDesktopFile(path.join(legacyUserData, name), path.join(dataDir, name));
  }
  migrateLegacyDesktopDir(path.join(legacyUserData, 'workspace'), path.join(dataDir, 'workspace'));
  migrateLegacyDesktopDir(path.join(legacyUserData, 'tropa-cursors'), path.join(dataDir, 'tropa-cursors'));
  if (installServerDir) {
    migrateLegacyDesktopFile(
      path.join(installServerDir, '.tropa-data', 'relay', 'relay-store.json'),
      path.join(relayDir, 'relay-store.json')
    );
  }
}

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
    const file = AUTH_FOLDERS_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf-8');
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
  'vs code': { cmd: 'code', args: [] },
  'visual studio code': { cmd: 'code', args: [] },
  brackets: { cmd: 'Brackets.exe', args: [] },
  cursor: { cmd: 'cursor', args: [] },
  'roblox studio': { cmd: 'explorer.exe', args: ['roblox-studio:'] },
  robloxstudio: { cmd: 'explorer.exe', args: ['roblox-studio:'] },
  roblox: { cmd: 'explorer.exe', args: ['roblox:'] },
  edge: { cmd: 'msedge.exe', args: [] },
  chrome: { cmd: 'chrome.exe', args: [] },
  'google chrome': { cmd: 'chrome.exe', args: [] },
  firefox: { cmd: 'firefox.exe', args: [] },
  brave: { cmd: 'brave.exe', args: [] },
  taskmgr: { cmd: 'taskmgr.exe', args: [] },
  'gerenciador de tarefas': { cmd: 'taskmgr.exe', args: [] },
  spotify: { cmd: 'explorer.exe', args: ['spotify:'] },
  discord: { cmd: 'explorer.exe', args: ['discord:'] },
  configuracoes: { cmd: 'explorer.exe', args: ['ms-settings:'] },
  settings: { cmd: 'explorer.exe', args: ['ms-settings:'] },
};

// Tracked reusable browser windows so music/YouTube/site changes reuse the same tab unless newTab=true
const managedTabs = new Map(); // id -> { id, key, win, title, url, updatedAt }
let lastActiveTabId = null;

function classifyTabKey(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('youtube.com') || host === 'youtu.be' || host.includes('music.youtube')) {
      return 'youtube';
    }
    if (host.includes('spotify.com')) return 'spotify';
    return host;
  } catch {
    return 'web';
  }
}

function getManagedTabList() {
  const out = [];
  for (const [id, entry] of managedTabs.entries()) {
    if (!entry.win || entry.win.isDestroyed()) {
      managedTabs.delete(id);
      continue;
    }
    out.push({
      id,
      title: entry.win.getTitle() || entry.title || entry.url,
      url: entry.win.webContents.getURL() || entry.url,
      active: id === lastActiveTabId,
      updatedAt: entry.updatedAt,
    });
  }
  return out;
}

function openOrReuseManagedTab(rawUrl, options = {}) {
  const parsed = new URL(String(rawUrl || ''));
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Apenas URLs HTTP/HTTPS são permitidas.' };
  }
  if (parsed.pathname.startsWith('/__/auth/handler')) {
    return { ok: false, error: 'URL de autenticação bloqueada.' };
  }
  const safeUrl = parsed.toString();
  const newTab = Boolean(options.newTab);
  const key = options.tabKey || classifyTabKey(safeUrl);

  // Clean up destroyed entries
  for (const [id, entry] of managedTabs.entries()) {
    if (!entry.win || entry.win.isDestroyed()) managedTabs.delete(id);
  }

  let targetEntry = null;
  if (!newTab) {
    // 1. Prefer existing tab for the same site/category (e.g., YouTube -> YouTube)
    for (const entry of managedTabs.values()) {
      if (entry.key === key && !entry.win.isDestroyed()) {
        targetEntry = entry;
        break;
      }
    }
    // 2. Otherwise reuse requested tabId or last active managed tab if explicit
    if (!targetEntry && options.tabId && managedTabs.has(options.tabId)) {
      const candidate = managedTabs.get(options.tabId);
      if (candidate?.win && !candidate.win.isDestroyed()) targetEntry = candidate;
    }
  }

  if (targetEntry) {
    targetEntry.url = safeUrl;
    targetEntry.key = key;
    targetEntry.updatedAt = new Date().toISOString();
    lastActiveTabId = targetEntry.id;
    targetEntry.win.loadURL(safeUrl).catch(() => {});
    if (targetEntry.win.isMinimized()) targetEntry.win.restore();
    targetEntry.win.show();
    targetEntry.win.focus();
    return { ok: true, reused: true, tabId: targetEntry.id, url: safeUrl, tabs: getManagedTabList() };
  }

  const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    backgroundColor: '#000000',
    title: 'TROPA Navegador',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const entry = {
    id: tabId,
    key,
    win,
    title: safeUrl,
    url: safeUrl,
    updatedAt: new Date().toISOString(),
  };
  managedTabs.set(tabId, entry);
  lastActiveTabId = tabId;

  win.on('focus', () => {
    lastActiveTabId = tabId;
  });
  win.on('page-title-updated', (_ev, title) => {
    entry.title = title;
    entry.updatedAt = new Date().toISOString();
  });
  win.webContents.on('did-navigate', (_ev, navUrl) => {
    entry.url = navUrl;
    entry.key = classifyTabKey(navUrl);
    entry.updatedAt = new Date().toISOString();
  });
  // Keep links inside the SAME window instead of spawning duplicate browser tabs
  win.webContents.setWindowOpenHandler(({ url: childUrl }) => {
    try {
      const cp = new URL(childUrl);
      if (cp.protocol === 'https:' || cp.protocol === 'http:') {
        win.loadURL(cp.toString()).catch(() => {});
      }
    } catch {
      // Ignore invalid URLs
    }
    return { action: 'deny' };
  });
  win.on('closed', () => {
    managedTabs.delete(tabId);
    if (lastActiveTabId === tabId) {
      const remaining = Array.from(managedTabs.keys());
      lastActiveTabId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }
  });
  win.loadURL(safeUrl).catch(() => {});
  return { ok: true, reused: false, tabId, url: safeUrl, tabs: getManagedTabList() };
}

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
      const file = PERMISSIONS_FILE();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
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
  pillEnabled: true,
  pillX: null,
  pillY: null,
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
    const file = PREFS_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8');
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

function waitForBackend(url, retries = 40) {
  return new Promise((resolve) => {
    const attempt = (left) => {
      const req = http
        .get(url, { timeout: 1500 }, (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (raw.length < 2048) raw += chunk;
          });
          res.on('end', () => {
            if (res.statusCode === 200 && (!url.includes('/api/health') || raw.includes('TROPA AI'))) {
              resolve(true);
            } else if (left <= 0) {
              resolve(false);
            } else {
              setTimeout(() => attempt(left - 1), 220);
            }
          });
        })
        .on('error', () => {
          if (left <= 0) return resolve(false);
          setTimeout(() => attempt(left - 1), 220);
        });
      req.on('timeout', () => {
        req.destroy();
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

  const installServerDir = path.dirname(distServer);
  const dataDir = DATA_DIR();
  const relayDir = RELAY_DIR();
  const modelsDir = ensureDirSafe(getLocalModelsDirPath());
  const workspaceDir = WORKSPACE_DIR();
  migrateAllLegacyDesktopData(installServerDir);

  const vaultFile = path.join(dataDir, 'provider-vault.enc');
  const privateHistoryFile = path.join(dataDir, 'private-call-history.enc');
  const mcpFile = path.join(dataDir, 'mcp-connections.json');
  const usageFile = path.join(dataDir, 'api-usage.json');

  backendProcess = spawn(process.execPath, [distServer], {
    // Never run the backend with cwd inside Program Files / install resources
    cwd: dataDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: '3000',
      TROPA_DATA_DIR: dataDir,
      TROPA_RELAY_DIR: relayDir,
      TROPA_MODELS_DIR: modelsDir,
      TROPA_WORKSPACE_DIR: workspaceDir,
      TROPA_VAULT_FILE: vaultFile,
      TROPA_PRIVATE_HISTORY_FILE: privateHistoryFile,
      TROPA_MCP_FILE: mcpFile,
      TROPA_USAGE_FILE: usageFile,
      TROPA_LEGACY_INSTALL_DIR: installServerDir,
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
    title: 'TROPA AI 5.0',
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

  const emitCursorVisibility = (visible) => {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('tropa:cursor-visibility', Boolean(visible));
      }
    } catch {
      // Ignore if window already destroyed
    }
  };

  mainWindow.on('minimize', () => emitCursorVisibility(false));
  mainWindow.on('blur', () => emitCursorVisibility(false));
  mainWindow.on('hide', () => emitCursorVisibility(false));
  mainWindow.on('focus', () => emitCursorVisibility(true));
  mainWindow.on('show', () => emitCursorVisibility(true));
  mainWindow.on('restore', () => emitCursorVisibility(true));

  mainWindow.on('close', (event) => {
    emitCursorVisibility(false);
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
    {
      label: 'Mostrar / Ocultar TROPA PILL',
      click: async () => {
        const shouldShow = !(pillWindow && !pillWindow.isDestroyed() && pillWindow.isVisible());
        await setPillVisibility(shouldShow, { persist: true, focus: shouldShow });
      },
    },
    { type: 'separator' },
    {
      label: 'Sair do TROPA AI',
      click: () => {
        isQuitting = true;
        if (pillWindow && !pillWindow.isDestroyed()) pillWindow.close();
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

// ---- TROPA AI 5.3.0: Reliable Frameless Always-On-Top TROPA PILL Window ----
function broadcastPillVisibility(visible) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tropa:pill-visibility-changed', Boolean(visible));
    }
  } catch {
    // Ignore if mainWindow already closed
  }
}

function getPillTargetUrl() {
  const devUrl = (process.env.TROPA_DEV_URL || '').trim();
  if (devUrl) {
    return `${devUrl.replace(/\/$/, '')}/?mode=pill`;
  }
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const current = mainWindow.webContents.getURL();
      if (current && (current.startsWith('http://') || current.startsWith('https://'))) {
        const u = new URL(current);
        return `${u.origin}/?mode=pill`;
      }
    }
  } catch {
    // Fallback to default local port
  }
  return 'http://127.0.0.1:3000/?mode=pill';
}

async function ensurePillUrlReady() {
  const devUrl = (process.env.TROPA_DEV_URL || '').trim();
  if (devUrl) return true;
  return waitForBackend('http://127.0.0.1:3000/api/health', 60);
}

async function loadPillContent(win) {
  if (!win || win.isDestroyed()) return false;
  const ready = await ensurePillUrlReady();
  if (!win || win.isDestroyed()) return false;

  if (ready) {
    try {
      await win.loadURL(getPillTargetUrl());
      pillLoaded = true;
      pillRetryCount = 0;
      return true;
    } catch {
      pillLoaded = false;
    }
  }

  // Fallback to packaged static HTML if local server could not respond
  const distCandidates = [
    path.join(process.resourcesPath || '', 'dist', 'index.html'),
    path.join(__dirname, '..', 'dist', 'index.html'),
  ];
  const distIndex = distCandidates.find((p) => p && fs.existsSync(p));
  if (distIndex) {
    try {
      await win.loadFile(distIndex, { query: { mode: 'pill' } });
      pillLoaded = true;
      pillRetryCount = 0;
      return true;
    } catch {
      pillLoaded = false;
    }
  }
  return false;
}

function showPillNow(options = {}) {
  if (!pillWindow || pillWindow.isDestroyed()) return false;
  const focus = Boolean(options.focus);
  const center = Boolean(options.center);

  const primary = screen.getPrimaryDisplay();
  const area = primary?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const b = pillWindow.getBounds();
  const w = Math.max(320, b.width || 380);
  const h = Math.max(120, b.height || 140);
  const targetX = center ? area.x + Math.round((area.width - w) / 2) : b.x;
  const targetY = center ? area.y + 12 : b.y;
  const clamped = clampPillBounds(targetX, targetY, w, h);

  pillWindow.setBounds(clamped, false);
  if (center) {
    writePrefs({ ...readPrefs(), pillX: clamped.x, pillY: clamped.y });
  }

  try {
    pillWindow.setOpacity(1);
  } catch {
    // Ignore
  }
  try {
    pillWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  } catch {
    try {
      pillWindow.setAlwaysOnTop(true);
    } catch {
      // Ignore
    }
  }
  try {
    pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // Ignore on platforms without full workspace toggle
  }
  // Never trap clicks on Windows transparent overlay
  try {
    pillWindow.setIgnoreMouseEvents(false);
  } catch {
    // Ignore
  }

  if (focus) {
    pillWindow.show();
    try {
      pillWindow.focus();
    } catch {
      // Ignore
    }
  } else {
    pillWindow.showInactive();
  }
  try {
    pillWindow.moveTop();
  } catch {
    // Ignore
  }
  return pillWindow.isVisible();
}

function schedulePillReload() {
  if (pillRetryTimer || pillRetryCount >= 6) return;
  pillRetryCount += 1;
  const delayMs = Math.min(3000, 500 * pillRetryCount);
  pillRetryTimer = setTimeout(async () => {
    pillRetryTimer = null;
    if (!pillWindow || pillWindow.isDestroyed() || pillLoaded) return;
    const ok = await loadPillContent(pillWindow);
    if (ok && pillWantVisible) {
      showPillNow({ focus: false });
      broadcastPillVisibility(true);
    } else if (!ok) {
      schedulePillReload();
    }
  }, delayMs);
}

async function createPillWindow(options = {}) {
  const shouldShow = options.show !== false;
  const shouldFocus = Boolean(options.focus);
  const center = Boolean(options.center);
  if (shouldShow) pillWantVisible = true;

  if (pillWindow && !pillWindow.isDestroyed()) {
    if (!pillLoaded) {
      const ok = await loadPillContent(pillWindow);
      if (!ok) schedulePillReload();
    }
    if (shouldShow) {
      showPillNow({ focus: shouldFocus, center });
    }
    return pillWindow;
  }

  if (pillCreatingPromise) {
    const win = await pillCreatingPromise;
    if (win && !win.isDestroyed() && shouldShow) {
      showPillNow({ focus: shouldFocus, center });
    }
    return win;
  }

  pillCreatingPromise = (async () => {
    // Wait for local backend BEFORE creating the transparent Windows BrowserWindow
    // so loadURL succeeds on the very first attempt and DWM paints a real surface immediately.
    await ensurePillUrlReady();

    const prefs = readPrefs();
    const primary = screen.getPrimaryDisplay();
    const area = primary?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
    const defaultX = area.x + Math.round((area.width - 380) / 2);
    const defaultY = area.y + 12;
    const startX = !center && typeof prefs.pillX === 'number' && Number.isFinite(prefs.pillX) ? prefs.pillX : defaultX;
    const startY = !center && typeof prefs.pillY === 'number' && Number.isFinite(prefs.pillY) ? prefs.pillY : defaultY;
    const initBounds = clampPillBounds(startX, startY, 380, 140);

    pillLoaded = false;
    const win = new BrowserWindow({
      width: initBounds.width,
      height: initBounds.height,
      x: initBounds.x,
      y: initBounds.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      thickFrame: false,
      resizable: false,
      movable: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true,
      show: shouldShow,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        paintWhenInitiallyHidden: true,
      },
    });
    pillWindow = win;

    try {
      win.setAlwaysOnTop(true, 'screen-saver', 1);
    } catch {
      try {
        win.setAlwaysOnTop(true);
      } catch {
        // Ignore
      }
    }
    try {
      win.setIgnoreMouseEvents(false);
    } catch {
      // Ignore
    }

    win.once('ready-to-show', () => {
      if (!win.isDestroyed() && pillWantVisible) {
        showPillNow({ focus: shouldFocus });
      }
    });

    win.webContents.on('did-finish-load', () => {
      if (win.isDestroyed()) return;
      pillLoaded = true;
      pillRetryCount = 0;
      if (pillWantVisible) {
        showPillNow({ focus: shouldFocus });
      }
    });

    win.webContents.on('did-fail-load', (_event, errorCode) => {
      if (errorCode === -3 || win.isDestroyed()) return;
      pillLoaded = false;
      schedulePillReload();
    });

    win.webContents.on('render-process-gone', () => {
      pillLoaded = false;
      if (!win.isDestroyed()) {
        try {
          win.destroy();
        } catch {
          // Ignore
        }
      }
      pillWindow = null;
      if (!isQuitting && pillWantVisible && readPrefs().pillEnabled !== false) {
        setTimeout(() => void createPillWindow({ show: true, focus: false }), 400);
      }
    });

    win.on('moved', () => {
      if (win.isDestroyed()) return;
      if (pillSavePosTimer) clearTimeout(pillSavePosTimer);
      pillSavePosTimer = setTimeout(() => {
        if (win.isDestroyed()) return;
        const b = win.getBounds();
        writePrefs({ ...readPrefs(), pillX: b.x, pillY: b.y });
      }, 300);
    });

    win.on('closed', () => {
      if (pillSavePosTimer) clearTimeout(pillSavePosTimer);
      if (pillRetryTimer) clearTimeout(pillRetryTimer);
      pillSavePosTimer = null;
      pillRetryTimer = null;
      pillLoaded = false;
      pillWindow = null;
    });

    const loaded = await loadPillContent(win);
    if (!loaded) {
      schedulePillReload();
    } else if (pillWantVisible && !win.isDestroyed()) {
      showPillNow({ focus: shouldFocus, center });
    }
    return win;
  })();

  try {
    return await pillCreatingPromise;
  } finally {
    pillCreatingPromise = null;
  }
}

async function setPillVisibility(visible, options = {}) {
  const wantVisible = Boolean(visible);
  const persist = options.persist !== false;
  const focus = options.focus !== undefined ? Boolean(options.focus) : wantVisible;
  const center = Boolean(options.center);
  pillWantVisible = wantVisible;

  if (persist) {
    writePrefs({ ...readPrefs(), pillEnabled: wantVisible });
  }

  if (wantVisible) {
    try {
      const win = await createPillWindow({ show: true, focus, center });
      const isVisible = Boolean(win && !win.isDestroyed() && win.isVisible());
      const bounds = win && !win.isDestroyed() ? win.getBounds() : null;
      broadcastPillVisibility(isVisible);
      return { ok: isVisible && pillLoaded, visible: isVisible, loaded: pillLoaded, bounds };
    } catch (err) {
      broadcastPillVisibility(false);
      return {
        ok: false,
        visible: false,
        loaded: false,
        error: err?.message || 'Falha ao abrir painel flutuante.',
      };
    }
  }

  if (pillWindow && !pillWindow.isDestroyed()) {
    pillWindow.hide();
  }
  broadcastPillVisibility(false);
  return { ok: true, visible: false, loaded: pillLoaded };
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
    if (readPrefs().pillEnabled !== false) {
      void createPillWindow({ show: true, focus: false });
    }
  });

  app.whenReady().then(() => {
    migrateAllLegacyDesktopData(path.dirname(resolveServerEntry()));
    const prefs = readPrefs();
    const launchedMinimized = process.argv.includes('--minimized') || prefs.startMinimized;
    pillWantVisible = prefs.pillEnabled !== false;

    startLocalBackend();
    createWindow(launchedMinimized);
    createTray();
    // Auto-open floating panel on startup immediately when enabled in saved settings
    if (pillWantVisible) {
      void createPillWindow({ show: true, focus: false });
    }
    startAlarmScheduler();

    const reClampPill = () => {
      if (!pillWindow || pillWindow.isDestroyed()) return;
      const b = pillWindow.getBounds();
      const clamped = clampPillBounds(b.x, b.y, b.width, b.height);
      pillWindow.setBounds(clamped, false);
    };
    screen.on('display-metrics-changed', reClampPill);
    screen.on('display-removed', reClampPill);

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
      return getDesktopOAuthStatus(DATA_DIR(), safeStorage, getOAuthResourcesDir());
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
        const status = saveDesktopOAuthConfig(DATA_DIR(), safeStorage, raw);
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
      return clearDesktopOAuthConfig(DATA_DIR(), getOAuthResourcesDir());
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
          userDataDir: DATA_DIR(),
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

    ipcMain.handle('tropa:open-external-url', async (_event, rawUrl, options) => {
      try {
        if (options && options.external === true) {
          const parsed = new URL(String(rawUrl || ''));
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return { ok: false, error: 'Apenas URLs HTTP/HTTPS são permitidas.' };
          }
          if (parsed.pathname.startsWith('/__/auth/handler')) {
            return { ok: false, error: 'URL de autenticação bloqueada.' };
          }
          await shell.openExternal(parsed.toString());
          return { ok: true, reused: false, url: parsed.toString() };
        }
        return openOrReuseManagedTab(rawUrl, options || {});
      } catch {
        return { ok: false, error: 'URL inválida.' };
      }
    });

    ipcMain.handle('tropa:list-tabs', () => ({ ok: true, tabs: getManagedTabList() }));

    ipcMain.handle('tropa:switch-tab', (_event, tabId) => {
      const entry = managedTabs.get(String(tabId || ''));
      if (!entry || !entry.win || entry.win.isDestroyed()) {
        return { ok: false, error: 'Aba não encontrada.' };
      }
      lastActiveTabId = entry.id;
      if (entry.win.isMinimized()) entry.win.restore();
      entry.win.show();
      entry.win.focus();
      return { ok: true, tabId: entry.id, title: entry.win.getTitle(), url: entry.win.webContents.getURL() };
    });

    ipcMain.handle('tropa:close-tab', (_event, tabId) => {
      const entry = managedTabs.get(String(tabId || ''));
      if (!entry || !entry.win || entry.win.isDestroyed()) {
        return { ok: false, error: 'Aba não encontrada.' };
      }
      entry.win.close();
      return { ok: true, tabs: getManagedTabList() };
    });

    ipcMain.handle('tropa:read-active-tab', async (_event, tabId) => {
      const targetId = tabId ? String(tabId) : lastActiveTabId;
      const entry = targetId ? managedTabs.get(targetId) : null;
      if (!entry || !entry.win || entry.win.isDestroyed()) {
        return { ok: false, error: 'Nenhuma aba gerenciada aberta no momento.' };
      }
      try {
        const result = await entry.win.webContents.executeJavaScript(
          '({ title: document.title || "", url: location.href, text: (document.body?.innerText || "").slice(0, 8000) })',
          true
        );
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível ler o conteúdo da aba.' };
      }
    });

    // ---- v4.3 Smart Browser Inspection & Interaction (blocks password fields strictly) ----
    ipcMain.handle('tropa:inspect-tab', async (_event, tabId) => {
      const targetId = tabId ? String(tabId) : lastActiveTabId;
      const entry = targetId ? managedTabs.get(targetId) : null;
      if (!entry || !entry.win || entry.win.isDestroyed()) {
        return { ok: false, error: 'Nenhuma aba gerenciada aberta para inspecionar.' };
      }
      try {
        const result = await entry.win.webContents.executeJavaScript(
          `(() => {
            const visible = (el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            };
            const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'))
              .filter(visible).slice(0, 25)
              .map((el, i) => ({
                index: i,
                tag: el.tagName.toLowerCase(),
                text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 80),
                id: el.id || '',
              }));
            const links = Array.from(document.querySelectorAll('a[href]'))
              .filter(visible).slice(0, 25)
              .map((el, i) => ({
                index: i,
                text: (el.innerText || el.getAttribute('aria-label') || el.href).trim().slice(0, 80),
                href: el.href.slice(0, 180),
              }));
            const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
              .filter((el) => visible(el) && String(el.type || '').toLowerCase() !== 'password')
              .slice(0, 20)
              .map((el, i) => ({
                index: i,
                tag: el.tagName.toLowerCase(),
                type: el.type || 'text',
                name: el.name || el.id || '',
                placeholder: el.placeholder || el.getAttribute('aria-label') || '',
              }));
            const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
            const media = Array.from(document.querySelectorAll('video, audio')).slice(0, 5).map((m) => ({
              tag: m.tagName.toLowerCase(),
              paused: m.paused,
              currentTime: Math.round(m.currentTime || 0),
              duration: Math.round(m.duration || 0),
            }));
            return {
              title: document.title || '',
              url: location.href,
              hasPasswordField,
              buttons,
              links,
              inputs,
              media,
              textPreview: (document.body?.innerText || '').slice(0, 2000),
            };
          })()`,
          true
        );
        return { ok: true, tabId: entry.id, ...result };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível inspecionar a aba.' };
      }
    });

    ipcMain.handle('tropa:interact-tab', async (_event, payload) => {
      const targetId = payload?.tabId ? String(payload.tabId) : lastActiveTabId;
      const entry = targetId ? managedTabs.get(targetId) : null;
      if (!entry || !entry.win || entry.win.isDestroyed()) {
        return { ok: false, error: 'Nenhuma aba gerenciada aberta para interagir.' };
      }
      const action = String(payload?.action || '').toLowerCase();
      const selector = typeof payload?.selector === 'string' ? payload.selector.slice(0, 180) : '';
      const text = typeof payload?.text === 'string' ? payload.text.slice(0, 400) : '';
      const value = typeof payload?.value === 'string' ? payload.value.slice(0, 1000) : '';

      try {
        if (action === 'navigate' && payload?.url) {
          const parsed = new URL(String(payload.url));
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { ok: false, error: 'Apenas URLs HTTP/HTTPS são permitidas.' };
          }
          await entry.win.loadURL(parsed.toString());
          return { ok: true, verified: true, url: entry.win.webContents.getURL(), title: entry.win.getTitle() };
        }

        const safeArgsJson = JSON.stringify({ action, selector, text, value });
        const result = await entry.win.webContents.executeJavaScript(
          `(() => {
            const p = ${safeArgsJson};
            const findBySelectorOrText = (sel, txt, tags) => {
              if (sel) {
                try {
                  const found = document.querySelector(sel);
                  if (found) return found;
                } catch {}
              }
              if (txt) {
                const needle = txt.toLowerCase();
                const list = Array.from(document.querySelectorAll(tags));
                return list.find((el) =>
                  ((el.innerText || el.value || el.getAttribute('aria-label') || el.placeholder || el.name || '')
                    .toLowerCase().includes(needle))
                ) || null;
              }
              return null;
            };
            if (p.action === 'click') {
              const el = findBySelectorOrText(p.selector, p.text, 'button, a, [role="button"], input[type="submit"], input[type="button"]');
              if (!el) return { ok: false, error: 'Elemento não encontrado na página.' };
              el.click();
              return { ok: true, verified: true, action: 'click', label: (el.innerText || el.value || '').trim().slice(0, 80), url: location.href };
            }
            if (p.action === 'fill') {
              const el = findBySelectorOrText(p.selector, p.text, 'input, textarea, select');
              if (!el) return { ok: false, error: 'Campo de formulário não encontrado.' };
              if (String(el.type || '').toLowerCase() === 'password') {
                return { ok: false, error: 'Preenchimento automático de campos de senha bloqueado por segurança.' };
              }
              el.focus();
              el.value = p.value;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return { ok: true, verified: el.value === p.value, action: 'fill', field: el.name || el.id || el.placeholder || 'campo' };
            }
            if (p.action === 'submit') {
              const form = p.selector ? document.querySelector(p.selector) : document.querySelector('form');
              if (!form) return { ok: false, error: 'Formulário não encontrado.' };
              if (typeof form.requestSubmit === 'function') form.requestSubmit();
              else form.submit();
              return { ok: true, verified: true, action: 'submit', url: location.href };
            }
            if (p.action === 'media_toggle') {
              const m = document.querySelector('video, audio');
              if (!m) return { ok: false, error: 'Nenhum player de vídeo/áudio encontrado na aba.' };
              if (m.paused) { m.play(); return { ok: true, verified: true, paused: false }; }
              m.pause();
              return { ok: true, verified: true, paused: true };
            }
            return { ok: false, error: 'Ação de navegador inválida: ' + p.action };
          })()`,
          true
        );
        return result;
      } catch (err) {
        return { ok: false, error: err?.message || 'Erro ao interagir com a aba.' };
      }
    });

    // ---- v4.3 Native Screenshot Capture (rate-limited, never leaks sensitive prompts) ----
    let lastScreenshotAt = 0;
    ipcMain.handle('tropa:capture-screenshot', async (_event, payload) => {
      const now = Date.now();
      if (now - lastScreenshotAt < 1800) {
        return { ok: false, error: 'Aguarde um instante entre capturas para evitar excesso de imagens.' };
      }
      lastScreenshotAt = now;
      try {
        const titleContains = typeof payload?.titleContains === 'string' ? payload.titleContains.trim().toLowerCase() : '';
        const sources = await desktopCapturer.getSources({
          types: titleContains ? ['window', 'screen'] : ['screen', 'window'],
          thumbnailSize: { width: 1280, height: 720 },
        });
        if (!sources.length) {
          return { ok: false, error: 'Nenhuma fonte de captura disponível.' };
        }
        let chosen = sources[0];
        if (titleContains) {
          const match = sources.find((s) => s.name.toLowerCase().includes(titleContains));
          if (match) chosen = match;
        }
        const dataUrl = chosen.thumbnail.toDataURL();
        if (!dataUrl || dataUrl.length < 100) {
          return { ok: false, error: 'A captura retornou vazia. Verifique permissões de tela do sistema.' };
        }
        return {
          ok: true,
          sourceName: chosen.name,
          dataUrl,
          capturedAt: new Date().toISOString(),
        };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível capturar a tela.' };
      }
    });

    // ---- v4.3 Open Installed Code Editor ----
    ipcMain.handle('tropa:open-editor', async (_event, payload) => {
      const editor = String(payload?.editor || 'vscode').toLowerCase();
      const rawPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
      if (process.platform !== 'win32') {
        return { ok: false, unsupported: true, error: `Abertura do editor "${editor}" disponível somente no Windows 11.` };
      }
      const cmdMap = {
        vscode: 'code',
        'vs code': 'code',
        code: 'code',
        cursor: 'cursor',
        brackets: 'Brackets.exe',
      };
      const cmd = cmdMap[editor];
      if (!cmd) {
        return { ok: false, error: `Editor não reconhecido: "${editor}". Use vscode, cursor ou brackets.` };
      }
      const args = [];
      if (rawPath) {
        const resolved = path.resolve(rawPath);
        if (isPathInsideAllowedRoots(resolved) && fs.existsSync(resolved)) {
          args.push(resolved);
        }
      }
      try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
        child.on('error', () => {});
        child.unref();
        return { ok: true, editor: cmd, targetPath: args[0] || '' };
      } catch (err) {
        return { ok: false, error: err?.message || `Falha ao abrir ${editor}.` };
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
      return new Promise((resolve) => {
        const rawName = String(appName || '').trim();
        const key = rawName.toLowerCase();
        if (!key) {
          resolve({ ok: false, error: 'Informe o nome do aplicativo.' });
          return;
        }
        if (process.platform !== 'win32') {
          resolve({
            ok: false,
            unsupported: true,
            error: `Abertura nativa do app "${rawName}" disponível somente no Windows 11.`,
          });
          return;
        }
        const mapped = WIN_APP_ALIASES[key];
        if (mapped) {
          try {
            let settled = false;
            const child = spawn(mapped.cmd, mapped.args, {
              detached: true,
              stdio: 'ignore',
              windowsHide: false,
            });
            child.once('error', (err) => {
              if (settled) return;
              settled = true;
              resolve({ ok: false, error: err?.message || `Falha ao iniciar ${rawName}.` });
            });
            setTimeout(() => {
              if (settled) return;
              settled = true;
              try {
                child.unref();
              } catch {
                // Ignore
              }
              resolve({ ok: true, app: key, command: mapped.cmd, verifiedPid: child.pid || null });
            }, 350);
            return;
          } catch (err) {
            resolve({ ok: false, error: err?.message || `Falha ao abrir ${rawName}.` });
            return;
          }
        }
        // Smart Windows discovery via Get-StartApps (never interpolates user text directly into PowerShell syntax)
        if (!/^[a-zA-Z0-9 ._-]{2,50}$/.test(rawName)) {
          resolve({ ok: false, error: `Nome de aplicativo inválido: ${rawName}` });
          return;
        }
        const psScript = [
          '$needle = $env:TROPA_APP_NAME',
          '$match = Get-StartApps | Where-Object { $_.Name -like "*$needle*" } | Select-Object -First 1',
          'if ($match) { Start-Process ("shell:AppsFolder\\" + $match.AppID); Write-Output ("FOUND:" + $match.Name); exit 0 }',
          'exit 1',
        ].join('; ');
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          { windowsHide: true, timeout: 9000, env: { ...process.env, TROPA_APP_NAME: rawName } },
          (err, stdout) => {
            const out = String(stdout || '').trim();
            if (!err && out.startsWith('FOUND:')) {
              resolve({ ok: true, app: out.slice(6), discovered: true });
              return;
            }
            resolve({
              ok: false,
              error: `Aplicativo "${rawName}" não foi encontrado nos apps instalados do Windows.`,
            });
          }
        );
      });
    });

    ipcMain.handle('tropa:close-app', (_event, appName) => {
      return new Promise((resolve) => {
        const raw = String(appName || '').trim().toLowerCase();
        if (!raw) {
          resolve({ ok: false, error: 'Informe o nome do aplicativo para fechar.' });
          return;
        }
        if (process.platform !== 'win32') {
          resolve({ ok: false, unsupported: true, error: 'Fechar aplicativos disponível somente no Windows 11.' });
          return;
        }
        const exeMap = {
          notepad: 'notepad.exe',
          'bloco de notas': 'notepad.exe',
          calc: 'CalculatorApp.exe',
          calculadora: 'CalculatorApp.exe',
          vscode: 'Code.exe',
          'vs code': 'Code.exe',
          'visual studio code': 'Code.exe',
          brackets: 'Brackets.exe',
          cursor: 'Cursor.exe',
          'roblox studio': 'RobloxStudioBeta.exe',
          robloxstudio: 'RobloxStudioBeta.exe',
          roblox: 'RobloxPlayerBeta.exe',
          spotify: 'Spotify.exe',
          chrome: 'chrome.exe',
          'google chrome': 'chrome.exe',
          edge: 'msedge.exe',
          discord: 'Discord.exe',
          paint: 'mspaint.exe',
        };
        const target = exeMap[raw] || (raw.endsWith('.exe') ? raw : `${raw}.exe`);
        if (!/^[a-zA-Z0-9_.-]{2,50}\.exe$/i.test(target)) {
          resolve({ ok: false, error: `Nome de processo inválido: ${appName}` });
          return;
        }
        // Never allow killing critical OS processes
        const blocked = new Set(['explorer.exe', 'winlogon.exe', 'csrss.exe', 'svchost.exe', 'services.exe', 'lsass.exe', 'dwm.exe', 'system.exe']);
        if (blocked.has(target.toLowerCase())) {
          resolve({ ok: false, error: `Por segurança, não posso encerrar "${target}".` });
          return;
        }
        execFile('taskkill.exe', ['/IM', target], { windowsHide: true, timeout: 6000 }, (err, stdout, stderr) => {
          if (err) {
            resolve({ ok: false, error: stderr?.trim() || `Não foi possível fechar ${raw} (verifique se está aberto).` });
            return;
          }
          resolve({ ok: true, process: target, output: String(stdout || '').trim() });
        });
      });
    });

    ipcMain.handle('tropa:media-control', (_event, action) => {
      return new Promise((resolve) => {
        const keyMap = {
          play_pause: 179, // VK_MEDIA_PLAY_PAUSE
          play: 179,
          pause: 179,
          next: 176,       // VK_MEDIA_NEXT_TRACK
          prev: 177,       // VK_MEDIA_PREV_TRACK
          previous: 177,
          stop: 178,       // VK_MEDIA_STOP
          volume_mute: 173,
          mute: 173,
          volume_down: 174,
          volume_up: 175,
        };
        const code = keyMap[String(action || '').trim().toLowerCase()];
        if (!code) {
          resolve({ ok: false, error: `Ação de mídia inválida: ${action}` });
          return;
        }
        if (process.platform !== 'win32') {
          resolve({
            ok: false,
            unsupported: true,
            error: 'Controle de mídia do sistema disponível somente no Windows 11.',
          });
          return;
        }
        const repeat = action === 'volume_up' || action === 'volume_down' ? 4 : 1;
        const psScript = `$ws = New-Object -ComObject WScript.Shell; 1..${repeat} | ForEach-Object { $ws.SendKeys([char]${code}); Start-Sleep -Milliseconds 30 }`;
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          { windowsHide: true, timeout: 6000 },
          (err) => {
            if (err) {
              resolve({ ok: false, error: err.message });
              return;
            }
            resolve({ ok: true, action });
          }
        );
      });
    });

    ipcMain.handle('tropa:media-status', () => {
      return new Promise((resolve) => {
        if (process.platform !== 'win32') {
          resolve({ ok: false, unsupported: true, playingApp: null, tabs: getManagedTabList() });
          return;
        }
        const psScript =
          'Get-Process | Where-Object { $_.ProcessName -match "Spotify|chrome|msedge|vlc|wmplayer" -and $_.MainWindowTitle -ne "" } | Select-Object ProcessName,MainWindowTitle | ConvertTo-Json -Compress';
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          { windowsHide: true, timeout: 5000 },
          (err, stdout) => {
            if (err || !stdout?.trim()) {
              resolve({ ok: true, players: [], tabs: getManagedTabList() });
              return;
            }
            try {
              const parsed = JSON.parse(stdout.trim());
              const arr = Array.isArray(parsed) ? parsed : [parsed];
              resolve({
                ok: true,
                players: arr.map((p) => ({
                  processName: String(p.ProcessName || ''),
                  title: String(p.MainWindowTitle || ''),
                })),
                tabs: getManagedTabList(),
              });
            } catch {
              resolve({ ok: true, players: [], tabs: getManagedTabList() });
            }
          }
        );
      });
    });

    ipcMain.handle('tropa:system-power', (_event, payload) => {
      const action = String(payload?.action || '').toLowerCase();
      if (payload?.confirmedByUser !== true) {
        return { ok: false, error: 'Ação de energia exige confirmação explícita do usuário.' };
      }
      if (process.platform !== 'win32') {
        return { ok: false, unsupported: true, error: 'Controle de energia disponível somente no Windows 11.' };
      }
      try {
        const delaySec = Math.min(60, Math.max(5, Math.round(Number(payload?.delaySeconds) || 10)));
        if (action === 'shutdown') {
          spawn('shutdown.exe', ['/s', '/t', String(delaySec), '/c', `TROPA AI: desligando em ${delaySec} segundos.`], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          }).unref();
          return { ok: true, action, delaySeconds: delaySec, message: `Desligamento agendado em ${delaySec} segundos (salve seus arquivos).` };
        }
        if (action === 'restart') {
          spawn('shutdown.exe', ['/r', '/t', String(delaySec), '/c', `TROPA AI: reiniciando em ${delaySec} segundos.`], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          }).unref();
          return { ok: true, action, delaySeconds: delaySec, message: `Reinicialização agendada em ${delaySec} segundos.` };
        }
        if (action === 'abort_power') {
          spawn('shutdown.exe', ['/a'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          return { ok: true, action, message: 'Desligamento/reinicialização cancelado.' };
        }
        if (action === 'lock') {
          spawn('rundll32.exe', ['user32.dll,LockWorkStation'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          }).unref();
          return { ok: true, action, message: 'Sessão do Windows bloqueada.' };
        }
        return { ok: false, error: `Ação de energia desconhecida: ${action}` };
      } catch (err) {
        return { ok: false, error: err?.message || 'Falha ao executar comando de energia.' };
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

    // ---- TROPA AI 4.4: Windows Cursor Theme (Backup / Apply / Restore / Import) ----
    const CURSOR_ROLES = [
      'Arrow',
      'Help',
      'AppStarting',
      'Wait',
      'Crosshair',
      'IBeam',
      'NWPen',
      'No',
      'SizeNS',
      'SizeWE',
      'SizeNWSE',
      'SizeNESW',
      'SizeAll',
      'UpArrow',
      'Hand',
    ];
    const CURSOR_DIR = () => ensureDirSafe(path.join(DATA_DIR(), 'tropa-cursors'));
    const CURSOR_BACKUP_FILE = () => path.join(DATA_DIR(), 'windows-cursor-backup.json');

    const buildWindowsCurFromPng = (pngBuffer, hotspotX = 0, hotspotY = 0, size = 32) => {
      const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length < 24 || !pngBuffer.subarray(0, 8).equals(pngSig)) {
        throw new Error('O buffer fornecido não é uma imagem PNG válida.');
      }
      const clampedSize = Math.min(128, Math.max(16, Math.round(Number(size) || 32)));
      const hx = Math.min(clampedSize - 1, Math.max(0, Math.round(Number(hotspotX) || 0)));
      const hy = Math.min(clampedSize - 1, Math.max(0, Math.round(Number(hotspotY) || 0)));
      // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes) + PNG payload
      const header = Buffer.alloc(22);
      header.writeUInt16LE(0, 0);          // Reserved
      header.writeUInt16LE(2, 2);          // Type: 2 = CUR
      header.writeUInt16LE(1, 4);          // Image count = 1
      header.writeUInt8(clampedSize >= 256 ? 0 : clampedSize, 6); // Width
      header.writeUInt8(clampedSize >= 256 ? 0 : clampedSize, 7); // Height
      header.writeUInt8(0, 8);             // Color palette count
      header.writeUInt8(0, 9);             // Reserved
      header.writeUInt16LE(hx, 10);        // Hotspot X
      header.writeUInt16LE(hy, 12);        // Hotspot Y
      header.writeUInt32LE(pngBuffer.length, 14); // Payload size
      header.writeUInt32LE(22, 18);        // Offset to image data
      return Buffer.concat([header, pngBuffer]);
    };

    const readCursorRegistryValues = () => {
      return new Promise((resolve) => {
        if (process.platform !== 'win32') {
          resolve({});
          return;
        }
        execFile('reg.exe', ['query', 'HKCU\\Control Panel\\Cursors'], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
          if (err) {
            resolve({});
            return;
          }
          const map = {};
          const lines = String(stdout || '').split(/\r?\n/);
          for (const line of lines) {
            const m = line.match(/^\s{2,}(.+?)\s{2,}REG_(?:EXPAND_)?SZ\s{2,}(.*)$/);
            if (m) {
              const k = m[1].trim();
              const v = m[2].trim();
              map[k] = v;
            }
          }
          resolve(map);
        });
      });
    };

    const setCursorRegistryValue = (roleName, filePath, isExpand = true) => {
      return new Promise((resolve, reject) => {
        const regType = isExpand ? 'REG_EXPAND_SZ' : 'REG_SZ';
        const args = [
          'add',
          'HKCU\\Control Panel\\Cursors',
          '/v',
          roleName,
          '/t',
          regType,
          '/d',
          String(filePath || ''),
          '/f',
        ];
        execFile('reg.exe', args, { windowsHide: true, timeout: 5000 }, (err, _stdout, stderr) => {
          if (err) reject(new Error(String(stderr || err.message)));
          else resolve(true);
        });
      });
    };

    const broadcastCursorRefresh = () => {
      return new Promise((resolve) => {
        const ps = [
          'Add-Type -TypeDefinition @"',
          'using System;',
          'using System.Runtime.InteropServices;',
          'public class TropaCursorRefresh {',
          '  [DllImport("user32.dll", SetLastError = true)]',
          '  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);',
          '}',
          '"@;',
          '[TropaCursorRefresh]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 0x01 -bor 0x02) | Out-Null;',
        ].join('\n');
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', ps],
          { windowsHide: true, timeout: 9000 },
          (err) => resolve(!err)
        );
      });
    };

    ipcMain.handle('tropa:get-windows-cursor-status', () => {
      const backupFile = CURSOR_BACKUP_FILE();
      let backupMeta = null;
      if (fs.existsSync(backupFile)) {
        try {
          backupMeta = JSON.parse(fs.readFileSync(backupFile, 'utf-8'));
        } catch {
          backupMeta = null;
        }
      }
      return {
        supported: process.platform === 'win32',
        platform: process.platform,
        hasBackup: Boolean(backupMeta?.originalValues),
        appliedPreset: backupMeta?.appliedPreset || null,
        appliedAt: backupMeta?.appliedAt || null,
        backupSavedAt: backupMeta?.savedAt || null,
      };
    });

    ipcMain.handle('tropa:import-cursor-file', async () => {
      const picked = await dialog.showOpenDialog(mainWindow || undefined, {
        title: 'Importar cursor personalizado (PNG, CUR, ANI, ICO)',
        properties: ['openFile'],
        filters: [
          { name: 'Cursores e Imagens', extensions: ['png', 'cur', 'ani', 'ico', 'webp'] },
          { name: 'Arquivos de Cursor Windows', extensions: ['cur', 'ani', 'ico'] },
          { name: 'Imagens PNG / WEBP', extensions: ['png', 'webp'] },
        ],
      });
      if (picked.canceled || !picked.filePaths?.[0]) {
        return { canceled: true };
      }
      const filePath = picked.filePaths[0];
      const ext = path.extname(filePath).toLowerCase().replace('.', '');
      if (!['png', 'cur', 'ani', 'ico', 'webp'].includes(ext)) {
        return { canceled: false, ok: false, error: 'Formato não suportado. Use PNG, CUR, ANI, ICO ou WEBP.' };
      }
      try {
        const stat = fs.statSync(filePath);
        if (stat.size > 4 * 1024 * 1024) {
          return { canceled: false, ok: false, error: 'O arquivo excede o limite de 4 MB.' };
        }
        const raw = fs.readFileSync(filePath);
        const mime =
          ext === 'png'
            ? 'image/png'
            : ext === 'webp'
              ? 'image/webp'
              : ext === 'ico' || ext === 'cur'
                ? 'image/x-icon'
                : 'application/octet-stream';
        return {
          canceled: false,
          ok: true,
          name: path.basename(filePath),
          format: ext,
          size: stat.size,
          rawBase64: raw.toString('base64'),
          dataUrl: `data:${mime};base64,${raw.toString('base64')}`,
        };
      } catch (err) {
        return { canceled: false, ok: false, error: err?.message || 'Erro ao ler o arquivo de cursor.' };
      }
    });

    ipcMain.handle('tropa:apply-windows-cursor', async (_event, payload) => {
      if (payload?.confirmedByUser !== true) {
        return {
          ok: false,
          error: 'Alterar o cursor global do Windows exige confirmação explícita do usuário.',
        };
      }
      if (process.platform !== 'win32') {
        return {
          ok: false,
          unsupported: true,
          error: 'Aplicar o cursor no sistema inteiro está disponível somente no aplicativo desktop TROPA AI para Windows 11.',
        };
      }
      try {
        const cursorName = String(payload?.cursorName || 'tropa-custom')
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '-')
          .slice(0, 40) || 'tropa-custom';
        const format = String(payload?.format || 'png').toLowerCase();
        const size = Math.min(128, Math.max(16, Math.round(Number(payload?.size) || 32)));
        const hxPct = Math.min(100, Math.max(0, Number(payload?.hotspotX) || 0));
        const hyPct = Math.min(100, Math.max(0, Number(payload?.hotspotY) || 0));
        const hxPx = Math.round((hxPct / 100) * (size - 1));
        const hyPx = Math.round((hyPct / 100) * (size - 1));

        let outputExt = '.cur';
        let outputBuf;

        if ((format === 'cur' || format === 'ani') && typeof payload?.rawBase64 === 'string' && payload.rawBase64.length > 0) {
          outputExt = format === 'ani' ? '.ani' : '.cur';
          outputBuf = Buffer.from(payload.rawBase64, 'base64');
        } else if (typeof payload?.pngDataUrl === 'string' && payload.pngDataUrl.startsWith('data:image/png;base64,')) {
          const pngBuf = Buffer.from(payload.pngDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
          outputBuf = buildWindowsCurFromPng(pngBuf, hxPx, hyPx, size);
        } else {
          return { ok: false, error: 'Dados de imagem inválidos para criar o cursor do Windows.' };
        }

        if (outputBuf.length > 4 * 1024 * 1024) {
          return { ok: false, error: 'O arquivo de cursor gerado excede 4 MB.' };
        }

        // Save original Windows cursor settings ONCE before modifying
        const backupFile = CURSOR_BACKUP_FILE();
        let existingBackup = null;
        if (fs.existsSync(backupFile)) {
          try {
            existingBackup = JSON.parse(fs.readFileSync(backupFile, 'utf-8'));
          } catch {
            existingBackup = null;
          }
        }
        const originalValues = existingBackup?.originalValues || (await readCursorRegistryValues());

        const outPath = path.join(CURSOR_DIR(), `${cursorName}-${Date.now()}${outputExt}`);
        fs.writeFileSync(outPath, outputBuf);

        // Apply Arrow and Hand roles cleanly via reg.exe (official Windows user-level registry)
        await setCursorRegistryValue('Arrow', outPath, true);
        await setCursorRegistryValue('Hand', outPath, true);
        if (payload?.applyAllRoles === true) {
          for (const role of CURSOR_ROLES) {
            if (role !== 'IBeam' && role !== 'Arrow' && role !== 'Hand') {
              await setCursorRegistryValue(role, outPath, true).catch(() => {});
            }
          }
        }

        fs.mkdirSync(path.dirname(backupFile), { recursive: true });
        fs.writeFileSync(
          backupFile,
          JSON.stringify(
            {
              originalValues,
              savedAt: existingBackup?.savedAt || new Date().toISOString(),
              appliedPreset: cursorName,
              appliedFile: outPath,
              appliedAt: new Date().toISOString(),
            },
            null,
            2
          ),
          'utf-8'
        );

        const refreshed = await broadcastCursorRefresh();
        return {
          ok: true,
          appliedFile: outPath,
          refreshed,
          hasBackup: true,
          message: refreshed
            ? 'Cursor aplicado globalmente no Windows 11. O backup original foi salvo.'
            : 'Cursor salvo no registro do Windows. Faça logoff/login se o ponteiro não atualizar imediatamente.',
        };
      } catch (err) {
        return { ok: false, error: err?.message || 'Erro ao aplicar cursor global no Windows.' };
      }
    });

    ipcMain.handle('tropa:restore-windows-cursor', async () => {
      if (process.platform !== 'win32') {
        return {
          ok: false,
          unsupported: true,
          error: 'Restaurar o cursor global está disponível somente no Windows 11.',
        };
      }
      try {
        const backupFile = CURSOR_BACKUP_FILE();
        if (fs.existsSync(backupFile)) {
          const parsed = JSON.parse(fs.readFileSync(backupFile, 'utf-8'));
          const originals = parsed?.originalValues || {};
          for (const role of CURSOR_ROLES) {
            const val = Object.prototype.hasOwnProperty.call(originals, role) ? originals[role] : '';
            await setCursorRegistryValue(role, val, true).catch(() => {});
          }
          await broadcastCursorRefresh();
          fs.writeFileSync(
            backupFile,
            JSON.stringify(
              {
                ...parsed,
                appliedPreset: null,
                appliedFile: null,
                restoredAt: new Date().toISOString(),
              },
              null,
              2
            ),
            'utf-8'
          );
          return {
            ok: true,
            message: 'Cursor original do Windows restaurado com sucesso a partir do backup salvo.',
          };
        }
        // Fallback: clear user overrides so Windows falls back to system default Aero cursors
        for (const role of CURSOR_ROLES) {
          await setCursorRegistryValue(role, '', true).catch(() => {});
        }
        await broadcastCursorRefresh();
        return {
          ok: true,
          message: 'Cursor padrão do Windows restaurado.',
        };
      } catch (err) {
        return { ok: false, error: err?.message || 'Erro ao restaurar cursor do Windows.' };
      }
    });

    ipcMain.handle('tropa:set-pill-visible', async (_event, visible, options) => {
      return setPillVisibility(Boolean(visible), {
        persist: options?.persist !== false,
        focus: options?.focus !== undefined ? Boolean(options.focus) : Boolean(visible),
        center: Boolean(options?.center),
      });
    });

    ipcMain.handle('tropa:get-pill-status', () => {
      const exists = Boolean(pillWindow && !pillWindow.isDestroyed());
      return {
        exists,
        visible: exists && pillWindow.isVisible(),
        loaded: pillLoaded,
        enabled: readPrefs().pillEnabled !== false,
        bounds: exists ? pillWindow.getBounds() : null,
      };
    });

    ipcMain.handle('tropa:move-pill-window', (_event, x, y) => {
      if (!pillWindow || pillWindow.isDestroyed()) return false;
      const b = pillWindow.getBounds();
      const clamped = clampPillBounds(x, y, b.width, b.height);
      pillWindow.setPosition(clamped.x, clamped.y, false);
      return true;
    });

    ipcMain.handle('tropa:resize-pill-window', (_event, width, height) => {
      if (!pillWindow || pillWindow.isDestroyed()) return false;
      const b = pillWindow.getBounds();
      const clamped = clampPillBounds(b.x, b.y, width, height);
      pillWindow.setBounds(clamped, false);
      return true;
    });

    ipcMain.handle('tropa:wake-pill', async (_event, reason) => {
      const res = await setPillVisibility(true, { persist: false, focus: false });
      if (res.ok && pillWindow && !pillWindow.isDestroyed()) {
        pillWindow.webContents.send('tropa:pill-wake', { reason: String(reason || 'wake_word'), at: Date.now() });
      }
      return Boolean(res.ok);
    });

    ipcMain.handle('tropa:set-pill-ignore-mouse', (_event, _ignore) => {
      if (!pillWindow || pillWindow.isDestroyed()) return false;
      pillWindow.setIgnoreMouseEvents(false);
      return true;
    });

    // ---- TROPA AI 5.2.0: Persistent Alarm Scheduler IPC ----
    ipcMain.handle('tropa:alarms-list', () => readPersistentAlarms());

    ipcMain.handle('tropa:alarms-upsert', (_event, alarm) => {
      if (!alarm || !alarm.id || !alarm.timeHm) return { ok: false, error: 'Alarme inválido.' };
      const list = readPersistentAlarms().filter((a) => a.id !== alarm.id);
      const saved = { ...alarm, updatedAt: new Date().toISOString() };
      list.unshift(saved);
      writePersistentAlarms(list);
      return { ok: true, alarm: saved };
    });

    ipcMain.handle('tropa:alarms-sync', (_event, alarms) => {
      if (!Array.isArray(alarms)) return { ok: false, error: 'Lista inválida.' };
      const saved = writePersistentAlarms(alarms);
      return { ok: true, count: saved.length };
    });

    ipcMain.handle('tropa:alarms-delete', (_event, alarmId) => {
      const id = String(alarmId || '').trim();
      const list = readPersistentAlarms().filter((a) => a.id !== id);
      writePersistentAlarms(list);
      return { ok: true };
    });

    ipcMain.handle('tropa:alarms-test-sound', () => {
      const testAlarm = {
        id: 'alarm-test',
        label: 'Teste de som do alarme TROPA AI',
        timeHm: new Date().toTimeString().slice(0, 5),
        dateIso: new Date().toISOString().slice(0, 10),
        repeat: 'once',
        isTest: true,
      };
      notifyWindowsAlarm(testAlarm);
      return { ok: true };
    });

    // ---- TROPA AI 5.0: Fuzzy Installed App Lookup (Start Menu + common paths) ----
    ipcMain.handle('tropa:find-installed-apps', (_event, queryRaw) => {
      const query = String(queryRaw || '').toLowerCase().trim();
      if (process.platform !== 'win32') {
        return {
          ok: false,
          unsupported: true,
          matches: [],
          error: 'Busca de aplicativos instalados disponível somente no Windows 11.',
        };
      }
      try {
        const dirs = [
          path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'),
          path.join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs'),
        ];
        const found = [];
        const walk = (dir, depth = 0) => {
          if (depth > 3 || !dir || !fs.existsSync(dir)) return;
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full, depth + 1);
            else if (entry.name.toLowerCase().endsWith('.lnk')) {
              const label = entry.name.replace(/\.lnk$/i, '');
              found.push({ name: label, path: full });
            }
          }
        };
        dirs.forEach((d) => walk(d));
        const scored = found
          .map((item) => {
            const low = item.name.toLowerCase();
            let score = 0;
            if (!query) score = 1;
            else if (low === query) score = 100;
            else if (low.includes(query)) score = 70;
            else {
              const parts = query.split(/\s+/).filter(Boolean);
              const hit = parts.filter((p) => low.includes(p)).length;
              score = hit > 0 ? Math.round((hit / parts.length) * 50) : 0;
            }
            return { ...item, score };
          })
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 8);
        return { ok: true, matches: scored, ambiguous: scored.length > 1 && scored[0].score < 100 };
      } catch (err) {
        return { ok: false, matches: [], error: err?.message || 'Erro ao procurar aplicativos.' };
      }
    });

    // ---- TROPA AI 5.0: Visual Automation Layer (never bypasses UAC, requires explicit confirmation) ----
    ipcMain.handle('tropa:visual-automate', (_event, payload) => {
      if (payload?.confirmedByUser !== true) {
        return { ok: false, error: 'Automação visual exige permissão explícita do usuário.' };
      }
      if (process.platform !== 'win32') {
        return { ok: false, unsupported: true, error: 'Automação visual de desktop disponível somente no Windows 11.' };
      }
      const kind = String(payload?.kind || '').toLowerCase();
      return new Promise((resolve) => {
        let psScript = '';
        if (kind === 'click') {
          const x = Math.max(0, Math.round(Number(payload?.x) || 0));
          const y = Math.max(0, Math.round(Number(payload?.y) || 0));
          psScript = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class TropaWin { [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e); }'
[TropaWin]::SetCursorPos(${x}, ${y}) | Out-Null
[TropaWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
[TropaWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
`;
        } else if (kind === 'type') {
          const safeText = String(payload?.text || '').slice(0, 500).replace(/'/g, "''");
          psScript = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safeText}')`;
        } else if (kind === 'hotkey') {
          const safeKeys = String(payload?.keys || '').slice(0, 60).replace(/[^a-zA-Z0-9+^%~(){}-]/g, '');
          psScript = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safeKeys}')`;
        } else if (kind === 'scroll') {
          const delta = Math.max(-1200, Math.min(1200, Math.round(Number(payload?.delta) || -240)));
          psScript = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class TropaScroll { [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e); }'
[TropaScroll]::mouse_event(0x0800, 0, 0, ${delta}, [UIntPtr]::Zero)
`;
        } else {
          resolve({ ok: false, error: `Ação visual desconhecida: ${kind}` });
          return;
        }
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { windowsHide: true, timeout: 6000 }, (err) => {
          if (err) resolve({ ok: false, error: err.message });
          else resolve({ ok: true, kind });
        });
      });
    });

    // ---- TROPA AI 5.1: Local Models Native Pickers & Storage Dir ----
    // getLocalModelsDirPath() is defined at top-level to match server/appPaths.ts

    ipcMain.handle('tropa:get-local-models-dir', () => {
      const dir = getLocalModelsDirPath();
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // Ignore
      }
      return dir;
    });

    ipcMain.handle('tropa:open-local-models-dir', async () => {
      const dir = getLocalModelsDirPath();
      try {
        fs.mkdirSync(dir, { recursive: true });
        await shell.openPath(dir);
        return { ok: true, path: dir };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível abrir a pasta de modelos.' };
      }
    });

    ipcMain.handle('tropa:pick-model-file', async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return { canceled: true };
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Selecionar arquivo de modelo local — TROPA AI',
        properties: ['openFile'],
        filters: [
          { name: 'Modelos compatíveis (GGUF / Safetensors)', extensions: ['gguf', 'safetensors'] },
          { name: 'Todos os arquivos', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
      return { canceled: false, path: result.filePaths[0] };
    });

    ipcMain.handle('tropa:pick-model-folder', async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return { canceled: true };
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Selecionar pasta do modelo local — TROPA AI',
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
      return { canceled: false, path: result.filePaths[0] };
    });

    let cachedHardwareInfo = null;
    ipcMain.handle('tropa:get-device-info', async () => {
      const hostname = os.hostname() || 'Meu Computador';
      const platform = process.platform;
      const arch = process.arch;
      const release = os.release();
      let osLabel = platform === 'win32'
        ? `Windows (${release})`
        : platform === 'darwin'
          ? `macOS (${release})`
          : `Linux (${release})`;

      if (platform === 'win32' && !cachedHardwareInfo) {
        cachedHardwareInfo = await new Promise((resolve) => {
          execFile(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-ExecutionPolicy',
              'Bypass',
              '-Command',
              '$cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue; $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue; @{ manufacturer = if ($cs) { [string]$cs.Manufacturer } else { $null }; model = if ($cs) { [string]$cs.Model } else { $null }; osCaption = if ($os) { [string]$os.Caption } else { $null }; osVersion = if ($os) { [string]$os.Version } else { $null } } | ConvertTo-Json -Compress',
            ],
            { timeout: 6000, windowsHide: true },
            (err, stdout) => {
              if (err || !stdout) {
                resolve({ manufacturer: null, model: null, osCaption: null, osVersion: null });
                return;
              }
              try {
                const parsed = JSON.parse(String(stdout).trim());
                const clean = (v) => {
                  const s = typeof v === 'string' ? v.trim() : '';
                  if (!s || /^to be filled|system manufacturer|system product name|default string|unknown$/i.test(s)) return null;
                  return s;
                };
                resolve({
                  manufacturer: clean(parsed.manufacturer),
                  model: clean(parsed.model),
                  osCaption: clean(parsed.osCaption),
                  osVersion: clean(parsed.osVersion),
                });
              } catch {
                resolve({ manufacturer: null, model: null, osCaption: null, osVersion: null });
              }
            }
          );
        });
      }

      const hw = cachedHardwareInfo || { manufacturer: null, model: null, osCaption: null, osVersion: null };
      if (hw.osCaption) {
        osLabel = hw.osVersion ? `${hw.osCaption} (${hw.osVersion})` : hw.osCaption;
      }

      return {
        hostname,
        platform,
        arch,
        osLabel,
        manufacturer: hw.manufacturer || undefined,
        model: hw.model || undefined,
      };
    });

    ipcMain.handle('tropa:quit-app', () => {
      isQuitting = true;
      cancelActiveGoogleOAuth();
      killActiveCommand();
      if (pillWindow && !pillWindow.isDestroyed()) pillWindow.close();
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
