import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface PrivateCallMessage {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface PrivateCallEntry {
  id: string;
  startedAt: string;
  endedAt?: string;
  summary: string;
  messages: PrivateCallMessage[];
}

interface SealedEnvelope {
  id: string;
  startedAt: string;
  endedAt?: string;
  wrappedKey: string; // base64 RSA-OAEP encrypted 32-byte AES key
  iv: string;         // base64
  tag: string;        // base64
  ciphertext: string; // base64 JSON of PrivateCallEntry
}

interface EncryptedPrivateKeyBlob {
  salt: string;       // base64
  iv: string;         // base64
  tag: string;        // base64
  ciphertext: string; // base64 PKCS8 PEM
}

interface PersistedPrivateStore {
  version: 2;
  passkeySalt: string; // base64
  passkeyHash: string; // base64 scrypt hash
  publicKeyPem: string;
  encryptedPrivateKey: EncryptedPrivateKeyBlob;
  retentionDays: number; // 0 = manual only, otherwise 1..365
  entries: SealedEnvelope[];
}

const DEFAULT_STORE_PATH = path.join(os.tmpdir(), 'tropa-ai-private-calls.enc');
const SESSION_TTL_MS = 15 * 60 * 1000;

function getStorePath(): string {
  return process.env.TROPA_PRIVATE_HISTORY_FILE || DEFAULT_STORE_PATH;
}

const unlockedSessions = new Map<
  string,
  { privateKeyPem: string; expiresAt: number }
>();

function readStore(): PersistedPrivateStore | null {
  try {
    const filePath = getStorePath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as PersistedPrivateStore;
    if (
      parsed?.version !== 2 ||
      !parsed.passkeySalt ||
      !parsed.passkeyHash ||
      !parsed.publicKeyPem ||
      !parsed.encryptedPrivateKey
    ) {
      return null;
    }
    return {
      ...parsed,
      retentionDays: Number.isFinite(parsed.retentionDays) ? Math.max(0, Math.min(365, parsed.retentionDays)) : 30,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return null;
  }
}

function writeStore(store: PersistedPrivateStore): void {
  const filePath = getStorePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
}

function pruneExpired(store: PersistedPrivateStore): boolean {
  if (!store.retentionDays || store.retentionDays <= 0) return false;
  const cutoff = Date.now() - store.retentionDays * 24 * 60 * 60 * 1000;
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => {
    const ts = Date.parse(e.endedAt || e.startedAt || '');
    return Number.isNaN(ts) || ts >= cutoff;
  });
  return store.entries.length !== before;
}

function deriveKey(passkey: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passkey, salt, 32, { N: 16384, r: 8, p: 1 });
}

