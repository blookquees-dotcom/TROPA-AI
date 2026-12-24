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
const DEVICE_ONLINE_WINDOW_MS = 90_000;
const MAX_SHARED_MESSAGES_PER_ACCOUNT = 120;
const MAX_AUDIO_DATA_URL_LEN = 2_800_000; // ~2MB base64 audio cap

export const CURRENT_TERMS_VERSION = '2026-12-23-v1';

export type DevicePlatform = 'windows' | 'android' | 'web';
export type PcAgentState = 'idle' | 'listening' | 'thinking' | 'executing' | 'speaking';

export interface DeviceLocationFix {
  lat: number;
  lng: number;
  accuracyM?: number;
  updatedAt: string;
}

export interface ActiveModelMeta {
  provider: string;
  model: string;
  displayName?: string;
  supportsVision: boolean;
  visionEvidence?: string;
  capabilities?: string[];
  updatedAt?: string;
}

export interface DeviceTelemetryPatch {
  name?: string;
  osLabel?: string;
  manufacturer?: string;
  model?: string;
  connectionType?: string;
  batteryPct?: number | null;
  isCharging?: boolean | null;
  executionState?: 'idle' | 'running' | 'awaiting_confirmation';
  pcState?: PcAgentState;
  role?: 'desktop_host' | 'mobile_controller';
  platform?: DevicePlatform;
  activeModel?: ActiveModelMeta | null;
}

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
  pcState?: PcAgentState;
  allowRemoteScreen: boolean;
  activeModel?: ActiveModelMeta | null;
  // Real optional telemetry (never fabricated)
  manufacturer?: string;
  model?: string;
  connectionType?: string;
  batteryPct?: number | null;
  isCharging?: boolean | null;
  // Authorized Find My Phone (opt-in on Android only)
  locationSharingEnabled?: boolean;
  lastLocation?: DeviceLocationFix | null;
  locationRequestedAt?: string | null;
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
  pcManufacturer?: string;
  pcModel?: string;
  codeHash: string;
  createdAt: string;
  expiresAt: number;
  used: boolean;
  mobileCandidate?: {
    deviceName: string;
    osLabel: string;
    manufacturer?: string;
    model?: string;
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
  kind: 'chat' | 'voice_command' | 'pc_action' | 'capture_screen' | 'create_alarm' | 'cancel_task' | 'location_update';
  title: string;
  prompt: string;
  voiceMode?: boolean;
  status: 'queued' | 'running' | 'awaiting_confirmation' | 'completed' | 'failed' | 'canceled';
  pcState?: PcAgentState;
  progressPct: number | null; // Strictly null unless Desktop reports real progress!
  resultSummary?: string;
  replyText?: string;
  audioReplyDataUrl?: string;
  audioMimeType?: string;
  executedActions?: string[];
  requiresConfirmation?: boolean;
  confirmationPrompt?: string;
  confirmed?: boolean;
  errorMessage?: string;
  artifacts: Array<{ name: string; type: string; sizeBytes: number; createdAt: string; downloadRef?: string }>;
  screenshotDataUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharedMessageRecord {
  id: string;
  accountId: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  source: 'pc' | 'android' | 'web';
  taskId?: string;
  voiceMode?: boolean;
  audioReplyDataUrl?: string;
  audioMimeType?: string;
  createdAt: string;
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
  messages: SharedMessageRecord[];
  alarms: PcAlarmRecord[];
  termsAcceptances: TermsAcceptanceRecord[];
  audit: SecurityAuditEvent[];
}

const emptyStore = (): RelayStore => ({
  devices: [],
  pairings: [],
  tasks: [],
  messages: [],
  alarms: [],
  termsAcceptances: [],
  audit: [],
});

// ---- Real-Time Event Broadcaster (SSE over HTTPS/HTTP) ----
export interface RelayEventPayload {
  type:
    | 'pairing_updated'
    | 'device_updated'
    | 'device_revoked'
    | 'task_queued'
    | 'task_updated'
    | 'task_stream'
    | 'message_created'
    | 'messages_cleared'
    | 'location_requested'
    | 'location_updated'
    | 'alarm_updated';
  accountId: string;
  at: string;
  data?: Record<string, unknown>;
}

type RelayEventListener = (evt: RelayEventPayload) => void;
const eventSubscribers = new Map<string, Set<RelayEventListener>>();

export function subscribeRelayEvents(accountIdRaw: string, listener: RelayEventListener): () => void {
  const accountId = sanitizeAccountId(accountIdRaw);
  let set = eventSubscribers.get(accountId);
  if (!set) {
    set = new Set();
    eventSubscribers.set(accountId, set);
  }
  set.add(listener);
  return () => {
    const cur = eventSubscribers.get(accountId);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) eventSubscribers.delete(accountId);
  };
}

