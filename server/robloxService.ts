import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type RobloxRunState = 'OFFLINE' | 'INICIANDO' | 'ONLINE' | 'ERRO';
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
  platformSupported: boolean;
  checkedAt: string;
  activeVariant: RobloxVariant | null;
  processes: RobloxProcessInfo[];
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

const sessionStartByPid = new Map<number, number>();
let lastCpuSample: { atMs: number; totalCpuSec: number } | null = null;

function execFileAsync(cmd: string, args: string[], timeoutMs = 6000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export function classifyRobloxProcess(name: string, exePath: string): { variant: RobloxVariant; label: string } | null {
  const lowerName = String(name || '').toLowerCase();
  const lowerPath = String(exePath || '').toLowerCase();

  if (lowerName === 'robloxstudiobeta' || lowerPath.endsWith('\\robloxstudiobeta.exe')) {
    return { variant: 'studio', label: 'Roblox Studio' };
  }
  if (lowerName === 'robloxplayerbeta' || lowerPath.endsWith('\\robloxplayerbeta.exe')) {
    return { variant: 'web_installer', label: 'Roblox (Site Oficial)' };
  }
  // Microsoft Store UWP package ONLY — strict WindowsApps\ROBLOXCORPORATION check prevents false positives!
  if (
    lowerName === 'windows10universal' &&
    lowerPath.includes('\\windowsapps\\robloxcorporation.')
  ) {
    return { variant: 'microsoft_store', label: 'Roblox (Microsoft Store)' };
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

/**
 * Reads ONLY non-sensitive public session IDs (placeId / universeId / userId) from the latest
 * local Roblox Player log file on Windows. NEVER reads cookies, auth tokens, or other players' IPs.
 */
function readPublicSessionIdsFromLogs(): {
  placeId: string | null;
  universeId: string | null;
  userId: string | null;
} {
  if (process.platform !== 'win32') {
    return { placeId: null, universeId: null, userId: null };
  }
  const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  const logDir = path.join(localAppData, 'Roblox', 'logs');
  try {
    if (!fs.existsSync(logDir)) return { placeId: null, universeId: null, userId: null };
    const logs = fs
      .readdirSync(logDir)
      .filter((f) => f.endsWith('.log') && /player/i.test(f))
      .map((f) => ({ f, mtime: fs.statSync(path.join(logDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 2);

    for (const item of logs) {
      const fullPath = path.join(logDir, item.f);
      const stat = fs.statSync(fullPath);
      const readSize = Math.min(stat.size, 180_000);
      const fd = fs.openSync(fullPath, 'r');
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
      fs.closeSync(fd);
      const text = buf.toString('utf8');

      const placeMatch = text.match(/placeid[:=]\s*(\d{5,15})/i) || text.match(/Joining game '[^']*' place (\d{5,15})/i);
      const universeMatch = text.match(/universeid[:=]\s*(\d{5,15})/i);
      const userMatch = text.match(/"userid"\s*:\s*(\d{4,15})/i) || text.match(/userid[:=]\s*(\d{4,15})/i);

      if (placeMatch || universeMatch || userMatch) {
        return {
          placeId: placeMatch?.[1] || null,
          universeId: universeMatch?.[1] || null,
          userId: userMatch?.[1] || null,
        };
      }
    }
  } catch {
    // Ignore log read errors cleanly
  }
  return { placeId: null, universeId: null, userId: null };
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

export async function getRobloxStatusSnapshot(): Promise<RobloxStatusSnapshot> {
  const checkedAt = new Date().toISOString();

  if (process.platform !== 'win32') {
    return {
      state: 'OFFLINE',
      stateReason: 'Detecção nativa de processos Roblox disponível apenas no Windows.',
      platformSupported: false,
      checkedAt,
      activeVariant: null,
      processes: [],
      studioInstalled: false,
      studioPath: null,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Não disponível fora do Windows / sem telemetria do jogo.',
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

  const studioPath = findInstalledStudioOnWindows();
  const psScript = [
    '$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in @("RobloxPlayerBeta","RobloxStudioBeta","Windows10Universal") }',
    '$out = @($procs | ForEach-Object {',
    '  $p = $null; try { $p = $_.Path } catch {}',
    '  $st = $null; try { $st = $_.StartTime.ToUniversalTime().ToString("o") } catch {}',
    '  $cpu = $null; try { $cpu = [math]::Round($_.CPU, 2) } catch {}',
    '  [PSCustomObject]@{',
    '    pid = $_.Id; name = $_.ProcessName; path = ($p + ""); title = ($_.MainWindowTitle + "");',
    '    cpu = $cpu; ramMb = [math]::Round($_.WorkingSet64 / 1MB, 1); start = $st',
    '  }',
    '})',
    'ConvertTo-Json -InputObject $out -Compress -Depth 2',
  ].join('; ');

  let rawProcesses: any[] = [];
  let probeError: string | null = null;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      6000
    );
    const trimmed = stdout.trim();
    if (trimmed) {
      const parsed = JSON.parse(trimmed);
      rawProcesses = Array.isArray(parsed) ? parsed : [parsed];
    }
  } catch (err: any) {
    probeError = err?.message || 'Falha ao consultar processos do Windows.';
  }

  if (probeError) {
    return {
      state: 'ERRO',
      stateReason: probeError,
      platformSupported: true,
      checkedAt,
      activeVariant: null,
      processes: [],
      studioInstalled: Boolean(studioPath),
      studioPath,
      studioRunning: false,
      performance: {
        cpuPercent: null,
        memoryMb: null,
        fps: null,
        fpsNote: 'Indisponível (erro ao consultar processos).',
        sessionSeconds: null,
        stability: 'offline',
        warnings: [probeError],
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
        sourceNote: probeError,
      },
    };
  }

  const nowMs = Date.now();
  const processes: RobloxProcessInfo[] = [];
  const alivePids = new Set<number>();

  for (const row of rawProcesses) {
    const pid = Number(row?.pid || 0);
    if (!pid) continue;
    const classified = classifyRobloxProcess(row?.name, row?.path);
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

  let state: RobloxRunState = 'OFFLINE';
  let stateReason = 'Nenhum processo oficial do Roblox em execução.';
  if (primaryProc) {
    if (primaryProc.sessionSeconds !== null && primaryProc.sessionSeconds < 8 && !primaryProc.windowTitle) {
      state = 'INICIANDO';
      stateReason = `${primaryProc.variantLabel} detectado — inicializando.`;
    } else {
      state = 'ONLINE';
      stateReason = `${primaryProc.variantLabel} ativo${primaryProc.windowTitle ? ` (${primaryProc.windowTitle})` : ''}.`;
    }
  } else {
    lastCpuSample = null;
  }

  // Real CPU% delta across polls
  let cpuPercent: number | null = null;
  if (processes.length > 0) {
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

  const memoryMb = processes.length > 0
    ? Math.round(processes.reduce((acc, p) => acc + p.memoryMb, 0) * 10) / 10
    : null;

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

  let accountInfo: RobloxAccountExperienceInfo = {
    username: null,
    userId: null,
    avatarUrl: null,
    experienceName: null,
    placeId: null,
    universeId: null,
    playingCount: null,
    connectionState: state,
    sessionSeconds: primaryProc?.sessionSeconds ?? null,
    sourceNote: primaryProc
      ? 'Aguardando identificação pública autorizada (logs locais não contêm IDs ou UWP isolado).'
      : 'Roblox fechado — nenhuma sessão ativa.',
  };

  if (playerProc) {
    const ids = readPublicSessionIdsFromLogs();
    if (ids.userId || ids.placeId || ids.universeId) {
      accountInfo = {
        ...accountInfo,
        userId: ids.userId,
        placeId: ids.placeId,
        universeId: ids.universeId,
        sourceNote: 'IDs públicos obtidos dos logs locais (sem cookies/IPs privados).',
      };
    }
  }

  return {
    state,
    stateReason,
    platformSupported: true,
    checkedAt,
    activeVariant: primaryProc?.variant ?? null,
    processes,
    studioInstalled: Boolean(studioPath),
    studioPath,
    studioRunning: Boolean(studioProc),
    performance: {
      cpuPercent,
      memoryMb,
      fps: null,
      fpsNote: 'Não disponível externamente sem telemetria interna do jogo/Studio.',
      sessionSeconds: primaryProc?.sessionSeconds ?? null,
      stability,
      warnings,
    },
    accountInfo,
  };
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
  const snapshotBefore = await getRobloxStatusSnapshot();
  const verifiedSet = new Set(snapshotBefore.processes.map((p) => p.pid));
  const requested = Array.from(new Set(targetPids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)));
  const closedPids: number[] = [];
  const failed: Array<{ pid: number; error: string }> = [];

  for (const pid of requested) {
    if (!verifiedSet.has(pid)) {
      failed.push({ pid, error: 'PID não pertence a um processo oficial do Roblox ativo (bloqueado por segurança).' });
      continue;
    }
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(pid), '/F'], 5000);
      closedPids.push(pid);
      sessionStartByPid.delete(pid);
    } catch (err: any) {
      failed.push({ pid, error: err?.message || 'Falha ao encerrar processo.' });
    }
  }

  lastCpuSample = null;
  const snapshot = await getRobloxStatusSnapshot();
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
