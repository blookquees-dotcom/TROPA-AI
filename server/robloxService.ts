import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type RobloxRunState = 'OFFLINE' | 'CONECTADO' | 'EM_JOGO' | 'ERRO';
export type RobloxVariant = 'web_installer' | 'microsoft_store' | 'studio';

export interface RobloxProcessInfo {
  pid: number;
  name: string;
  variant: RobloxVariant;
  variantLabel: string;
  path: string;
  windowTitle: string;
  cpuSeconds: number | null;
  memoryMb: number;
  startedAt: string | null;
  sessionSeconds: number | null;
}

export interface RobloxAccountExperienceInfo {
  username: string | null;
  userId: string | null;
  avatarUrl: string | null;
  experienceName: string | null;
  placeId: string | null;
  universeId: string | null;
  playingCount: number | null;
  connectionState: string;
  sessionSeconds: number | null;
  sourceNote: string;
}

export interface RobloxStatusSnapshot {
  state: RobloxRunState;
  stateReason: string;
  monitoringActive: boolean;
  technicalError?: string | null;
  platformSupported: boolean;
  checkedAt: string;
  activeVariant: RobloxVariant | null;
  processes: RobloxProcessInfo[];
  installedVariants: {
    webInstaller: boolean;
    microsoftStore: boolean;
    studio: boolean;
  };
  studioInstalled: boolean;
  studioPath: string | null;
  studioRunning: boolean;
  performance: {
    cpuPercent: number | null;
    memoryMb: number | null;
    fps: number | null;
    fpsNote: string;
    sessionSeconds: number | null;
    stability: 'offline' | 'stable' | 'attention' | 'high_load';
    warnings: string[];
  };
  accountInfo: RobloxAccountExperienceInfo;
}

export interface TasklistProcessEntry {
  imageName: string;
  pid: number;
  memoryMb: number;
  windowTitle: string;
}

const sessionStartByPid = new Map<number, number>();
let lastCpuSample: { atMs: number; totalCpuSec: number } | null = null;
let cachedSnapshot: { atMs: number; snapshot: RobloxStatusSnapshot } | null = null;
let inFlightSnapshotPromise: Promise<RobloxStatusSnapshot> | null = null;
const SNAPSHOT_CACHE_TTL_MS = 1200;

function resolveSystemExecutable(exeName: 'powershell.exe' | 'tasklist.exe' | 'taskkill.exe'): string {
  if (process.platform !== 'win32') return exeName;
  const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const candidate =
    exeName === 'powershell.exe'
      ? path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : path.join(sysRoot, 'System32', exeName);
  try {
    if (fs.existsSync(candidate)) return candidate;
  } catch {
    // Fallback to PATH lookup
  }
  return exeName;
}

function execFileAsync(cmd: string, args: string[], timeoutMs = 6000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const stderrText = String(stderr || '').trim();
        const detail = stderrText ? `${err.message} (${stderrText})` : err.message;
        const wrapped = new Error(detail);
        reject(wrapped);
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

export function buildEncodedPowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

export function parseTasklistCsv(csvText: string, hasVerboseTitle = false): TasklistProcessEntry[] {
  const rows: TasklistProcessEntry[] = [];
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (!line.startsWith('"')) continue;
    const cols = parseCsvRow(line);
    if (cols.length < 5) continue;
    const imageName = String(cols[0] || '').trim();
    const pid = Number.parseInt(String(cols[1] || '').trim(), 10);
    if (!imageName || !Number.isInteger(pid) || pid <= 0) continue;

    const memDigits = String(cols[4] || '').replace(/[^\d]/g, '');
    const memKb = memDigits ? Number.parseInt(memDigits, 10) : 0;
    const memoryMb = Number.isFinite(memKb) ? Math.round((memKb / 1024) * 10) / 10 : 0;
    const windowTitle = hasVerboseTitle && cols.length >= 9 ? String(cols[8] || '').trim() : '';

    rows.push({
      imageName,
      pid,
      memoryMb,
      windowTitle: windowTitle === 'N/A' || windowTitle === 'N/D' ? '' : windowTitle,
    });
  }
  return rows;
}

export function classifyRobloxProcess(
  name: string,
  exePath: string,
  options?: { commandLine?: string; windowTitle?: string; storeInstalled?: boolean }
): { variant: RobloxVariant; label: string } | null {
  const lowerName = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '');
  const lowerPath = String(exePath || '').toLowerCase();
  const lowerCmd = String(options?.commandLine || '').toLowerCase();
  const lowerTitle = String(options?.windowTitle || '').trim().toLowerCase();

  if (lowerName === 'robloxstudiobeta' || lowerPath.endsWith('\\robloxstudiobeta.exe')) {
    return { variant: 'studio', label: 'Roblox Studio' };
  }
  // Check Microsoft Store UWP package first (supports both Windows10Universal.exe and modern Store RobloxPlayerBeta.exe)
  if (
    lowerPath.includes('\\windowsapps\\robloxcorporation.') ||
    lowerCmd.includes('robloxcorporation.') ||
    (lowerName === 'windows10universal' &&
      options?.storeInstalled === true &&
      (lowerTitle === 'roblox' || lowerTitle.startsWith('roblox ')))
  ) {
    return { variant: 'microsoft_store', label: 'Roblox (Microsoft Store)' };
  }
  if (lowerName === 'robloxplayerbeta' || lowerPath.endsWith('\\robloxplayerbeta.exe')) {
    return { variant: 'web_installer', label: 'Roblox (Site Oficial)' };
  }
  return null;
}