export function emitRelayEvent(
  accountIdRaw: string,
  type: RelayEventPayload['type'],
  data?: Record<string, unknown>
): void {
  const accountId = sanitizeAccountId(accountIdRaw);
  const set = eventSubscribers.get(accountId);
  if (!set || set.size === 0) return;
  const evt: RelayEventPayload = {
    type,
    accountId,
    at: new Date().toISOString(),
    data,
  };
  for (const listener of set) {
    try {
      listener(evt);
    } catch {
      // Never break relay state writes on subscriber errors.
    }
  }
}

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
      messages: Array.isArray(parsed?.messages) ? parsed.messages : [],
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

function cleanOptionalText(raw: unknown, maxLen = 64): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, maxLen);
  if (!trimmed) return undefined;
  return trimmed;
}

function cleanBatteryPct(raw: unknown): number | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  if (raw < 0 || raw > 100) return undefined;
  return Math.round(raw);
}

function cleanAudioDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('data:audio/') || !trimmed.includes(';base64,')) return undefined;
  if (trimmed.length > MAX_AUDIO_DATA_URL_LEN) return undefined;
  return trimmed;
}

function logSecurity(
  store: RelayStore,
  accountId: string,
  event: string,
  detail: string,
  severity: SecurityAuditEvent['severity'] = 'info'
) {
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

export function checkAndRecordNonce(
  deviceId: string,
  nonce: string,
  timestampMs: number
): { ok: boolean; error?: string } {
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

// ---- Pairing Flow (6-Digit Single-Use, Temp, Rate-Limited, Explicit PC Confirmation) ----
function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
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
  pcManufacturer?: string;
  pcModel?: string;
}): { pairingId: string; code: string; expiresAt: number; pcDeviceId: string } {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const pcDeviceId = params.pcDeviceId || `pc-${crypto.randomBytes(6).toString('hex')}`;
  const manufacturer = cleanOptionalText(params.pcManufacturer, 64);
  const model = cleanOptionalText(params.pcModel, 64);

  // Ensure the host PC device record exists for this account
  let pcDev = store.devices.find((d) => d.id === pcDeviceId && d.accountId === accountId && !d.revokedAt);
  if (!pcDev) {
    const refreshRaw = crypto.randomBytes(24).toString('base64url');
    pcDev = {
      id: pcDeviceId,
      accountId,
      name: params.pcName.slice(0, 64) || 'Meu Computador Windows',
      platform: 'windows',
      osLabel: params.pcOsLabel.slice(0, 64) || 'Windows',
      role: 'desktop_host',
      status: 'online',
      executionState: 'idle',
      pcState: 'idle',
      allowRemoteScreen: false, // NEVER enabled silently!
      manufacturer,
      model,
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
    pcDev.osLabel = params.pcOsLabel.slice(0, 64) || pcDev.osLabel;
    if (manufacturer !== undefined) pcDev.manufacturer = manufacturer;
    if (model !== undefined) pcDev.model = model;
  }

  // Invalidate prior unused codes for the same PC so only one active code exists
  for (const p of store.pairings) {
    if (p.pcDeviceId === pcDeviceId && !p.used) p.used = true;
  }

  const code = generateSixDigitCode();
  const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
  const pairing: PendingPairingRequest = {
    id: `pair-${crypto.randomBytes(6).toString('hex')}`,
    accountId,
    pcDeviceId,
    pcName: pcDev.name,
    pcOsLabel: pcDev.osLabel,
    pcManufacturer: pcDev.manufacturer,
    pcModel: pcDev.model,
    codeHash: hashSecret(code),
    createdAt: new Date().toISOString(),
    expiresAt,
    used: false,
    confirmedOnPc: false,
    rejectedOnPc: false,
  };
  store.pairings.unshift(pairing);
  store.pairings = store.pairings.slice(0, 100);
  logSecurity(
    store,
    accountId,
    'PAIRING_CODE_CREATED',
    `Código de 6 dígitos gerado para ${pcDev.name}.`,
    'security'
  );
  saveStore(store);
  emitRelayEvent(accountId, 'pairing_updated', { pairingId: pairing.id, pcDeviceId });

  return { pairingId: pairing.id, code, expiresAt, pcDeviceId };
}

export function redeemPairingCodeFromMobile(params: {
  rateKey: string;
  code: string;
  deviceName: string;
  osLabel: string;
  manufacturer?: string;
  model?: string;
}): {
  ok: boolean;
  statusCode: number;
  error?: string;
  pairingId?: string;
  pcDeviceId?: string;
  pcName?: string;
  pcOsLabel?: string;
  pcManufacturer?: string;
  pcModel?: string;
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
  if (normalized.length !== 6) {
    recordFailedPairingAttempt(params.rateKey);
    return { ok: false, statusCode: 400, error: 'O código de pareamento deve conter exatamente 6 dígitos.' };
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
    manufacturer: cleanOptionalText(params.manufacturer, 64),
    model: cleanOptionalText(params.model, 64),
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
  emitRelayEvent(req.accountId, 'pairing_updated', {
    pairingId: req.id,
    pcDeviceId: req.pcDeviceId,
    awaitingConfirmation: true,
  });

  return {
    ok: true,
    statusCode: 200,
    pairingId: req.id,
    pcDeviceId: req.pcDeviceId,
    pcName: req.pcName,
    pcOsLabel: req.pcOsLabel,
    pcManufacturer: req.pcManufacturer,
    pcModel: req.pcModel,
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
    emitRelayEvent(accountId, 'pairing_updated', { pairingId: req.id, status: 'rejected' });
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
    manufacturer: req.mobileCandidate.manufacturer,
    model: req.mobileCandidate.model,
    locationSharingEnabled: false,
    lastLocation: null,
    locationRequestedAt: null,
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
    accountId,
    pcDeviceId: req.pcDeviceId,
    pcName: req.pcName,
    pcOsLabel: req.pcOsLabel,
    pcManufacturer: req.pcManufacturer,
    pcModel: req.pcModel,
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
  emitRelayEvent(accountId, 'pairing_updated', {
    pairingId: req.id,
    status: 'confirmed',
    deviceId: mobileDev.id,
    pcDeviceId: req.pcDeviceId,
  });
  emitRelayEvent(accountId, 'device_updated', { deviceId: mobileDev.id });

  const { refreshTokenHash: _hidden, ...safe } = mobileDev;
  return { ok: true, device: safe };
}

interface TokenHandoffEntry {
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string;
  deviceId: string;
  accountId: string;
  pcDeviceId: string;
  pcName: string;
  pcOsLabel: string;
  pcManufacturer?: string;
  pcModel?: string;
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

// ---- Devices, Telemetry, Location, Tasks, Shared Messages, Alarms, Terms ----
export function getDevicesOverview(accountIdRaw: string) {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const now = Date.now();
  const devices = store.devices
    .filter((d) => d.accountId === accountId && !d.revokedAt)
    .map(({ refreshTokenHash: _h, ...safe }) => ({
      ...safe,
      status: now - new Date(safe.lastSeenAt).getTime() < DEVICE_ONLINE_WINDOW_MS ? safe.status : 'offline',
    }));
  const pendingPairings = store.pairings
    .filter((p) => p.accountId === accountId && !p.used && p.expiresAt > now)
    .map(({ codeHash: _ch, ...safe }) => safe);
  const tasks = store.tasks.filter((t) => t.accountId === accountId).slice(0, 40);
  const messages = store.messages
    .filter((m) => m.accountId === accountId)
    .slice(-MAX_SHARED_MESSAGES_PER_ACCOUNT);
  const alarms = store.alarms.filter((a) => a.accountId === accountId);
  const audit = store.audit.filter((a) => a.accountId === accountId).slice(0, 30);
  return { devices, pendingPairings, tasks, messages, alarms, audit };
}

export function revokeDevice(accountIdRaw: string, deviceId: string): boolean {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return false;
  dev.revokedAt = new Date().toISOString();
  dev.status = 'offline';
  dev.refreshTokenHash = '';
  dev.lastLocation = null;
  dev.locationSharingEnabled = false;
  dev.locationRequestedAt = null;
  logSecurity(store, accountId, 'DEVICE_REVOKED', `Dispositivo revogado: ${dev.name} (${dev.osLabel}).`, 'security');
  saveStore(store);
  emitRelayEvent(accountId, 'device_revoked', { deviceId: dev.id });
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
  emitRelayEvent(accountId, 'device_updated', { deviceId: dev.id, allowRemoteScreen: dev.allowRemoteScreen });
  return true;
}

export function setDeviceLocationSharing(
  accountIdRaw: string,
  deviceId: string,
  enabled: boolean
): { ok: boolean; device?: Omit<PairedDeviceRecord, 'refreshTokenHash'> } {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return { ok: false };
  dev.locationSharingEnabled = Boolean(enabled);
  if (!enabled) {
    dev.lastLocation = null;
    dev.locationRequestedAt = null;
  }
  dev.lastSeenAt = new Date().toISOString();
  dev.status = 'online';
  logSecurity(
    store,
    accountId,
    enabled ? 'LOCATION_SHARING_ENABLED' : 'LOCATION_SHARING_DISABLED',
    `Compartilhamento de localização ${enabled ? 'ativado' : 'desativado'} em ${dev.name}.`,
    'security'
  );
  saveStore(store);
  emitRelayEvent(accountId, 'location_updated', {
    deviceId: dev.id,
    locationSharingEnabled: dev.locationSharingEnabled,
    lastLocation: dev.lastLocation,
  });
  const { refreshTokenHash: _h, ...safe } = dev;
  return { ok: true, device: safe };
}

export function updateDeviceLocation(
  accountIdRaw: string,
  deviceId: string,
  coords: { lat: number; lng: number; accuracyM?: number }
): { ok: boolean; statusCode: number; error?: string; location?: DeviceLocationFix } {
  if (
    typeof coords.lat !== 'number' ||
    typeof coords.lng !== 'number' ||
    !Number.isFinite(coords.lat) ||
    !Number.isFinite(coords.lng) ||
    coords.lat < -90 ||
    coords.lat > 90 ||
    coords.lng < -180 ||
    coords.lng > 180
  ) {
    return { ok: false, statusCode: 400, error: 'Coordenadas de localização inválidas.' };
  }
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return { ok: false, statusCode: 404, error: 'Dispositivo não encontrado ou revogado.' };
  if (!dev.locationSharingEnabled) {
    return {
      ok: false,
      statusCode: 403,
      error: 'O compartilhamento de localização está desativado neste celular.',
    };
  }
  const fix: DeviceLocationFix = {
    lat: Number(coords.lat.toFixed(6)),
    lng: Number(coords.lng.toFixed(6)),
    accuracyM:
      typeof coords.accuracyM === 'number' && Number.isFinite(coords.accuracyM) && coords.accuracyM >= 0
        ? Math.round(coords.accuracyM)
        : undefined,
    updatedAt: new Date().toISOString(),
  };
  dev.lastLocation = fix;
  dev.locationRequestedAt = null;
  dev.lastSeenAt = fix.updatedAt;
  dev.status = 'online';
  saveStore(store);
  emitRelayEvent(accountId, 'location_updated', {
    deviceId: dev.id,
    locationSharingEnabled: true,
    lastLocation: fix,
  });
  return { ok: true, statusCode: 200, location: fix };
}

export function requestDeviceLocation(
  accountIdRaw: string,
  deviceId: string
): { ok: boolean; statusCode: number; error?: string; requestedAt?: string } {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);
  if (!dev) return { ok: false, statusCode: 404, error: 'Celular não encontrado.' };
  if (!dev.locationSharingEnabled) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Localização desativada no celular. Ative "Compartilhar localização" na aba CONECTAR do app Android.',
    };
  }
  const requestedAt = new Date().toISOString();
  dev.locationRequestedAt = requestedAt;
  saveStore(store);
  emitRelayEvent(accountId, 'location_requested', { deviceId: dev.id, requestedAt });
  return { ok: true, statusCode: 200, requestedAt };
}

export function addSharedMessage(params: {
  id?: string;
  accountId: string;
  role: SharedMessageRecord['role'];
  text: string;
  source: SharedMessageRecord['source'];
  taskId?: string;
  voiceMode?: boolean;
  audioReplyDataUrl?: string;
  audioMimeType?: string;
}): SharedMessageRecord {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const id = cleanOptionalText(params.id, 80) || `msg-${crypto.randomBytes(6).toString('hex')}`;

  // Idempotent: return existing message if ID already stored
  const existing = store.messages.find((m) => m.id === id && m.accountId === accountId);
  if (existing) return existing;

  const msg: SharedMessageRecord = {
    id,
    accountId,
    role: params.role === 'assistant' || params.role === 'system' ? params.role : 'user',
    text: String(params.text || '').slice(0, 6000),
    source: params.source === 'android' || params.source === 'web' ? params.source : 'pc',
    taskId: cleanOptionalText(params.taskId, 80),
    voiceMode: params.voiceMode === true ? true : undefined,
    audioReplyDataUrl: cleanAudioDataUrl(params.audioReplyDataUrl),
    audioMimeType: cleanOptionalText(params.audioMimeType, 64),
    createdAt: new Date().toISOString(),
  };
  store.messages.push(msg);

  // Keep per-account history capped cleanly
  const perAccount = store.messages.filter((m) => m.accountId === accountId);
  if (perAccount.length > MAX_SHARED_MESSAGES_PER_ACCOUNT) {
    const dropIds = new Set(
      perAccount.slice(0, perAccount.length - MAX_SHARED_MESSAGES_PER_ACCOUNT).map((m) => m.id)
    );
    store.messages = store.messages.filter((m) => m.accountId !== accountId || !dropIds.has(m.id));
  }

  saveStore(store);
  emitRelayEvent(accountId, 'message_created', { messageId: msg.id, role: msg.role, source: msg.source });
  return msg;
}

export function getSharedMessages(accountIdRaw: string, limit = 80): SharedMessageRecord[] {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 80), MAX_SHARED_MESSAGES_PER_ACCOUNT);
  return store.messages.filter((m) => m.accountId === accountId).slice(-safeLimit);
}

