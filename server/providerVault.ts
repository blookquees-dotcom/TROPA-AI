import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type ProviderId =
  | 'elevenlabs'
  | 'cartesia'
  | 'google'
  | 'openai_tts'
  | 'openai'
  | 'groq'
  | 'xai'
  | 'openrouter';

export interface ProviderMeta {
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  usesServerDefault?: boolean;
}

interface EncryptedRecord {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface PersistedVaultPayload {
  version: 1;
  records: Partial<Record<ProviderId, EncryptedRecord>>;
  metas: Partial<Record<ProviderId, Omit<ProviderMeta, 'configured' | 'maskedKey' | 'usesServerDefault'>>>;
}

const VAULT_FILE = process.env.TROPA_VAULT_FILE || '';

function resolveVaultKey(): Buffer {
  const seed = process.env.PROVIDER_VAULT_SECRET;
  if (seed && seed.length >= 16) {
    return crypto.createHash('sha256').update(seed).digest();
  }
  if (VAULT_FILE) {
    const keyFile = path.join(path.dirname(VAULT_FILE), '.vault-key');
    try {
      if (fs.existsSync(keyFile)) {
        const hex = fs.readFileSync(keyFile, 'utf8').trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) {
          return Buffer.from(hex, 'hex');
        }
      }
      const generated = crypto.randomBytes(32);
      fs.mkdirSync(path.dirname(keyFile), { recursive: true });
      fs.writeFileSync(keyFile, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch {
      // Fallback to ephemeral key if filesystem is read-only
    }
  }
  return crypto.randomBytes(32);
}

const VAULT_KEY = resolveVaultKey();

const encryptedStore = new Map<ProviderId, EncryptedRecord>();
const metaStore = new Map<ProviderId, Omit<ProviderMeta, 'configured' | 'maskedKey' | 'usesServerDefault'>>();

function loadPersistedVault(): void {
  if (!VAULT_FILE) return;
  try {
    if (!fs.existsSync(VAULT_FILE)) return;
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as PersistedVaultPayload;
    if (parsed?.version !== 1 || !parsed.records) return;
    for (const [id, rec] of Object.entries(parsed.records)) {
      if (rec && rec.iv && rec.tag && rec.ciphertext) {
        encryptedStore.set(id as ProviderId, rec);
      }
    }
    if (parsed.metas) {
      for (const [id, meta] of Object.entries(parsed.metas)) {
        if (meta && meta.status) {
          metaStore.set(id as ProviderId, meta);
        }
      }
    }
  } catch {
    // Ignore corrupted vault file
  }
}

function persistVaultToDisk(): void {
  if (!VAULT_FILE) return;
  try {
    const records: PersistedVaultPayload['records'] = {};
    for (const [k, v] of encryptedStore.entries()) {
      records[k] = v;
    }
    const metas: PersistedVaultPayload['metas'] = {};
    for (const [k, v] of metaStore.entries()) {
      metas[k] = v;
    }
    const payload: PersistedVaultPayload = { version: 1, records, metas };
    fs.mkdirSync(path.dirname(VAULT_FILE), { recursive: true });
    fs.writeFileSync(VAULT_FILE, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Ignore write failure in read-only environments
  }
}

loadPersistedVault();

function encryptSecret(plain: string): EncryptedRecord {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptSecret(record: EncryptedRecord): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    VAULT_KEY,
    Buffer.from(record.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(record.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

export function saveProviderKey(provider: ProviderId, rawKey: string): ProviderMeta {
  const clean = rawKey.trim();
  encryptedStore.set(provider, encryptSecret(clean));
  metaStore.set(provider, { status: 'unverified' });
  persistVaultToDisk();
  return getProviderMeta(provider);
}

export function removeProviderKey(provider: ProviderId): ProviderMeta {
  encryptedStore.delete(provider);
  metaStore.delete(provider);
  persistVaultToDisk();
  return getProviderMeta(provider);
}

export function getProviderKey(provider: ProviderId): string | null {
  const record = encryptedStore.get(provider);
  if (record) {
    try {
      return decryptSecret(record);
    } catch {
      return null;
    }
  }
  if (provider === 'google' && process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY;
  }
  return null;
}

export function hasCustomProviderKey(provider: ProviderId): boolean {
  return encryptedStore.has(provider);
}

export function setProviderStatus(
  provider: ProviderId,
  status: 'unverified' | 'connected' | 'error',
  lastError?: string
): ProviderMeta {
  metaStore.set(provider, {
    status,
    lastVerifiedAt: status === 'connected' ? new Date().toISOString() : undefined,
    lastError: lastError ? lastError.slice(0, 300) : undefined,
  });
  persistVaultToDisk();
  return getProviderMeta(provider);
}

export function getProviderMeta(provider: ProviderId): ProviderMeta {
  const record = encryptedStore.get(provider);
  const storedMeta = metaStore.get(provider);
  if (record) {
    try {
      const plain = decryptSecret(record);
      return {
        configured: true,
        maskedKey: maskApiKey(plain),
        status: storedMeta?.status || 'unverified',
        lastVerifiedAt: storedMeta?.lastVerifiedAt,
        lastError: storedMeta?.lastError,
        usesServerDefault: false,
      };
    } catch {
      return {
        configured: false,
        maskedKey: '',
        status: 'error',
        lastError: 'Não foi possível descriptografar a chave salva. Salve novamente.',
        usesServerDefault: false,
      };
    }
  }
  if (provider === 'google' && process.env.GEMINI_API_KEY) {
    return {
      configured: true,
      maskedKey: 'Chave padrão do servidor',
      status: storedMeta?.status || 'connected',
      lastVerifiedAt: storedMeta?.lastVerifiedAt,
      lastError: storedMeta?.lastError,
      usesServerDefault: true,
    };
  }
  return {
    configured: false,
    maskedKey: '',
    status: 'unverified',
    usesServerDefault: false,
  };
}

export function getAllProviderMetas(): Record<ProviderId, ProviderMeta> {
  const ids: ProviderId[] = [
    'elevenlabs',
    'cartesia',
    'google',
    'openai_tts',
    'openai',
    'groq',
    'xai',
    'openrouter',
  ];
  const out = {} as Record<ProviderId, ProviderMeta>;
  for (const id of ids) {
    out[id] = getProviderMeta(id);
  }
  return out;
}