function findInstalledStudioOnWindows(): string | null {
  const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  const roots = [
    path.join(localAppData, 'Roblox', 'Versions'),
    'C:\\Program Files (x86)\\Roblox\\Versions',
    'C:\\Program Files\\Roblox\\Versions',
  ];
  for (const root of roots) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root)) {
        const candidate = path.join(root, entry, 'RobloxStudioBeta.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  return null;
}

function detectInstalledRobloxVariantsOnWindows(): {
  webInstaller: boolean;
  microsoftStore: boolean;
  studio: boolean;
  studioPath: string | null;
} {
  if (process.platform !== 'win32') {
    return { webInstaller: false, microsoftStore: false, studio: false, studioPath: null };
  }

  const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  let webInstaller = false;
  let studioPath: string | null = null;
  let microsoftStore = false;

  const roots = [
    path.join(localAppData, 'Roblox', 'Versions'),
    'C:\\Program Files (x86)\\Roblox\\Versions',
    'C:\\Program Files\\Roblox\\Versions',
  ];

  for (const root of roots) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root)) {
        const dir = path.join(root, entry);
        if (!webInstaller && fs.existsSync(path.join(dir, 'RobloxPlayerBeta.exe'))) {
          webInstaller = true;
        }
        if (!studioPath) {
          const studioCandidate = path.join(dir, 'RobloxStudioBeta.exe');
          if (fs.existsSync(studioCandidate)) studioPath = studioCandidate;
        }
        if (webInstaller && studioPath) break;
      }
    } catch {
      // Ignore unreadable directories
    }
  }

  try {
    const packagesDir = path.join(localAppData, 'Packages');
    if (fs.existsSync(packagesDir)) {
      microsoftStore = fs
        .readdirSync(packagesDir)
        .some((name) => name.toUpperCase().startsWith('ROBLOXCORPORATION.'));
    }
  } catch {
    // Ignore unreadable Packages directory
  }

  return {
    webInstaller,
    microsoftStore,
    studio: Boolean(studioPath),
    studioPath,
  };
}

export interface RobloxLogSessionState {
  inExperience: boolean;
  placeId: string | null;
  universeId: string | null;
  userId: string | null;
  logSource: string | null;
}