export function clearSharedMessages(accountIdRaw: string): number {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  const before = store.messages.length;
  store.messages = store.messages.filter((m) => m.accountId !== accountId);
  const removed = before - store.messages.length;
  saveStore(store);
  emitRelayEvent(accountId, 'messages_cleared', { removed });
  return removed;
}

export function emitTaskStreamChunk(params: {
  accountId: string;
  taskId: string;
  delta?: string;
  fullText?: string;
  ttftMs?: number;
  done?: boolean;
}): void {
  const accountId = sanitizeAccountId(params.accountId);
  emitRelayEvent(accountId, 'task_stream', {
    taskId: params.taskId,
    ...(typeof params.delta === 'string' ? { delta: params.delta } : {}),
    ...(typeof params.fullText === 'string' ? { fullText: params.fullText.slice(0, 8000) } : {}),
    ...(typeof params.ttftMs === 'number' ? { ttftMs: Math.round(params.ttftMs) } : {}),
    done: Boolean(params.done),
  });
}

export function enqueueRemoteTask(params: {
  accountId: string;
  sourceDeviceId: string;
  targetPcId: string;
  kind: RemoteTaskRecord['kind'];
  title: string;
  prompt: string;
  voiceMode?: boolean;
}): { ok: boolean; error?: string; task?: RemoteTaskRecord; pcOnline?: boolean } {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const pc = store.devices.find(
    (d) => d.id === params.targetPcId && d.accountId === accountId && d.role === 'desktop_host' && !d.revokedAt
  );
  if (!pc) return { ok: false, error: 'Computador de destino não encontrado ou revogado.' };
  const pcOnline = Date.now() - new Date(pc.lastSeenAt).getTime() < DEVICE_ONLINE_WINDOW_MS;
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
    voiceMode: params.voiceMode === true || params.kind === 'voice_command',
    status: 'queued',
    pcState: pcOnline ? 'thinking' : 'idle',
    progressPct: null,
    artifacts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  store.tasks.unshift(task);
  store.tasks = store.tasks.slice(0, 150);
  saveStore(store);
  emitRelayEvent(accountId, 'task_queued', { taskId: task.id, targetPcId: pc.id, kind: task.kind });
  return { ok: true, task, pcOnline };
}

