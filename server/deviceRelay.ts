import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRelayDataDir, getRelayStoreFile } from './appPaths.ts';

// Server-only signing key (never hardcoded; fallback generated in memory for local dev)
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32);
function getSigningKey(): Buffer {
  const fromEnv = process.env.TROPA_RELAY_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) {
    return crypto.createHash('sha256').update(fromEnv).digest();
  }
  return EPHEMERAL_SIGNING_KEY;
}

function getStoreFile(): string {
  return getRelayStoreFile();
}

const PAIRING_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_PAIRING_ATTEMPTS = 5;
const LOCKOUT_MS = 10 * 60 * 1000;
const NONCE_WINDOW_MS = 120 * 1000;

export const CURRENT_TERMS_VERSION = '2026-12-23-v1';

export type DevicePlatform = 'windows' | 'android' | 'web';

export interface PairedDeviceRecord {
  id: string;
  accountId: string;
  name: string;
  platform: DevicePlatform;
  osLabel: string;
  role: 'desktop_host' | 'mobile_controller';
  pairedPcId?: string;
  status: 'online' | 'offline';
  executionState: 'idle' | 'running' | 'awaiting_confirmation';
  allowRemoteScreen: boolean;
  lastSeenAt: string;
  pairedAt: string;
  revokedAt?: string;
  refreshTokenHash: string;
  refreshTokenExpiresAt: number;
}

export interface PendingPairingRequest {
  id: string;
  accountId: string;
  pcDeviceId: string;
  pcName: string;
  pcOsLabel: string;
  codeHash: string;
  createdAt: string;
  expiresAt: number;
  used: boolean;
  mobileCandidate?: {
    deviceName: string;
    osLabel: string;
    candidateId: string;
  };
  confirmedOnPc: boolean;
  rejectedOnPc: boolean;
}