const JOIN_PATTERNS = [
  /!\s*Joining game\s+'[^']*'\s+place\s+(\d{5,15})/i,
  /\[FLog::GameJoin[^\]]*\][^\n]*?\bplace(?:Id)?[:="\s]+(\d{5,15})/i,
  /\[FLog::SingleSurfaceApp\][^\n]*?start(?:ing)?[^\n]*?(?:placeId|place)\D+(\d{5,15})/i,
  /\bplaceId(?:=|":)\s*(\d{5,15})[^\n]*(?:universeId|joinScriptUrl|GameJoin)/i,
];

const LEAVE_PATTERNS = [
  /DataModel::shutdown/i,
  /Disconnecting from server|Disconnect from server|Client:Disconnect|SignalTopic[^\n]*Disconnect|NetworkClient[^\n]*remove/i,
  /Leaving game|leaveGame|SingleSurfaceApp::leaveUGCGame|Returning to Universal App|switchToLuaApp|Destroying DataModel|GuiService[^\n]*leave/i,
];

/**
 * Parses a Roblox log tail chronologically to determine whether an experience is currently active
 * or whether the user exited back to the menu (and reads strictly public non-sensitive IDs).
 */
export function parseRobloxLogSessionTail(text: string): Omit<RobloxLogSessionState, 'logSource'> {
  let inExperience = false;
  let placeId: string | null = null;
  let universeId: string | null = null;
  let userId: string | null = null;

  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;

    const uMatch =
      line.match(/"userId"\s*:\s*(\d{4,15})/i) ||
      line.match(/\buserid[:=]\s*(\d{4,15})/i);
    if (uMatch?.[1]) {
      userId = uMatch[1];
    }

    let joinedPlace: string | null = null;
    for (const pat of JOIN_PATTERNS) {
      const m = line.match(pat);
      if (m?.[1]) {
        joinedPlace = m[1];
        break;
      }
    }
    if (joinedPlace) {
      inExperience = true;
      placeId = joinedPlace;
      universeId = null;
    }

    if (inExperience) {
      const uniMatch = line.match(/\buniverseId(?:=|":|\s*:)\s*(\d{5,15})/i);
      if (uniMatch?.[1]) {
        universeId = uniMatch[1];
      }
    }

    if (LEAVE_PATTERNS.some((pat) => pat.test(line))) {
      inExperience = false;
      placeId = null;
      universeId = null;
    }
  }

  return { inExperience, placeId, universeId, userId };
}

export function getRobloxLogDirectoriesForWindows(variant: RobloxVariant | null): string[] {
  const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  const standardDir = path.join(localAppData, 'Roblox', 'logs');
  const storeDirs: string[] = [];

  try {
    const packagesDir = path.join(localAppData, 'Packages');
    if (fs.existsSync(packagesDir)) {
      for (const pkg of fs.readdirSync(packagesDir)) {
        if (pkg.toUpperCase().startsWith('ROBLOXCORPORATION.')) {
          storeDirs.push(path.join(packagesDir, pkg, 'LocalState', 'logs'));
          storeDirs.push(path.join(packagesDir, pkg, 'LocalCache', 'Local', 'Roblox', 'logs'));
        }
      }
    }
  } catch {
    // Ignore unreadable UWP Packages directory
  }

  const ordered =
    variant === 'microsoft_store'
      ? [...storeDirs, standardDir]
      : [standardDir, ...storeDirs];

  return Array.from(new Set(ordered));
}

/**
 * Reads ONLY non-sensitive public session state & IDs (inExperience / placeId / universeId / userId)
 * from the latest active Roblox log file (supporting both Website Installer & Microsoft Store UWP).
 * NEVER reads cookies, auth tokens, or private IPs.
 */
export function readPublicSessionStateFromLogs(options?: {
  variant?: RobloxVariant | null;
  processStartedAtMs?: number | null;
  logDirsOverride?: string[];
  platformOverride?: NodeJS.Platform;
}): RobloxLogSessionState {
  const activePlatform = options?.platformOverride ?? process.platform;
  if (activePlatform !== 'win32' && !options?.logDirsOverride) {
    return { inExperience: false, placeId: null, universeId: null, userId: null, logSource: null };
  }

  const dirs = options?.logDirsOverride ?? getRobloxLogDirectoriesForWindows(options?.variant ?? null);
  const candidates: Array<{ fullPath: string; mtime: number }> = [];
  const filterStudio = options?.variant === 'studio';

  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.toLowerCase().endsWith('.log')) continue;
        if (filterStudio && !/studio/i.test(f)) continue;
        if (!filterStudio && /studio/i.test(f)) continue;
        const fullPath = path.join(dir, f);
        const stat = fs.statSync(fullPath);
        candidates.push({ fullPath, mtime: stat.mtimeMs });
      }
    } catch {
      // Ignore unreadable log directory
    }
  }

  candidates.sort((a, b) => b.mtime - a.mtime);
  const minAcceptedMtime =
    typeof options?.processStartedAtMs === 'number' && Number.isFinite(options.processStartedAtMs)
      ? options.processStartedAtMs - 20_000
      : 0;

  let newestSession: RobloxLogSessionState | null = null;
  for (const item of candidates.slice(0, 3)) {
    // Skip stale logs from old sessions before the current Roblox process started
    if (minAcceptedMtime > 0 && item.mtime < minAcceptedMtime) continue;
    try {
      const stat = fs.statSync(item.fullPath);
      const readSize = Math.min(stat.size, 320_000);
      const fd = fs.openSync(item.fullPath, 'r');
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
      fs.closeSync(fd);
      const text = buf.toString('utf8');
      const parsed = parseRobloxLogSessionTail(text);

      if (!newestSession) {
        newestSession = {
          ...parsed,
          logSource: path.basename(item.fullPath),
        };
        if (newestSession.inExperience || newestSession.userId) {
          return newestSession;
        }
      } else if (!newestSession.userId && parsed.userId) {
        // Borrow only public userId if the freshly opened log hasn't written it yet; NEVER inherit old inExperience!
        return {
          ...newestSession,
          userId: parsed.userId,
        };
      }
    } catch {
      // Try next log cleanly
    }
  }

  return newestSession ?? { inExperience: false, placeId: null, universeId: null, userId: null, logSource: null };
}

/**
 * Fetches strictly public metadata from official Roblox HTTPS endpoints only (allowlisted hosts).
 */