export function updateRemoteTaskStatus(params: {
  accountId: string;
  taskId: string;
  status: RemoteTaskRecord['status'];
  pcState?: PcAgentState;
  progressPct?: number | null;
  resultSummary?: string;
  replyText?: string;
  audioReplyDataUrl?: string;
  audioMimeType?: string;
  executedActions?: string[];
  requiresConfirmation?: boolean;
  confirmationPrompt?: string;
  confirmed?: boolean;
  errorMessage?: string;
  artifacts?: RemoteTaskRecord['artifacts'];
  screenshotDataUrl?: string;
}): RemoteTaskRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const task = store.tasks.find((t) => t.id === params.taskId && t.accountId === accountId);
  if (!task) return null;
  task.status = params.status;
  if (params.pcState) task.pcState = params.pcState;
  if (params.progressPct !== undefined) task.progressPct = params.progressPct;
  if (params.resultSummary !== undefined) task.resultSummary = params.resultSummary.slice(0, 4000);
  if (params.replyText !== undefined) task.replyText = params.replyText.slice(0, 6000);
  if (params.audioReplyDataUrl !== undefined) {
    task.audioReplyDataUrl = cleanAudioDataUrl(params.audioReplyDataUrl);
  }
  if (params.audioMimeType !== undefined) task.audioMimeType = cleanOptionalText(params.audioMimeType, 64);
  if (Array.isArray(params.executedActions)) {
    task.executedActions = params.executedActions.map((s) => String(s).slice(0, 200)).slice(0, 20);
  }
  if (params.requiresConfirmation !== undefined) task.requiresConfirmation = Boolean(params.requiresConfirmation);
  if (params.confirmationPrompt !== undefined) task.confirmationPrompt = params.confirmationPrompt.slice(0, 600);
  if (params.confirmed !== undefined) task.confirmed = Boolean(params.confirmed);
  if (params.errorMessage !== undefined) task.errorMessage = params.errorMessage.slice(0, 1000);
  if (Array.isArray(params.artifacts)) task.artifacts = params.artifacts.slice(0, 20);
  if (params.screenshotDataUrl !== undefined) task.screenshotDataUrl = params.screenshotDataUrl;
  task.updatedAt = new Date().toISOString();
  saveStore(store);
  emitRelayEvent(accountId, 'task_updated', {
    taskId: task.id,
    status: task.status,
    pcState: task.pcState,
    requiresConfirmation: task.requiresConfirmation,
  });
  return task;
}

