import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getVaultFilePath } from './appPaths.ts';

export type ProviderId =
  | 'elevenlabs'
  | 'cartesia'
  | 'google'
  | 'openai_tts'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'qwen'
  | 'openrouter';

export interface ProviderMeta {
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  usesServerDefault?: boolean;
  baseUrl?: string;
}

export interface CustomProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  encryptedKey?: EncryptedRecord;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface CustomProviderSummary {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  createdAt: string;
}

interface EncryptedRecord {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface PersistedVaultPayload {
  version: 2;
  records: Partial<Record<ProviderId, EncryptedRecord>>;
  metas: Partial<
    Record<ProviderId, Omit<ProviderMeta, 'configured' | 'maskedKey' | 'usesServerDefault'>>
  >;
  baseUrls?: Partial<Record<ProviderId, string>>;
  customProviders?: CustomProviderRecord[];
}

const VAULT_FILE = getVaultFilePath();
const BLOCKED_META_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);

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
const metaStore = new Map<
  ProviderId,
  Omit<ProviderMeta, 'configured' | 'maskedKey' | 'usesServerDefault'>
>();
const baseUrlStore = new Map<ProviderId, string>();
const customProvidersStore = new Map<string, CustomProviderRecord>();

function loadPersistedVault(): void {
  if (!VAULT_FILE) return;
  try {
    if (!fs.existsSync(VAULT_FILE)) return;
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Omit<Partial<PersistedVaultPayload>, 'version'> & { version?: number };
    if ((parsed?.version !== 1 && parsed?.version !== 2) || !parsed.records) return;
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
    if (parsed.baseUrls) {
      for (const [id, url] of Object.entries(parsed.baseUrls)) {
        if (typeof url === 'string' && url.trim()) {
          baseUrlStore.set(id as ProviderId, url.trim());
        }
      }
    }
    if (Array.isArray(parsed.customProviders)) {
      for (const cp of parsed.customProviders) {
        if (cp && typeof cp.id === 'string' && typeof cp.baseUrl === 'string') {
          customProvidersStore.set(cp.id, cp);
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
    for (const [k, v] of encryptedStore.entries()) records[k] = v;
    const metas: PersistedVaultPayload['metas'] = {};
    for (const [k, v] of metaStore.entries()) metas[k] = v;
    const baseUrls: NonNullable<PersistedVaultPayload['baseUrls']> = {};
    for (const [k, v] of baseUrlStore.entries()) baseUrls[k] = v;
    const payload: PersistedVaultPayload = {
      version: 2,
      records,
      metas,
      baseUrls,
      customProviders: Array.from(customProvidersStore.values()),
    };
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

export function validateProviderBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('URL base inválida. Use https://... ou http://localhost:...');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocolo inválido. Use http:// ou https://.');
  }
  if (BLOCKED_META_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Endereço de metadados de nuvem bloqueado por segurança.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

export function saveProviderKey(
  provider: ProviderId,
  rawKey: string,
  baseUrl?: string
): ProviderMeta {
  const clean = rawKey.trim();
  encryptedStore.set(provider, encryptSecret(clean));
  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    baseUrlStore.set(provider, validateProviderBaseUrl(baseUrl));
  }
  metaStore.set(provider, { status: 'unverified' });
  persistVaultToDisk();
  return getProviderMeta(provider);
}

export function setProviderBaseUrl(provider: ProviderId, baseUrl?: string): ProviderMeta {
  if (!baseUrl || !baseUrl.trim()) {
    baseUrlStore.delete(provider);
  } else {
    baseUrlStore.set(provider, validateProviderBaseUrl(baseUrl));
  }
  persistVaultToDisk();
  return getProviderMeta(provider);
}

export function getProviderBaseUrl(provider: ProviderId): string | undefined {
  return baseUrlStore.get(provider);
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
  const baseUrl = baseUrlStore.get(provider);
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
        baseUrl,
      };
    } catch {
      return {
        configured: false,
        maskedKey: '',
        status: 'error',
        lastError: 'Não foi possível descriptografar a chave salva. Salve novamente.',
        usesServerDefault: false,
        baseUrl,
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
      baseUrl,
    };
  }
  return {
    configured: false,
    maskedKey: '',
    status: 'unverified',
    usesServerDefault: false,
    baseUrl,
  };
}

export const ALL_PROVIDER_IDS: ProviderId[] = [
  'elevenlabs',
  'cartesia',
  'google',
  'openai_tts',
  'openai',
  'anthropic',
  'groq',
  'xai',
  'deepseek',
  'mistral',
  'qwen',
  'openrouter',
];

export function getAllProviderMetas(): Record<ProviderId, ProviderMeta> {
  const out = {} as Record<ProviderId, ProviderMeta>;
  for (const id of ALL_PROVIDER_IDS) {
    out[id] = getProviderMeta(id);
  }
  return out;
}

// ---- Custom OpenAI-Compatible Providers ----
function toCustomSummary(rec: CustomProviderRecord): CustomProviderSummary {
  let maskedKey = '';
  let configured = true;
  if (rec.encryptedKey) {
    try {
      maskedKey = maskApiKey(decryptSecret(rec.encryptedKey));
    } catch {
      configured = false;
    }
  } else {
    // Allow local endpoints like Ollama/LM Studio without requiring a key
    maskedKey = 'Sem chave (local)';
  }
  return {
    id: rec.id,
    name: rec.name,
    baseUrl: rec.baseUrl,
    defaultModel: rec.defaultModel,
    configured,
    maskedKey,
    status: rec.status,
    lastVerifiedAt: rec.lastVerifiedAt,
    lastError: rec.lastError,
    createdAt: rec.createdAt,
  };
}

export function listCustomProviders(): CustomProviderSummary[] {
  return Array.from(customProvidersStore.values()).map(toCustomSummary);
}

export function getCustomProviderInternal(
  id: string
): { record: CustomProviderRecord; apiKey: string | null } | null {
  const rec = customProvidersStore.get(id);
  if (!rec) return null;
  let apiKey: string | null = null;
  if (rec.encryptedKey) {
    try {
      apiKey = decryptSecret(rec.encryptedKey);
    } catch {
      apiKey = null;
    }
  }
  return { record: rec, apiKey };
}

export function saveCustomProvider(params: {
  id?: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  apiKey?: string;
}): CustomProviderSummary {
  const name = String(params.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Informe um nome para o provedor personalizado.');
  const baseUrl = validateProviderBaseUrl(params.baseUrl);
  const defaultModel = String(params.defaultModel || '').trim().slice(0, 120);
  if (!defaultModel) throw new Error('Informe o ID do modelo padrão.');

  const existing = params.id ? customProvidersStore.get(params.id) : undefined;
  const id =
    existing?.id || `custom-${crypto.randomBytes(5).toString('hex')}`;
  const cleanKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : '';

  const rec: CustomProviderRecord = {
    id,
    name,
    baseUrl,
    defaultModel,
    encryptedKey: cleanKey ? encryptSecret(cleanKey) : existing?.encryptedKey,
    status: 'unverified',
    createdAt: existing?.createdAt || new Date().toISOString(),
  };
  customProvidersStore.set(id, rec);
  persistVaultToDisk();
  return toCustomSummary(rec);
}

export function setCustomProviderStatus(
  id: string,
  status: 'unverified' | 'connected' | 'error',
  lastError?: string
): CustomProviderSummary | null {
  const rec = customProvidersStore.get(id);
  if (!rec) return null;
  rec.status = status;
  rec.lastVerifiedAt = status === 'connected' ? new Date().toISOString() : undefined;
  rec.lastError = lastError ? lastError.slice(0, 300) : undefined;
  customProvidersStore.set(id, rec);
  persistVaultToDisk();
  return toCustomSummary(rec);
}

export function deleteCustomProvider(id: string): boolean {
  const deleted = customProvidersStore.delete(id);
  if (deleted) persistVaultToDisk();
  return deleted;
}