export async function lookupPublicRobloxInfo(params: {
  username?: string;
  userId?: string;
  placeId?: string;
  universeId?: string;
}): Promise<Partial<RobloxAccountExperienceInfo>> {
  const result: Partial<RobloxAccountExperienceInfo> = {};

  try {
    let resolvedUserId = params.userId && /^\d{1,15}$/.test(params.userId) ? params.userId : null;
    if (!resolvedUserId && params.username && /^[A-Za-z0-9_]{3,20}$/.test(params.username.trim())) {
      const r = await fetch('https://users.roblox.com/v1/usernames/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: [params.username.trim()], excludeBannedUsers: false }),
        signal: AbortSignal.timeout(4500),
      });
      if (r.ok) {
        const d: any = await r.json();
        const first = d?.data?.[0];
        if (first?.id) {
          resolvedUserId = String(first.id);
          result.username = String(first.name || params.username.trim());
          result.userId = resolvedUserId;
        }
      }
    }

    if (resolvedUserId) {
      if (!result.username) {
        const r = await fetch(`https://users.roblox.com/v1/users/${encodeURIComponent(resolvedUserId)}`, {
          signal: AbortSignal.timeout(4500),
        });
        if (r.ok) {
          const d: any = await r.json();
          if (d?.name) result.username = String(d.name);
          result.userId = resolvedUserId;
        }
      }
      const thumbRes = await fetch(
        `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(resolvedUserId)}&size=150x150&format=Png&isCircular=true`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (thumbRes.ok) {
        const td: any = await thumbRes.json();
        const img = td?.data?.[0]?.imageUrl;
        if (typeof img === 'string' && img.startsWith('https://')) {
          result.avatarUrl = img;
        }
      }
    }

    let universeId = params.universeId && /^\d{1,15}$/.test(params.universeId) ? params.universeId : null;
    if (!universeId && params.placeId && /^\d{1,15}$/.test(params.placeId)) {
      result.placeId = params.placeId;
      const uRes = await fetch(
        `https://apis.roblox.com/universes/v1/places/${encodeURIComponent(params.placeId)}/universe`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (uRes.ok) {
        const ud: any = await uRes.json();
        if (ud?.universeId) universeId = String(ud.universeId);
      }
    }

    if (universeId) {
      result.universeId = universeId;
      const gRes = await fetch(
        `https://games.roblox.com/v1/games?universeIds=${encodeURIComponent(universeId)}`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (gRes.ok) {
        const gd: any = await gRes.json();
        const game = gd?.data?.[0];
        if (game) {
          if (game.name) result.experienceName = String(game.name);
          if (game.rootPlaceId) result.placeId = String(game.rootPlaceId);
          if (typeof game.playing === 'number') result.playingCount = game.playing;
        }
      }
    }
  } catch {
    // Public API timeout/offline is non-fatal; report honestly what couldn't be retrieved.
  }

  return result;
}

const TARGET_ROBLOX_NAMES_SET = new Set([
  'robloxplayerbeta.exe',
  'robloxstudiobeta.exe',
  'windows10universal.exe',
]);

const TARGET_LAUNCHER_NAMES_SET = new Set([
  'robloxplayerlauncher.exe',
  'robloxstudiolauncherbeta.exe',
]);

export const ROBLOX_POWERSHELL_PROBE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$names = @('RobloxPlayerBeta', 'RobloxStudioBeta', 'Windows10Universal')
$procs = @(Get-Process -Name $names -ErrorAction SilentlyContinue)
if ($procs.Count -eq 0) {
  Write-Output '[]'
  exit 0
}
$out = @()
foreach ($proc in $procs) {
  $p = ''
  $cmd = ''
  $st = $null
  $cpu = $null
  try { $p = [string]$proc.Path } catch {}
  try { if ($proc.StartTime) { $st = $proc.StartTime.ToUniversalTime().ToString('o') } } catch {}
  try { if ($null -ne $proc.CPU) { $cpu = [math]::Round([double]$proc.CPU, 2) } } catch {}
  if ([string]::IsNullOrWhiteSpace($p) -or $proc.ProcessName -eq 'Windows10Universal') {
    try {
      $cim = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId = " + $proc.Id) -ErrorAction SilentlyContinue
      if ($cim) {
        if ([string]::IsNullOrWhiteSpace($p) -and $cim.ExecutablePath) { $p = [string]$cim.ExecutablePath }
        if ($cim.CommandLine) { $cmd = [string]$cim.CommandLine }
        if (-not $st -and $cim.CreationDate) { $st = ([datetime]$cim.CreationDate).ToUniversalTime().ToString('o') }
      }
    } catch {}
  }
  $out += [PSCustomObject]@{
    pid = [int]$proc.Id
    name = [string]$proc.ProcessName
    path = $p
    cmd = $cmd
    title = [string]$proc.MainWindowTitle
    cpu = $cpu
    ramMb = [math]::Round(($proc.WorkingSet64 / 1MB), 1)
    start = $st
  }
}
ConvertTo-Json -InputObject @($out) -Compress -Depth 2
`.trim();

async function probeRobloxProcessesPowerShell(): Promise<{ rows: any[]; error: string | null }> {
  const psExe = resolveSystemExecutable('powershell.exe');
  const encoded = buildEncodedPowerShellCommand(ROBLOX_POWERSHELL_PROBE_SCRIPT);
  try {
    const { stdout } = await execFileAsync(
      psExe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      5500
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { rows: [], error: null };
    const parsed = JSON.parse(trimmed);
    return { rows: Array.isArray(parsed) ? parsed : [parsed], error: null };
  } catch (err: any) {
    const technical = err?.message || 'Erro desconhecido ao executar consulta PowerShell.';
    console.error('[TROPA MOD] Falha na consulta PowerShell de processos Roblox:', technical);
    return { rows: [], error: technical };
  }
}

const publicLookupCache = new Map<string, { atMs: number; info: Partial<RobloxAccountExperienceInfo> }>();
const PUBLIC_LOOKUP_CACHE_TTL_MS = 60_000;

async function lookupPublicRobloxInfoCached(params: {
  userId?: string | null;
  placeId?: string | null;
  universeId?: string | null;
}): Promise<Partial<RobloxAccountExperienceInfo>> {
  const userId = params.userId || undefined;
  const placeId = params.placeId || undefined;
  const universeId = params.universeId || undefined;
  if (!userId && !placeId && !universeId) return {};

  const cacheKey = `${userId || ''}|${placeId || ''}|${universeId || ''}`;
  const cached = publicLookupCache.get(cacheKey);
  if (cached && Date.now() - cached.atMs < PUBLIC_LOOKUP_CACHE_TTL_MS) {
    return cached.info;
  }

  const info = await lookupPublicRobloxInfo({ userId, placeId, universeId });
  publicLookupCache.set(cacheKey, { atMs: Date.now(), info });
  if (publicLookupCache.size > 40) {
    const oldestKey = publicLookupCache.keys().next().value;
    if (oldestKey) publicLookupCache.delete(oldestKey);
  }
  return info;
}

export interface RobloxWindowsProbeOps {
  platform?: NodeJS.Platform;
  detectInstalled?: () => {
    webInstaller: boolean;
    microsoftStore: boolean;
    studio: boolean;
    studioPath: string | null;
  };
  runTasklist?: () => Promise<string>;
  runTasklistVerboseUwp?: () => Promise<string>;
  runPowerShell?: () => Promise<{ rows: any[]; error: string | null }>;
  readSessionLogs?: (opts: { variant: RobloxVariant | null; processStartedAtMs: number | null }) => RobloxLogSessionState;
  lookupPublicInfo?: (params: {
    userId?: string | null;
    placeId?: string | null;
    universeId?: string | null;
  }) => Promise<Partial<RobloxAccountExperienceInfo>>;
}

export async function computeRobloxStatusSnapshotUncached(
  ops?: RobloxWindowsProbeOps
): Promise<RobloxStatusSnapshot> {
  const checkedAt = new Date().toISOString();
  const activePlatform = ops?.platform ?? process.platform;

  if (activePlatform !== 'win32') {
    return {
      state: 'OFFLINE',
      stateReason: 'Detecção nativa de processos Roblox disponível apenas no Windows.',
      monitoringActive: false,
      technicalError: null,
      platformSupported: false,
      checkedAt,
      activeVariant: null,
      processes: [],
      installedVariants: { webInstaller: false, microsoftStore: false, studio: false },
      studioInstalled: false,
      studioPath: null,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Indisponível fora do Windows.',
        sessionSeconds: null,
        stability: 'offline',
        warnings: [],
      },
      accountInfo: {
        username: null,
        userId: null,
        avatarUrl: null,
        experienceName: null,
        placeId: null,
        universeId: null,
        playingCount: null,
        connectionState: 'OFFLINE',
        sessionSeconds: null,
        sourceNote: 'Nenhuma sessão detectada neste sistema operacional.',
      },
    };
  }

  const installed = ops?.detectInstalled ? ops.detectInstalled() : detectInstalledRobloxVariantsOnWindows();
  const anyInstalled = installed.webInstaller || installed.microsoftStore || installed.studio;

  // Stage 1: ultra-fast, privilege-free tasklist.exe check (avoids spawning PowerShell repeatedly when Roblox is closed)
  const tasklistExe = resolveSystemExecutable('tasklist.exe');
  let tasklistEntries: TasklistProcessEntry[] = [];
  let tasklistError: string | null = null;
  try {
    const stdout = ops?.runTasklist
      ? await ops.runTasklist()
      : (await execFileAsync(tasklistExe, ['/FO', 'CSV', '/NH'], 4500)).stdout;
    tasklistEntries = parseTasklistCsv(stdout, false);
  } catch (err: any) {
    tasklistError = err?.message || 'Falha ao executar tasklist.exe.';
    console.error('[TROPA MOD] Falha no tasklist.exe:', tasklistError);
  }

  const candidateTaskEntries = tasklistEntries.filter((e) =>
    TARGET_ROBLOX_NAMES_SET.has(e.imageName.toLowerCase())
  );
  const launcherTaskEntries = tasklistEntries.filter((e) =>
    TARGET_LAUNCHER_NAMES_SET.has(e.imageName.toLowerCase())
  );

  // Fast exit: tasklist succeeded and NO Roblox/UWP candidates are running -> OFFLINE (Cinza) without spawning PowerShell
  if (!tasklistError && candidateTaskEntries.length === 0) {
    lastCpuSample = null;
    sessionStartByPid.clear();

    if (launcherTaskEntries.length > 0) {
      return {
        state: 'CONECTADO',
        stateReason: 'Aguardando entrada no jogo (Roblox inicializando).',
        monitoringActive: true,
        technicalError: null,
        platformSupported: true,
        checkedAt,
        activeVariant: launcherTaskEntries[0].imageName.toLowerCase().includes('studio') ? 'studio' : 'web_installer',
        processes: [],
        installedVariants: {
          webInstaller: installed.webInstaller,
          microsoftStore: installed.microsoftStore,
          studio: installed.studio,
        },
        studioInstalled: installed.studio,
        studioPath: installed.studioPath,
        studioRunning: false,
        performance: {
          cpuPercent: null,
          memoryMb: launcherTaskEntries[0].memoryMb,
          fps: null,
          fpsNote: 'Indisponível (Roblox inicializando).',
          sessionSeconds: null,
          stability: 'stable',
          warnings: [],
        },
        accountInfo: {
          username: null,
          userId: null,
          avatarUrl: null,
          experienceName: null,
          placeId: null,
          universeId: null,
          playingCount: null,
          connectionState: 'CONECTADO',
          sessionSeconds: null,
          sourceNote: 'Inicializador oficial em execução — aguardando entrada no jogo.',
        },
      };
    }

    return {
      state: 'OFFLINE',
      stateReason: anyInstalled
        ? 'Nenhum processo Roblox detectado.'
        : 'Nenhuma instalação ou processo Roblox em execução.',
      monitoringActive: false,
      technicalError: null,
      platformSupported: true,
      checkedAt,
      activeVariant: null,
      processes: [],
      installedVariants: {
        webInstaller: installed.webInstaller,
        microsoftStore: installed.microsoftStore,
        studio: installed.studio,
      },
      studioInstalled: installed.studio,
      studioPath: installed.studioPath,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Indisponível (Roblox offline).',
        sessionSeconds: null,
        stability: 'offline',
        warnings: [],
      },
      accountInfo: {
        username: null,
        userId: null,
        avatarUrl: null,
        experienceName: null,
        placeId: null,
        universeId: null,
        playingCount: null,
        connectionState: 'OFFLINE',
        sessionSeconds: null,
        sourceNote: 'Roblox fechado — nenhuma sessão ativa.',
      },
    };
  }

  // Stage 2: Enrich running candidate processes using privilege-free EncodedCommand PowerShell (fallback to tasklist if blocked)
  const psProbe = ops?.runPowerShell ? await ops.runPowerShell() : await probeRobloxProcessesPowerShell();
  let rawProcesses: any[] = psProbe.rows;

  // If PowerShell failed or returned nothing despite tasklist finding targets, build graceful fallback rows from tasklist
  if ((psProbe.error || rawProcesses.length === 0) && candidateTaskEntries.length > 0) {
    let verboseEntries: TasklistProcessEntry[] = candidateTaskEntries;
    if (candidateTaskEntries.some((e) => e.imageName.toLowerCase() === 'windows10universal.exe')) {
      try {
        const stdout = ops?.runTasklistVerboseUwp
          ? await ops.runTasklistVerboseUwp()
          : (await execFileAsync(
              tasklistExe,
              ['/V', '/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Windows10Universal.exe'],
              4000
            )).stdout;
        const parsedVerbose = parseTasklistCsv(stdout, true);
        if (parsedVerbose.length > 0) {
          verboseEntries = [
            ...candidateTaskEntries.filter((e) => e.imageName.toLowerCase() !== 'windows10universal.exe'),
            ...parsedVerbose,
          ];
        }
      } catch {
        // Non-fatal
      }
    }
    rawProcesses = verboseEntries.map((entry) => ({
      pid: entry.pid,
      name: entry.imageName.replace(/\.exe$/i, ''),
      path: '',
      cmd: '',
      title: entry.windowTitle || '',
      cpu: null,
      ramMb: entry.memoryMb,
      start: null,
    }));
  }

  // Both tasklist AND PowerShell failed completely -> report clean informative ERRO + log technicalError
  if (tasklistError && psProbe.error && rawProcesses.length === 0) {
    const combinedTechError = `tasklist: ${tasklistError} | powershell: ${psProbe.error}`;
    return {
      state: 'ERRO',
      stateReason: 'Não foi possível consultar os processos do Windows automaticamente.',
      monitoringActive: false,
      technicalError: combinedTechError,
      platformSupported: true,
      checkedAt,
      activeVariant: null,
      processes: [],
      installedVariants: {
        webInstaller: installed.webInstaller,
        microsoftStore: installed.microsoftStore,
        studio: installed.studio,
      },
      studioInstalled: installed.studio,
      studioPath: installed.studioPath,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Indisponível (falha ao consultar processos do sistema).',
        sessionSeconds: null,
        stability: 'offline',
        warnings: ['Consulta de processos do Windows indisponível no momento.'],
      },
      accountInfo: {
        username: null,
        userId: null,
        avatarUrl: null,
        experienceName: null,
        placeId: null,
        universeId: null,
        playingCount: null,
        connectionState: 'ERRO',
        sessionSeconds: null,
        sourceNote: 'Erro técnico registrado na consulta de processos.',
      },
    };
  }

  const nowMs = Date.now();
  const processes: RobloxProcessInfo[] = [];
  const alivePids = new Set<number>();

  for (const row of rawProcesses) {
    const pid = Number(row?.pid || 0);
    if (!pid) continue;
    const classified = classifyRobloxProcess(row?.name, row?.path, {
      commandLine: row?.cmd,
      windowTitle: row?.title,
      storeInstalled: installed.microsoftStore,
    });
    if (!classified) continue;

    alivePids.add(pid);
    const parsedStart = row?.start ? Date.parse(String(row.start)) : NaN;
    if (!sessionStartByPid.has(pid)) {
      sessionStartByPid.set(pid, Number.isFinite(parsedStart) ? parsedStart : nowMs);
    }
    const startMs = sessionStartByPid.get(pid)!;
    const sessionSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));

    processes.push({
      pid,
      name: String(row.name),
      variant: classified.variant,
      variantLabel: classified.label,
      path: String(row.path || ''),
      windowTitle: String(row.title || ''),
      cpuSeconds: typeof row.cpu === 'number' ? row.cpu : null,
      memoryMb: typeof row.ramMb === 'number' ? row.ramMb : 0,
      startedAt: Number.isFinite(parsedStart) ? String(row.start) : new Date(startMs).toISOString(),
      sessionSeconds,
    });
  }

  for (const pid of sessionStartByPid.keys()) {
    if (!alivePids.has(pid)) sessionStartByPid.delete(pid);
  }

  const playerProc =
    processes.find((p) => p.variant === 'web_installer' || p.variant === 'microsoft_store') || null;
  const studioProc = processes.find((p) => p.variant === 'studio') || null;
  const primaryProc = playerProc || studioProc;

  // Real CPU% delta across polls
  let cpuPercent: number | null = null;
  if (processes.length > 0 && processes.some((p) => p.cpuSeconds !== null)) {
    const totalCpuSec = processes.reduce((acc, p) => acc + (p.cpuSeconds || 0), 0);
    if (lastCpuSample && nowMs > lastCpuSample.atMs) {
      const elapsedSec = (nowMs - lastCpuSample.atMs) / 1000;
      const cpuCores = Math.max(1, os.cpus().length);
      const rawPct = ((totalCpuSec - lastCpuSample.totalCpuSec) / (elapsedSec * cpuCores)) * 100;
      if (Number.isFinite(rawPct) && rawPct >= 0) {
        cpuPercent = Math.min(100, Math.round(rawPct * 10) / 10);
      }
    }
    lastCpuSample = { atMs: nowMs, totalCpuSec };
  }

  const memoryMb =
    processes.length > 0 ? Math.round(processes.reduce((acc, p) => acc + p.memoryMb, 0) * 10) / 10 : null;

  const warnings: string[] = [];
  let stability: RobloxStatusSnapshot['performance']['stability'] = primaryProc ? 'stable' : 'offline';
  if (memoryMb !== null && memoryMb >= 4096) {
    stability = 'high_load';
    warnings.push(`Uso elevado de RAM pelo Roblox (${memoryMb} MB).`);
  } else if (memoryMb !== null && memoryMb >= 2800) {
    stability = 'attention';
    warnings.push(`Consumo moderado/alto de RAM (${memoryMb} MB).`);
  }
  if (cpuPercent !== null && cpuPercent >= 85) {
    stability = 'high_load';
    warnings.push(`Uso elevado de CPU (${cpuPercent}%).`);
  } else if (cpuPercent !== null && cpuPercent >= 60 && stability === 'stable') {
    stability = 'attention';
  }

  if (!primaryProc) {
    lastCpuSample = null;
    return {
      state: 'OFFLINE',
      stateReason: anyInstalled
        ? 'Nenhum processo Roblox detectado.'
        : 'Nenhuma instalação ou processo Roblox em execução.',
      monitoringActive: false,
      technicalError: null,
      platformSupported: true,
      checkedAt,
      activeVariant: null,
      processes: [],
      installedVariants: {
        webInstaller: installed.webInstaller,
        microsoftStore: installed.microsoftStore,
        studio: installed.studio,
      },
      studioInstalled: installed.studio,
      studioPath: installed.studioPath,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Indisponível (Roblox offline).',
        sessionSeconds: null,
        stability: 'offline',
        warnings: [],
      },
      accountInfo: {
        username: null,
        userId: null,
        avatarUrl: null,
        experienceName: null,
        placeId: null,
        universeId: null,
        playingCount: null,
        connectionState: 'OFFLINE',
        sessionSeconds: null,
        sourceNote: 'Roblox fechado — nenhuma sessão ativa.',
      },
    };
  }

  // Stage 3: Chronological session & experience detection (supports both Website Installer & Microsoft Store UWP)
  const procStartMs = primaryProc.startedAt ? Date.parse(primaryProc.startedAt) : null;
  const sessionLog = ops?.readSessionLogs
    ? ops.readSessionLogs({
        variant: primaryProc.variant,
        processStartedAtMs: Number.isFinite(procStartMs) ? procStartMs : null,
      })
    : readPublicSessionStateFromLogs({
        variant: primaryProc.variant,
        processStartedAtMs: Number.isFinite(procStartMs) ? procStartMs : null,
      });

  const isExperienceLoaded = Boolean(sessionLog.inExperience && (sessionLog.placeId || sessionLog.universeId));
  const lookupFn = ops?.lookupPublicInfo ?? lookupPublicRobloxInfoCached;

  const publicInfo = await lookupFn({
    userId: sessionLog.userId,
    placeId: isExperienceLoaded ? sessionLog.placeId : null,
    universeId: isExperienceLoaded ? sessionLog.universeId : null,
  });

  const resolvedExperienceName = isExperienceLoaded
    ? publicInfo.experienceName ||
      (sessionLog.placeId ? `Experiência #${sessionLog.placeId}` : 'Experiência ativa')
    : null;

  const state: RobloxRunState = isExperienceLoaded ? 'EM_JOGO' : 'CONECTADO';
  const stateReason =
    state === 'EM_JOGO'
      ? `Monitoramento ativo · ${resolvedExperienceName}`
      : 'Aguardando entrada no jogo';

  const accountInfo: RobloxAccountExperienceInfo = {
    username: publicInfo.username || null,
    userId: sessionLog.userId || publicInfo.userId || null,
    avatarUrl: publicInfo.avatarUrl || null,
    experienceName: resolvedExperienceName,
    placeId: isExperienceLoaded ? (publicInfo.placeId || sessionLog.placeId) : null,
    universeId: isExperienceLoaded ? (publicInfo.universeId || sessionLog.universeId) : null,
    playingCount: isExperienceLoaded ? (publicInfo.playingCount ?? null) : null,
    connectionState: state,
    sessionSeconds: primaryProc.sessionSeconds ?? null,
    sourceNote:
      state === 'EM_JOGO'
        ? 'Experiência identificada via sessão local e APIs públicas oficiais.'
        : sessionLog.userId
          ? 'Conta identificada via dados públicos autorizados — aguardando entrada no jogo.'
          : 'Aguardando entrada no jogo (conta exibida apenas com dados autorizados).',
  };

  return {
    state,
    stateReason,
    monitoringActive: true,
    technicalError: psProbe.error ? `Modo de fallback ativo (${psProbe.error})` : null,
    platformSupported: true,
    checkedAt,
    activeVariant: primaryProc.variant,
    processes,
    installedVariants: {
      webInstaller: installed.webInstaller,
      microsoftStore: installed.microsoftStore,
      studio: installed.studio,
    },
    studioInstalled: installed.studio,
    studioPath: installed.studioPath,
    studioRunning: Boolean(studioProc),
    performance: {
      cpuPercent,
      memoryMb,
      fps: null,
      fpsNote: 'Indisponível externamente sem telemetria interna do jogo/Studio.',
      sessionSeconds: primaryProc.sessionSeconds ?? null,
      stability,
      warnings,
    },
    accountInfo,
  };
}

export async function getRobloxStatusSnapshot(force = false): Promise<RobloxStatusSnapshot> {
  const now = Date.now();
  if (!force && cachedSnapshot && now - cachedSnapshot.atMs < SNAPSHOT_CACHE_TTL_MS) {
    return cachedSnapshot.snapshot;
  }
  if (!force && inFlightSnapshotPromise) {
    return inFlightSnapshotPromise;
  }
  const pending = computeRobloxStatusSnapshotUncached()
    .then((snapshot) => {
      cachedSnapshot = { atMs: Date.now(), snapshot };
      return snapshot;
    })
    .finally(() => {
      if (inFlightSnapshotPromise === pending) {
        inFlightSnapshotPromise = null;
      }
    });
  inFlightSnapshotPromise = pending;
  return pending;
}

/**
 * Terminates ONLY verified official Roblox PIDs explicitly selected by the user.
 * Never kills generic Windows processes or non-Roblox applications!
 */
export async function closeSelectedRobloxProcesses(targetPids: number[]): Promise<{
  ok: boolean;
  closedPids: number[];
  failed: Array<{ pid: number; error: string }>;
  snapshot: RobloxStatusSnapshot;
}> {
  const snapshotBefore = await getRobloxStatusSnapshot(true);
  const verifiedSet = new Set(snapshotBefore.processes.map((p) => p.pid));
  const requested = Array.from(new Set(targetPids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)));
  const closedPids: number[] = [];
  const failed: Array<{ pid: number; error: string }> = [];
  const taskkillExe = resolveSystemExecutable('taskkill.exe');

  for (const pid of requested) {
    if (!verifiedSet.has(pid)) {
      failed.push({ pid, error: 'PID não pertence a um processo oficial do Roblox ativo (bloqueado por segurança).' });
      continue;
    }
    try {
      await execFileAsync(taskkillExe, ['/PID', String(pid), '/F'], 5000);
      closedPids.push(pid);
      sessionStartByPid.delete(pid);
    } catch (err: any) {
      failed.push({ pid, error: err?.message || 'Falha ao encerrar processo.' });
    }
  }

  lastCpuSample = null;
  const snapshot = await getRobloxStatusSnapshot(true);
  return { ok: failed.length === 0, closedPids, failed, snapshot };
}

export async function openRobloxStudioProject(placePath?: string): Promise<{ ok: boolean; error?: string; openedPath?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Abertura nativa do Roblox Studio disponível somente no Windows.' };
  }
  const studioPath = findInstalledStudioOnWindows();
  if (!studioPath) {
    return { ok: false, error: 'Roblox Studio não foi encontrado neste computador Windows.' };
  }
  if (placePath && placePath.trim()) {
    const resolved = path.resolve(placePath.trim());
    if (!/\.(rbxl|rbxlx)$/i.test(resolved)) {
      return { ok: false, error: 'Selecione um arquivo de projeto Roblox válido (.rbxl ou .rbxlx).' };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: `Arquivo de projeto não encontrado: ${resolved}` };
    }
    const { spawn } = await import('node:child_process');
    const child = spawn(studioPath, [resolved], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, openedPath: resolved };
  }
  const { spawn } = await import('node:child_process');
  const child = spawn(studioPath, [], { detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true, openedPath: studioPath };
}