export function confirmOrCancelRemoteTask(params: {
  accountId: string;
  taskId: string;
  approved: boolean;
}): RemoteTaskRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(params.accountId);
  const task = store.tasks.find((t) => t.id === params.taskId && t.accountId === accountId);
  if (!task || task.status !== 'awaiting_confirmation') return null;
  if (params.approved) {
    task.confirmed = true;
    task.status = 'queued';
    task.pcState = 'executing';
  } else {
    task.confirmed = false;
    task.status = 'canceled';
    task.pcState = 'idle';
    task.resultSummary = 'Ação sensível cancelada pelo usuário.';
  }
  task.updatedAt = new Date().toISOString();
  logSecurity(
    store,
    accountId,
    params.approved ? 'REMOTE_TASK_CONFIRMED' : 'REMOTE_TASK_CANCELED',
    `Tarefa remota "${task.title}" ${params.approved ? 'aprovada' : 'cancelada'} pelo usuário.`,
    'security'
  );
  saveStore(store);
  emitRelayEvent(accountId, params.approved ? 'task_queued' : 'task_updated', {
    taskId: task.id,
    status: task.status,
    confirmed: task.confirmed,
  });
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
  emitRelayEvent(alarm.accountId, 'alarm_updated', { alarmId: alarm.id });
  return alarm;
}