function encryptPrivateKey(privateKeyPem: string, passkey: string): EncryptedPrivateKeyBlob {
  const salt = crypto.randomBytes(16);
  const key = deriveKey(passkey, salt);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(privateKeyPem, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptPrivateKey(blob: EncryptedPrivateKeyBlob, passkey: string): string {
  const key = deriveKey(passkey, Buffer.from(blob.salt, 'base64'));
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(blob.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

function verifyPasskey(store: PersistedPrivateStore, passkey: string): boolean {
  const candidate = deriveKey(passkey, Buffer.from(store.passkeySalt, 'base64'));
  const expected = Buffer.from(store.passkeyHash, 'base64');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function sealEntry(publicKeyPem: string, entry: PrivateCallEntry): SealedEnvelope {
  const aesKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entry), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const wrappedKey = crypto.publicEncrypt(
    { key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    aesKey
  );
  return {
    id: entry.id,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    wrappedKey: wrappedKey.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function unsealEntry(privateKeyPem: string, env: SealedEnvelope): PrivateCallEntry | null {
  try {
    const aesKey = crypto.privateDecrypt(
      { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(env.wrappedKey, 'base64')
    );
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(env.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(env.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString('utf8')) as PrivateCallEntry;
  } catch {
    return null;
  }
}

function getValidSession(token?: string | null): { privateKeyPem: string; expiresAt: number } | null {
  if (!token) return null;
  const entry = unlockedSessions.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    unlockedSessions.delete(token);
    return null;
  }
  entry.expiresAt = Date.now() + SESSION_TTL_MS;
  return entry;
}

export function getPrivateHistoryStatus(token?: string | null): {
  configured: boolean;
  unlocked: boolean;
  retentionDays: number;
  count: number;
} {
  const store = readStore();
  if (!store) {
    return { configured: false, unlocked: false, retentionDays: 30, count: 0 };
  }
  if (pruneExpired(store)) {
    writeStore(store);
  }
  const session = getValidSession(token);
  return {
    configured: true,
    unlocked: Boolean(session),
    retentionDays: store.retentionDays,
    count: store.entries.length,
  };
}

export function setupPrivateHistoryPasskey(passkey: string, retentionDays = 30): {
  token: string;
  status: { configured: true; unlocked: true; retentionDays: number; count: number };
} {
  const clean = String(passkey || '').trim();
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('A chave de acesso deve ter entre 4 e 64 caracteres.');
  }
  if (readStore()) {
    throw new Error('O histórico privado já possui uma chave configurada. Desbloqueie ou use a opção de troca de chave.');
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const passkeySalt = crypto.randomBytes(16);
  const passkeyHash = deriveKey(clean, passkeySalt);
  const store: PersistedPrivateStore = {
    version: 2,
    passkeySalt: passkeySalt.toString('base64'),
    passkeyHash: passkeyHash.toString('base64'),
    publicKeyPem: publicKey,
    encryptedPrivateKey: encryptPrivateKey(privateKey, clean),
    retentionDays: Math.max(0, Math.min(365, Math.round(Number(retentionDays) || 30))),
    entries: [],
  };
  writeStore(store);

  const token = crypto.randomBytes(24).toString('hex');
  unlockedSessions.set(token, {
    privateKeyPem: privateKey,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return {
    token,
    status: { configured: true, unlocked: true, retentionDays: store.retentionDays, count: 0 },
  };
}

export function unlockPrivateHistory(passkey: string): {
  token: string;
  entries: PrivateCallEntry[];
  retentionDays: number;
} {
  const store = readStore();
  if (!store) {
    throw new Error('Nenhuma chave de acesso foi configurada ainda.');
  }
  const clean = String(passkey || '').trim();
  if (!verifyPasskey(store, clean)) {
    const err: any = new Error('Chave de acesso incorreta.');
    err.status = 403;
    throw err;
  }
  if (pruneExpired(store)) {
    writeStore(store);
  }
  const privateKeyPem = decryptPrivateKey(store.encryptedPrivateKey, clean);
  const token = crypto.randomBytes(24).toString('hex');
  unlockedSessions.set(token, {
    privateKeyPem,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  const entries = store.entries
    .map((env) => unsealEntry(privateKeyPem, env))
    .filter((x): x is PrivateCallEntry => Boolean(x))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return { token, entries, retentionDays: store.retentionDays };
}

export function lockPrivateHistory(token?: string | null): void {
  if (token) unlockedSessions.delete(token);
}

export function listPrivateHistoryEntries(token?: string | null): PrivateCallEntry[] {
  const session = getValidSession(token);
  if (!session) {
    const err: any = new Error('Histórico privado bloqueado. Informe a chave de acesso.');
    err.status = 401;
    throw err;
  }
  const store = readStore();
  if (!store) return [];
  if (pruneExpired(store)) writeStore(store);
  return store.entries
    .map((env) => unsealEntry(session.privateKeyPem, env))
    .filter((x): x is PrivateCallEntry => Boolean(x))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function recordPrivateCallMessage(params: {
  callId: string;
  startedAt: string;
  role: 'user' | 'assistant';
  text: string;
  endedAt?: string;
}): { saved: boolean; configured: boolean } {
  const store = readStore();
  if (!store) return { saved: false, configured: false };
  const cleanText = String(params.text || '').trim().slice(0, 4000);
  if (!cleanText) return { saved: false, configured: true };
  // For security while locked, seal individual message envelopes directly with publicKeyPem.
  // When unsealing, entries sharing the same callId are grouped cleanly by id.
  // Better: if we have an unlocked session, update the full entry; otherwise append an encrypted delta envelope.
  const msg: PrivateCallMessage = {
    role: params.role,
    text: cleanText,
    timestamp: new Date().toISOString(),
  };

  // Use unique envelope id per message so concurrent/locked calls can always append safely without plaintext!
  const envelopeId = `${params.callId}::${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const entry: PrivateCallEntry = {
    id: params.callId,
    startedAt: params.startedAt || msg.timestamp,
    endedAt: params.endedAt || msg.timestamp,
    summary: cleanText.slice(0, 90),
    messages: [msg],
  };

  pruneExpired(store);
  const sealed = sealEntry(store.publicKeyPem, entry);
  sealed.id = envelopeId;
  store.entries.push(sealed);
  // Keep file bounded
  if (store.entries.length > 500) {
    store.entries = store.entries.slice(-500);
  }
  writeStore(store);
  return { saved: true, configured: true };
}

export function saveFullPrivateCallEntry(entry: PrivateCallEntry): { saved: boolean; configured: boolean } {
  const store = readStore();
  if (!store) return { saved: false, configured: false };
  if (!entry || !Array.isArray(entry.messages) || entry.messages.length === 0) {
    return { saved: false, configured: true };
  }
  const safeEntry: PrivateCallEntry = {
    id: String(entry.id || `call-${Date.now()}`),
    startedAt: String(entry.startedAt || new Date().toISOString()),
    endedAt: String(entry.endedAt || new Date().toISOString()),
    summary: String(entry.summary || entry.messages[0]?.text || 'Ligação privada').slice(0, 140),
    messages: entry.messages.slice(-80).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      text: String(m.text || '').slice(0, 4000),
      timestamp: String(m.timestamp || new Date().toISOString()),
    })),
  };

  pruneExpired(store);
  // Replace existing entry with same call id if present
  store.entries = store.entries.filter((e) => !e.id.startsWith(`${safeEntry.id}::`) && e.id !== safeEntry.id);
  store.entries.push(sealEntry(store.publicKeyPem, safeEntry));
  if (store.entries.length > 200) {
    store.entries = store.entries.slice(-200);
  }
  writeStore(store);
  return { saved: true, configured: true };
}

export function updatePrivateHistoryRetention(token: string | null | undefined, retentionDays: number): number {
  const session = getValidSession(token);
  if (!session) {
    const err: any = new Error('Desbloqueie o histórico privado antes de alterar a retenção.');
    err.status = 401;
    throw err;
  }
  const store = readStore();
  if (!store) throw new Error('Histórico privado não configurado.');
  store.retentionDays = Math.max(0, Math.min(365, Math.round(Number(retentionDays) || 0)));
  pruneExpired(store);
  writeStore(store);
  return store.retentionDays;
}

export function deletePrivateHistoryEntry(token: string | null | undefined, id: string): boolean {
  const session = getValidSession(token);
  if (!session) {
    const err: any = new Error('Desbloqueie o histórico privado antes de apagar registros.');
    err.status = 401;
    throw err;
  }
  const store = readStore();
  if (!store) return false;
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => e.id !== id && !e.id.startsWith(`${id}::`));
  if (store.entries.length !== before) {
    writeStore(store);
    return true;
  }
  return false;
}

export function clearAllPrivateHistory(token: string | null | undefined): number {
  const session = getValidSession(token);
  if (!session) {
    const err: any = new Error('Desbloqueie o histórico privado antes de limpar os registros.');
    err.status = 401;
    throw err;
  }
  const store = readStore();
  if (!store) return 0;
  const removed = store.entries.length;
  store.entries = [];
  writeStore(store);
  return removed;
}