export interface RemoteTaskRecord {
  id: string;
  accountId: string;
  sourceDeviceId: string;
  targetPcId: string;
  kind: 'chat' | 'voice_command' | 'capture_screen' | 'create_alarm' | 'cancel_task';
  title: string;
  prompt: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
  progressPct: number | null; // Strictly null unless Desktop reports real progress!
  resultSummary?: string;
  errorMessage?: string;
  artifacts: Array<{ name: string; type: string; sizeBytes: number; createdAt: string; downloadRef?: string }>;
  screenshotDataUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PcAlarmRecord {
  id: string;
  accountId: string;
  targetPcId: string;
  label: string;
  dateIso: string; // YYYY-MM-DD
  timeHm: string;  // HH:mm
  repeat: 'once' | 'daily' | 'weekdays' | 'weekends';
  soundMode: 'default_chime' | 'custom_mp3';
  customMp3Name?: string;
  enabled: boolean;
  source: 'desktop' | 'android';
  createdAt: string;
  lastTriggeredDate?: string;
}

export interface TermsAcceptanceRecord {
  accountId: string;
  email: string;
  termsVersion: string;
  appVersion: string;
  platform: DevicePlatform;
  acceptedAt: string;
}

export interface SecurityAuditEvent {
  id: string;
  accountId: string;
  event: string;
  detail: string;
  at: string;
  severity: 'info' | 'warning' | 'security';
}

interface RelayStore {
  devices: PairedDeviceRecord[];
  pairings: PendingPairingRequest[];
  tasks: RemoteTaskRecord[];
  alarms: PcAlarmRecord[];
  termsAcceptances: TermsAcceptanceRecord[];
  audit: SecurityAuditEvent[];
}

const emptyStore = (): RelayStore => ({
  devices: [],
  pairings: [],
  tasks: [],
  alarms: [],
  termsAcceptances: [],
  audit: [],
});

function loadStore(): RelayStore {
  try {
    const storeFile = getStoreFile();
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    if (!fs.existsSync(storeFile)) return emptyStore();
    const parsed = JSON.parse(fs.readFileSync(storeFile, 'utf-8'));
    return {
      devices: Array.isArray(parsed?.devices) ? parsed.devices : [],
      pairings: Array.isArray(parsed?.pairings) ? parsed.pairings : [],
      tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
      alarms: Array.isArray(parsed?.alarms) ? parsed.alarms : [],
      termsAcceptances: Array.isArray(parsed?.termsAcceptances) ? parsed.termsAcceptances : [],
      audit: Array.isArray(parsed?.audit) ? parsed.audit : [],
    };
  } catch {
    return emptyStore();
  }
}

function saveStore(store: RelayStore): void {
  const dir = getRelayDataDir();
  const storeFile = path.join(dir, 'relay-store.json');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${storeFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmp, storeFile);
}

function hashSecret(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function logSecurity(store: RelayStore, accountId: string, event: string, detail: string, severity: SecurityAuditEvent['severity'] = 'info') {
  store.audit.unshift({
    id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    accountId,
    event,
    detail,
    at: new Date().toISOString(),
    severity,
  });
  store.audit = store.audit.slice(0, 200);
}

// In-memory rate-limit & nonce replay cache
const failedPairingAttempts = new Map<string, { count: number; lockedUntil: number }>();
const seenNonces = new Map<string, number>();

function cleanupNonces() {
  const now = Date.now();
  for (const [k, exp] of seenNonces.entries()) {
    if (exp < now) seenNonces.delete(k);
  }
}

export function checkAndRecordNonce(deviceId: string, nonce: string, timestampMs: number): { ok: boolean; error?: string } {
  cleanupNonces();
  if (!nonce || nonce.length < 8 || nonce.length > 128) {
    return { ok: false, error: 'Nonce ausente ou inválido.' };
  }
  const now = Date.now();
  if (!Number.isFinite(timestampMs) || Math.abs(now - timestampMs) > NONCE_WINDOW_MS) {
    return { ok: false, error: 'Requisição expirada (janela de tempo inválida).' };
  }
  const key = `${deviceId}:${nonce}`;
  if (seenNonces.has(key)) {
    return { ok: false, error: 'Mensagem repetida bloqueada (proteção anti-replay).' };
  }
  seenNonces.set(key, now + NONCE_WINDOW_MS);
  return { ok: true };
}

export function isRateLimitedPairing(rateKey: string): { limited: boolean; retryAfterSec: number } {
  const entry = failedPairingAttempts.get(rateKey);
  if (!entry) return { limited: false, retryAfterSec: 0 };
  const now = Date.now();
  if (entry.lockedUntil > now) {
    return { limited: true, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordFailedPairingAttempt(rateKey: string) {
  const cur = failedPairingAttempts.get(rateKey) || { count: 0, lockedUntil: 0 };
  cur.count += 1;
  if (cur.count >= MAX_PAIRING_ATTEMPTS) {
    cur.lockedUntil = Date.now() + LOCKOUT_MS;
    cur.count = 0;
  }
  failedPairingAttempts.set(rateKey, cur);
}

// ---- Short-Lived Signed Access Token (HMAC-SHA256) ----
export interface AccessTokenClaims {
  deviceId: string;
  accountId: string;
  role: 'desktop_host' | 'mobile_controller';
  exp: number;
}

export function signDeviceAccessToken(claims: Omit<AccessTokenClaims, 'exp'>): { token: string; expiresAt: number } {
  const exp = Date.now() + ACCESS_TOKEN_TTL_MS;
  const payload: AccessTokenClaims = { ...claims, exp };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(b64).digest('base64url');
  return { token: `${b64}.${sig}`, expiresAt: exp };
}

export function verifyDeviceAccessToken(token: string): AccessTokenClaims | null {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const expected = crypto.createHmac('sha256', getSigningKey()).update(b64).digest('base64url');
  const ab = Buffer.from(sig);
  const bb = Buffer.from(expected);
  if (ab.length !== bb.length || !crypto.timingSafeEqual(ab, bb)) return null;
  try {
    const claims = JSON.parse(Buffer.from(b64, 'base64url').toString('utf-8')) as AccessTokenClaims;
    if (!claims?.deviceId || !claims?.accountId || !claims?.exp || claims.exp < Date.now()) {
      return null;
    }
    const store = loadStore();
    const dev = store.devices.find((d) => d.id === claims.deviceId && !d.revokedAt);
    if (!dev || dev.accountId !== claims.accountId) return null;
    return claims;
  } catch {
    return null;
  }
}

// ---- Pairing Flow (Single-Use, Temp, Rate-Limited, Explicit PC Confirmation) ----
function generateReadableCode(): string {
  const a = String(crypto.randomInt(1000, 10000));
  const b = String(crypto.randomInt(1000, 10000));
  return `${a}-${b}`;
}

export function sanitizeAccountId(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase().slice(0, 120);
  if (!clean) return 'default-account';
  return clean;
}

export function createPairingCode(params: {
  accountId: string;
  pcDeviceId?: string;
  pcName: string;
  pcOsLabel: string;
}): { pairingId: string; code: string; expiresAt: number; pcDeviceId: string } {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const pcDeviceId = params.pcDeviceId || `pc-${crypto.randomBytes(6).toString('hex')}`;

  // Ensure the host PC device record exists for this account
  let pcDev = store.devices.find((d) => d.id === pcDeviceId && d.accountId === accountId && !d.revokedAt);
  if (!pcDev) {
    const refreshRaw = crypto.randomBytes(24).toString('base64url');
    pcDev = {
      id: pcDeviceId,
      accountId,
      name: params.pcName.slice(0, 64) || 'Meu Computador Windows',
      platform: 'windows',
      osLabel: params.pcOsLabel.slice(0, 64) || 'Windows 11',
      role: 'desktop_host',
      status: 'online',
      executionState: 'idle',
      allowRemoteScreen: false, // NEVER enabled silently!
      lastSeenAt: new Date().toISOString(),
      pairedAt: new Date().toISOString(),
      refreshTokenHash: hashSecret(refreshRaw),
      refreshTokenExpiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
    };
    store.devices.unshift(pcDev);
  } else {
    pcDev.status = 'online';
    pcDev.lastSeenAt = new Date().toISOString();
    pcDev.name = params.pcName.slice(0, 64) || pcDev.name;
  }

  // Invalidate prior unused codes for the same PC so only one active code exists
  for (const p of store.pairings) {
    if (p.pcDeviceId === pcDeviceId && !p.used) p.used = true;
  }

  const code = generateReadableCode();
  const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
  const pairing: PendingPairingRequest = {
    id: `pair-${crypto.randomBytes(6).toString('hex')}`,
    accountId,
    pcDeviceId,
    pcName: pcDev.name,
    pcOsLabel: pcDev.osLabel,
    codeHash: hashSecret(code.replace(/-/g, '')),
    createdAt: new Date().toISOString(),
    expiresAt,
    used: false,
    confirmedOnPc: false,
    rejectedOnPc: false,
  };
  store.pairings.unshift(pairing);
  store.pairings = store.pairings.slice(0, 100);
  logSecurity(store, accountId, 'PAIRING_CODE_CREATED', `Código temporário gerado para ${pcDev.name}.`, 'security');
  saveStore(store);

  return { pairingId: pairing.id, code, expiresAt, pcDeviceId };
}

export function redeemPairingCodeFromMobile(params: {
  rateKey: string;
  code: string;
  deviceName: string;
  osLabel: string;
}): {
  ok: boolean;
  statusCode: number;
  error?: string;
  pairingId?: string;
  pcDeviceId?: string;
  pcName?: string;
  pcOsLabel?: string;
  candidateId?: string;
  awaitingPcConfirmation?: boolean;
} {
  const limit = isRateLimitedPairing(params.rateKey);
  if (limit.limited) {
    return {
      ok: false,
      statusCode: 429,
      error: `Muitas tentativas inválidas. Tente novamente em ${limit.retryAfterSec}s.`,
    };
  }

  const normalized = String(params.code || '').replace(/[^0-9]/g, '');
  if (normalized.length !== 8) {
    recordFailedPairingAttempt(params.rateKey);
    return { ok: false, statusCode: 400, error: 'Código de pareamento deve conter 8 dígitos.' };
  }

  const targetHash = hashSecret(normalized);
  const store = loadStore();
  const now = Date.now();
  const req = store.pairings.find(
    (p) => !p.used && !p.rejectedOnPc && p.expiresAt > now && safeEqualHex(p.codeHash, targetHash)
  );

  if (!req) {
    recordFailedPairingAttempt(params.rateKey);
    return { ok: false, statusCode: 404, error: 'Código inválido, já utilizado ou expirado.' };
  }

  if (req.mobileCandidate) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Este código já está aguardando confirmação no computador.',
    };
  }

  const candidateId = `mob-${crypto.randomBytes(6).toString('hex')}`;
  req.mobileCandidate = {
    deviceName: params.deviceName.slice(0, 64) || 'Celular Android',
    osLabel: params.osLabel.slice(0, 64) || 'Android',
    candidateId,
  };
  logSecurity(
    store,
    req.accountId,
    'PAIRING_CODE_REDEEMED',
    `${req.mobileCandidate.deviceName} solicitou conexão com ${req.pcName}. Aguardando confirmação no PC.`,
    'security'
  );
  saveStore(store);

  return {
    ok: true,
    statusCode: 200,
    pairingId: req.id,
    pcDeviceId: req.pcDeviceId,
    pcName: req.pcName,
    pcOsLabel: req.pcOsLabel,
    candidateId,
    awaitingPcConfirmation: true,
  };
}

export function confirmOrRejectPairingOnPc(params: {
  accountId: string;
  pairingId: string;
  decision: 'confirm' | 'reject';
}): { ok: boolean; error?: string; device?: Omit<PairedDeviceRecord, 'refreshTokenHash'> } {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const req = store.pairings.find((p) => p.id === params.pairingId && p.accountId === accountId);
  if (!req) return { ok: false, error: 'Solicitação de pareamento não encontrada.' };
  if (req.used) return { ok: false, error: 'Esta solicitação já foi processada.' };
  if (req.expiresAt < Date.now()) {
    req.used = true;
    saveStore(store);
    return { ok: false, error: 'Código expirado. Gere um novo código.' };
  }
  if (!req.mobileCandidate) {
    return { ok: false, error: 'Nenhum celular inseriu este código ainda.' };
  }

  req.used = true; // Single-use invalidation!
  if (params.decision === 'reject') {
    req.rejectedOnPc = true;
    logSecurity(
      store,
      accountId,
      'PAIRING_REJECTED',
      `Conexão de ${req.mobileCandidate.deviceName} recusada no PC.`,
      'warning'
    );
    saveStore(store);
    return { ok: true };
  }

  req.confirmedOnPc = true;
  const refreshRaw = crypto.randomBytes(24).toString('base64url');
  const mobileDev: PairedDeviceRecord = {
    id: req.mobileCandidate.candidateId,
    accountId,
    name: req.mobileCandidate.deviceName,
    platform: 'android',
    osLabel: req.mobileCandidate.osLabel,
    role: 'mobile_controller',
    pairedPcId: req.pcDeviceId,
    status: 'online',
    executionState: 'idle',
    allowRemoteScreen: false,
    lastSeenAt: new Date().toISOString(),
    pairedAt: new Date().toISOString(),
    refreshTokenHash: hashSecret(refreshRaw),
    refreshTokenExpiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
  };
  store.devices.unshift(mobileDev);
  // Stash pending one-time token handoff in memory only (never written to JSON!)
  const { token, expiresAt } = signDeviceAccessToken({
    deviceId: mobileDev.id,
    accountId,
    role: 'mobile_controller',
  });
  pendingTokenHandoff.set(req.id, {
    accessToken: token,
    accessTokenExpiresAt: expiresAt,
    refreshToken: refreshRaw,
    deviceId: mobileDev.id,
    pcDeviceId: req.pcDeviceId,
    pcName: req.pcName,
    pcOsLabel: req.pcOsLabel,
    expiresAt: Date.now() + 2 * 60 * 1000,
  });
  logSecurity(
    store,
    accountId,
    'PAIRING_CONFIRMED',
    `${mobileDev.name} autorizado e conectado a ${req.pcName}.`,
    'security'
  );
  saveStore(store);

  const { refreshTokenHash: _hidden, ...safe } = mobileDev;
  return { ok: true, device: safe };
}

interface TokenHandoffEntry {
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string;
  deviceId: string;
  pcDeviceId: string;
  pcName: string;
  pcOsLabel: string;
  expiresAt: number;
}
const pendingTokenHandoff = new Map<string, TokenHandoffEntry>();

export function claimConfirmedPairingTokens(pairingId: string, candidateId: string): {
  status: 'pending' | 'rejected' | 'confirmed' | 'expired';
  tokens?: Omit<TokenHandoffEntry, 'expiresAt'>;
} {
  const handoff = pendingTokenHandoff.get(pairingId);
  if (handoff && handoff.deviceId === candidateId) {
    if (handoff.expiresAt < Date.now()) {
      pendingTokenHandoff.delete(pairingId);
      return { status: 'expired' };
    }
    pendingTokenHandoff.delete(pairingId); // Strictly one-time pickup!
    const { expiresAt: _e, ...rest } = handoff;
    return { status: 'confirmed', tokens: rest };
  }
  const store = loadStore();
  const req = store.pairings.find((p) => p.id === pairingId);
  if (!req) return { status: 'expired' };
  if (req.rejectedOnPc) return { status: 'rejected' };
  if (req.expiresAt < Date.now() && !req.confirmedOnPc) return { status: 'expired' };
  return { status: 'pending' };
}

export function rotateRefreshToken(deviceId: string, refreshToken: string): {
  ok: boolean;
  accessToken?: string;
  accessTokenExpiresAt?: number;
  refreshToken?: string;
} {
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && !d.revokedAt);
  if (!dev || dev.refreshTokenExpiresAt < Date.now()) return { ok: false };
  if (!safeEqualHex(dev.refreshTokenHash, hashSecret(refreshToken || ''))) return { ok: false };

  const nextRefresh = crypto.randomBytes(24).toString('base64url');
  dev.refreshTokenHash = hashSecret(nextRefresh);
  dev.refreshTokenExpiresAt = Date.now() + REFRESH_TOKEN_TTL_MS;
  dev.lastSeenAt = new Date().toISOString();
  dev.status = 'online';
  saveStore(store);

  const { token, expiresAt } = signDeviceAccessToken({
    deviceId: dev.id,
    accountId: dev.accountId,
    role: dev.role,
  });
  return { ok: true, accessToken: token, accessTokenExpiresAt: expiresAt, refreshToken: nextRefresh };
}

// ---- Devices, Tasks, Alarms, Terms ----
export function getDevicesOverview(accountIdRaw: string) {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const now = Date.now();
  const devices = store.devices
    .filter((d) => d.accountId === accountId && !d.revokedAt)
    .map(({ refreshTokenHash: _h, ...safe }) => ({
      ...safe,
      status: now - new Date(safe.lastSeenAt).getTime() < 90_000 ? safe.status : 'offline',
    }));
  const pendingPairings = store.pairings
    .filter((p) => p.accountId === accountId && !p.used && p.expiresAt > now)
    .map(({ codeHash: _ch, ...safe }) => safe);
  const tasks = store.tasks.filter((t) => t.accountId === accountId).slice(0, 40);
  const alarms = store.alarms.filter((a) => a.accountId === accountId);
  const audit = store.audit.filter((a) => a.accountId === accountId).slice(0, 30);
  return { devices, pendingPairings, tasks, alarms, audit };
}

export function revokeDevice(accountIdRaw: string, deviceId: string): boolean {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return false;
  dev.revokedAt = new Date().toISOString();
  dev.status = 'offline';
  dev.refreshTokenHash = '';
  logSecurity(store, accountId, 'DEVICE_REVOKED', `Dispositivo revogado: ${dev.name} (${dev.osLabel}).`, 'security');
  saveStore(store);
  return true;
}

export function updateDeviceRemoteScreen(accountIdRaw: string, deviceId: string, allow: boolean): boolean {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return false;
  dev.allowRemoteScreen = Boolean(allow);
  dev.lastSeenAt = new Date().toISOString();
  dev.status = 'online';
  logSecurity(
    store,
    accountId,
    allow ? 'REMOTE_SCREEN_ENABLED' : 'REMOTE_SCREEN_DISABLED',
    `Captura de tela remota ${allow ? 'autorizada' : 'bloqueada'} em ${dev.name}.`,
    'security'
  );
  saveStore(store);
  return true;
}

export function enqueueRemoteTask(params: {
  accountId: string;
  sourceDeviceId: string;
  targetPcId: string;
  kind: RemoteTaskRecord['kind'];
  title: string;
  prompt: string;
}): { ok: boolean; error?: string; task?: RemoteTaskRecord } {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const pc = store.devices.find(
    (d) => d.id === params.targetPcId && d.accountId === accountId && d.role === 'desktop_host' && !d.revokedAt
  );
  if (!pc) return { ok: false, error: 'Computador de destino não encontrado ou revogado.' };
  if (params.kind === 'capture_screen' && !pc.allowRemoteScreen) {
    return {
      ok: false,
      error: 'A captura de tela remota não está autorizada neste PC. Ative em Configurações → Dispositivos conectados.',
    };
  }
  const nowIso = new Date().toISOString();
  const task: RemoteTaskRecord = {
    id: `rtask-${crypto.randomBytes(6).toString('hex')}`,
    accountId,
    sourceDeviceId: params.sourceDeviceId,
    targetPcId: pc.id,
    kind: params.kind,
    title: params.title.slice(0, 120) || 'Tarefa remota',
    prompt: params.prompt.slice(0, 2000),
    status: 'queued',
    progressPct: null,
    artifacts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  store.tasks.unshift(task);
  store.tasks = store.tasks.slice(0, 150);
  saveStore(store);
  return { ok: true, task };
}

export function updateRemoteTaskStatus(params: {
  accountId: string;
  taskId: string;
  status: RemoteTaskRecord['status'];
  progressPct?: number | null;
  resultSummary?: string;
  errorMessage?: string;
  artifacts?: RemoteTaskRecord['artifacts'];
  screenshotDataUrl?: string;
}): RemoteTaskRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const task = store.tasks.find((t) => t.id === params.taskId && t.accountId === accountId);
  if (!task) return null;
  task.status = params.status;
  if (params.progressPct !== undefined) task.progressPct = params.progressPct;
  if (params.resultSummary !== undefined) task.resultSummary = params.resultSummary.slice(0, 4000);
  if (params.errorMessage !== undefined) task.errorMessage = params.errorMessage.slice(0, 1000);
  if (Array.isArray(params.artifacts)) task.artifacts = params.artifacts.slice(0, 20);
  if (params.screenshotDataUrl !== undefined) task.screenshotDataUrl = params.screenshotDataUrl;
  task.updatedAt = new Date().toISOString();
  saveStore(store);
  return task;
}

export function createPcAlarm(params: Omit<PcAlarmRecord, 'id' | 'createdAt'>): PcAlarmRecord {
  const store = loadStore();
  const alarm: PcAlarmRecord = {
    ...params,
    accountId: sanitizeAccountId(params.accountId),
    id: `alarm-${crypto.randomBytes(5).toString('hex')}`,
    label: params.label.slice(0, 80) || 'Alarme TROPA',
    createdAt: new Date().toISOString(),
  };
  store.alarms.unshift(alarm);
  saveStore(store);
  return alarm;
}

export function togglePcAlarm(accountIdRaw: string, alarmId: string, enabled: boolean): PcAlarmRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const alarm = store.alarms.find((a) => a.id === alarmId && a.accountId === accountId);
  if (!alarm) return null;
  alarm.enabled = Boolean(enabled);
  saveStore(store);
  return alarm;
}

export function deletePcAlarm(accountIdRaw: string, alarmId: string): boolean {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const before = store.alarms.length;
  store.alarms = store.alarms.filter((a) => !(a.id === alarmId && a.accountId === accountId));
  if (store.alarms.length === before) return false;
  saveStore(store);
  return true;
}

export function recordTermsAcceptance(params: Omit<TermsAcceptanceRecord, 'acceptedAt' | 'termsVersion'>): TermsAcceptanceRecord {
  const store = loadStore();
  const rec: TermsAcceptanceRecord = {
    accountId: sanitizeAccountId(params.accountId),
    email: params.email.slice(0, 120),
    termsVersion: CURRENT_TERMS_VERSION,
    appVersion: params.appVersion.slice(0, 32),
    platform: params.platform,
    acceptedAt: new Date().toISOString(),
  };
  store.termsAcceptances.unshift(rec);
  store.termsAcceptances = store.termsAcceptances.slice(0, 200);
  logSecurity(store, rec.accountId, 'TERMS_ACCEPTED', `Termos ${rec.termsVersion} aceitos (${rec.platform} v${rec.appVersion}).`, 'info');
  saveStore(store);
  return rec;
}

export function getLatestTermsAcceptance(accountIdRaw: string): TermsAcceptanceRecord | null {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  return store.termsAcceptances.find((t) => t.accountId === accountId && t.termsVersion === CURRENT_TERMS_VERSION) || null;
}

export function heartbeatDevice(accountIdRaw: string, deviceId: string, executionState: PairedDeviceRecord['executionState'] = 'idle'): void {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return;
  dev.lastSeenAt = new Date().toISOString();
  dev.status = 'online';
  dev.executionState = executionState;
  saveStore(store);
}