export function togglePcAlarm(accountIdRaw: string, alarmId: string, enabled: boolean): PcAlarmRecord | null {
  return updatePcAlarm(accountIdRaw, alarmId, { enabled });
}

export function updatePcAlarm(
  accountIdRaw: string,
  alarmId: string,
  patch: Partial<Pick<PcAlarmRecord, 'label' | 'dateIso' | 'timeHm' | 'repeat' | 'soundMode' | 'customMp3Name' | 'enabled'>>
): PcAlarmRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const alarm = store.alarms.find((a) => a.id === alarmId && a.accountId === accountId);
  if (!alarm) return null;
  if (typeof patch.label === 'string') {
    const trimmed = patch.label.trim().slice(0, 80);
    if (trimmed) alarm.label = trimmed;
  }
  if (typeof patch.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.dateIso.trim())) {
    alarm.dateIso = patch.dateIso.trim();
  }
  if (typeof patch.timeHm === 'string' && /^\d{2}:\d{2}$/.test(patch.timeHm.trim())) {
    alarm.timeHm = patch.timeHm.trim();
  }
  if (
    patch.repeat === 'once' ||
    patch.repeat === 'daily' ||
    patch.repeat === 'weekdays' ||
    patch.repeat === 'weekends'
  ) {
    alarm.repeat = patch.repeat;
  }
  if (patch.soundMode === 'custom_mp3' || patch.soundMode === 'default_chime') {
    alarm.soundMode = patch.soundMode;
  }
  if (typeof patch.customMp3Name === 'string') {
    alarm.customMp3Name = patch.customMp3Name.slice(0, 120) || undefined;
  }
  if (typeof patch.enabled === 'boolean') {
    alarm.enabled = patch.enabled;
  }
  saveStore(store);
  emitRelayEvent(accountId, 'alarm_updated', { alarmId: alarm.id, enabled: alarm.enabled });
  return alarm;
}

