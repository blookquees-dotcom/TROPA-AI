import crypto from 'crypto';

export type ProviderId =
  | 'elevenlabs'
  | 'cartesia'
  | 'google'
  | 'openai_tts'
  | 'openai'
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

const VAULT_KEY = (() => {
  const seed = process.env.PROVIDER_VAULT_SECRET;
  if (seed && seed.length >= 16) {
    return crypto.createHash('sha256').update(seed).digest();
  }
  return crypto.randomBytes(32);
})();

const encryptedStore = new Map<ProviderId, EncryptedRecord>();
const metaStore = new Map<ProviderId, Omit<ProviderMeta, 'configured' | 'maskedKey' | 'usesServerDefault'>>();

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
  return getProviderMeta(provider);
}

export function removeProviderKey(provider: ProviderId): ProviderMeta {
  encryptedStore.delete(provider);
  metaStore.delete(provider);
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
  return getProviderMeta(provider);
}

export function getProviderMeta(provider: ProviderId): ProviderMeta {
  const record = encryptedStore.get(provider);
  const storedMeta = metaStore.get(provider);
  if (record) {
    const plain = decryptSecret(record);
    return {
      configured: true,
      maskedKey: maskApiKey(plain),
      status: storedMeta?.status || 'unverified',
      lastVerifiedAt: storedMeta?.lastVerifiedAt,
      lastError: storedMeta?.lastError,
      usesServerDefault: false,
    };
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
    'xai',
    'openrouter',
  ];
  const out = {} as Record<ProviderId, ProviderMeta>;
  for (const id of ids) {
    out[id] = getProviderMeta(id);
  }
  return out;
}