export function deletePcAlarm(accountIdRaw: string, alarmId: string): boolean {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const before = store.alarms.length;
  store.alarms = store.alarms.filter((a) => !(a.id === alarmId && a.accountId === accountId));
  if (store.alarms.length === before) return false;
  saveStore(store);
  emitRelayEvent(accountId, 'alarm_updated', { alarmId, deleted: true });
  return true;
}

export function recordTermsAcceptance(
  params: Omit<TermsAcceptanceRecord, 'acceptedAt' | 'termsVersion'>
): TermsAcceptanceRecord {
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
  logSecurity(
    store,
    rec.accountId,
    'TERMS_ACCEPTED',
    `Termos ${rec.termsVersion} aceitos (${rec.platform} v${rec.appVersion}).`,
    'info'
  );
  saveStore(store);
  return rec;
}

export function getLatestTermsAcceptance(accountIdRaw: string): TermsAcceptanceRecord | null {
  const accountId = sanitizeAccountId(accountIdRaw);
  const store = loadStore();
  return (
    store.termsAcceptances.find(
      (t) => t.accountId === accountId && t.termsVersion === CURRENT_TERMS_VERSION
    ) || null
  );
}

export function heartbeatDevice(
  accountIdRaw: string,
  deviceId: string,
  patch: DeviceTelemetryPatch | PairedDeviceRecord['executionState'] = 'idle'
): PairedDeviceRecord | null {
  const store = loadStore();
  const accountId = sanitizeAccountId(accountIdRaw);
  const normalized: DeviceTelemetryPatch =
    typeof patch === 'string' ? { executionState: patch } : patch || {};

  let dev = store.devices.find((d) => d.id === deviceId && d.accountId === accountId && !d.revokedAt);

  // Allow desktop hosts to register/refresh cleanly so PC shows online with real info
  if (!dev && normalized.role === 'desktop_host') {
    const refreshRaw = crypto.randomBytes(24).toString('base64url');
    dev = {
      id: deviceId.slice(0, 64),
      accountId,
      name: cleanOptionalText(normalized.name, 64) || 'Meu Computador Windows',
      platform: normalized.platform === 'web' ? 'web' : 'windows',
      osLabel: cleanOptionalText(normalized.osLabel, 64) || 'Windows',
      role: 'desktop_host',
      status: 'online',
      executionState: normalized.executionState || 'idle',
      pcState: normalized.pcState || 'idle',
      allowRemoteScreen: false,
      manufacturer: cleanOptionalText(normalized.manufacturer, 64),
      model: cleanOptionalText(normalized.model, 64),
      lastSeenAt: new Date().toISOString(),
      pairedAt: new Date().toISOString(),
      refreshTokenHash: hashSecret(refreshRaw),
      refreshTokenExpiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
    };
    store.devices.unshift(dev);
  }
  if (!dev) return null;

  const prevState = `${dev.status}|${dev.pcState}|${dev.connectionType}|${dev.batteryPct}|${dev.isCharging}|${dev.manufacturer}|${dev.model}|${dev.activeModel?.provider}:${dev.activeModel?.model}:${dev.activeModel?.supportsVision}`;
  dev.lastSeenAt = new Date().toISOString();
  dev.status = 'online';
  if (normalized.executionState) dev.executionState = normalized.executionState;
  if (normalized.pcState) dev.pcState = normalized.pcState;
  const cleanName = cleanOptionalText(normalized.name, 64);
  if (cleanName) dev.name = cleanName;
  const cleanOs = cleanOptionalText(normalized.osLabel, 64);
  if (cleanOs) dev.osLabel = cleanOs;
  const cleanManu = cleanOptionalText(normalized.manufacturer, 64);
  if (cleanManu !== undefined) dev.manufacturer = cleanManu;
  const cleanModel = cleanOptionalText(normalized.model, 64);
  if (cleanModel !== undefined) dev.model = cleanModel;
  const cleanConn = cleanOptionalText(normalized.connectionType, 32);
  if (cleanConn !== undefined) dev.connectionType = cleanConn;
  const cleanBatt = cleanBatteryPct(normalized.batteryPct);
  if (cleanBatt !== undefined) dev.batteryPct = cleanBatt;
  if (typeof normalized.isCharging === 'boolean' || normalized.isCharging === null) {
    dev.isCharging = normalized.isCharging;
  }
  if (normalized.activeModel !== undefined) {
    if (normalized.activeModel === null) {
      dev.activeModel = null;
    } else if (
      typeof normalized.activeModel.provider === 'string' &&
      typeof normalized.activeModel.model === 'string'
    ) {
      dev.activeModel = {
        provider: normalized.activeModel.provider.slice(0, 48),
        model: normalized.activeModel.model.slice(0, 128),
        displayName: cleanOptionalText(normalized.activeModel.displayName, 96),
        supportsVision: Boolean(normalized.activeModel.supportsVision),
        visionEvidence: cleanOptionalText(normalized.activeModel.visionEvidence, 200),
        capabilities: Array.isArray(normalized.activeModel.capabilities)
          ? normalized.activeModel.capabilities.filter((c): c is string => typeof c === 'string').slice(0, 12)
          : undefined,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  saveStore(store);

  const nextState = `${dev.status}|${dev.pcState}|${dev.connectionType}|${dev.batteryPct}|${dev.isCharging}|${dev.manufacturer}|${dev.model}|${dev.activeModel?.provider}:${dev.activeModel?.model}:${dev.activeModel?.supportsVision}`;
  if (prevState !== nextState) {
    emitRelayEvent(accountId, 'device_updated', {
      deviceId: dev.id,
      status: dev.status,
      pcState: dev.pcState,
      activeModel: dev.activeModel || null,
    });
  }
  return dev;
}
