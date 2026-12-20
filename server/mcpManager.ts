import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface McpToolRecord {
  name: string;
  description: string;
  inputSchema?: Record<string, any>;
}

export interface McpErrorEntry {
  at: string;
  message: string;
  context?: string;
}

export interface McpCapabilities {
  hasPlayTest: boolean;
  hasStopTest: boolean;
  hasScreenshot: boolean;
  hasLogs: boolean;
  playToolName?: string;
  stopToolName?: string;
  screenshotToolName?: string;
  logsToolName?: string;
}

interface EncryptedSecretBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredMcpConnection {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  encryptedEnv?: EncryptedSecretBlob;
  encryptedHeaders?: EncryptedSecretBlob;
  hasSecrets: boolean;
  approvedTools: string[];
  tools: McpToolRecord[];
  errorHistory?: McpErrorEntry[];
  lastError?: string;
  lastTestedAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface ActiveMcpSession {
  id: string;
  transport: 'stdio' | 'http';
  proc?: ChildProcess;
  url?: string;
  headers?: Record<string, string>;
  nextId: number;
  buffer: string;
  pending: Map<
    number,
    {
      resolve: (val: any) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >;
}

export interface McpConnectionSummary {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  cwd?: string;
  expandedPreview?: string;
  url?: string;
  hasSecrets: boolean;
  connected: boolean;
  status: 'disconnected' | 'connected' | 'error';
  lastError?: string;
  errorHistory: McpErrorEntry[];
  lastTestedAt?: string;
  tools: Array<McpToolRecord & { approved: boolean }>;
  capabilities: McpCapabilities;
  rawConfigPreview: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_MCP_FILE = path.join(os.tmpdir(), 'tropa-ai-mcp-connections.json');
const BLOCKED_META_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);
const MAX_ERROR_HISTORY = 12;

const ALLOWED_WINDOWS_ENV_VARS = new Set([
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'TEMP',
  'TMP',
  'HOMEDRIVE',
  'HOMEPATH',
  'SystemRoot',
]);

function getMcpFilePath(): string {
  return process.env.TROPA_MCP_FILE || DEFAULT_MCP_FILE;
}

function resolveMcpKey(): Buffer {
  const seed = process.env.MCP_VAULT_SECRET || process.env.PROVIDER_VAULT_SECRET;
  if (seed && seed.length >= 16) {
    return crypto.createHash('sha256').update(seed).digest();
  }
  const keyFile = path.join(path.dirname(getMcpFilePath()), '.mcp-vault-key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    }
    const generated = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32);
  }
}

const MCP_KEY = resolveMcpKey();
const activeSessions = new Map<string, ActiveMcpSession>();

function encryptJson(obj: Record<string, string>): EncryptedSecretBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MCP_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptJson(blob?: EncryptedSecretBlob): Record<string, string> {
  if (!blob) return {};
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', MCP_KEY, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, 'base64')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(plain.toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readConnections(): StoredMcpConnection[] {
  try {
    const fp = getMcpFilePath();
    if (!fs.existsSync(fp)) return [];
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return Array.isArray(parsed?.connections) ? parsed.connections : [];
  } catch {
    return [];
  }
}

function writeConnections(list: StoredMcpConnection[]): void {
  const fp = getMcpFilePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify({ version: 2, connections: list }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function recordConnectionError(id: string, message: string, context?: string): void {
  const list = readConnections();
  const conn = list.find((c) => c.id === id);
  if (!conn) return;
  const clean = String(message || 'Erro desconhecido').slice(0, 420);
  const now = new Date().toISOString();
  conn.lastError = clean;
  conn.lastTestedAt = now;
  conn.updatedAt = now;
  const history = Array.isArray(conn.errorHistory) ? conn.errorHistory : [];
  history.unshift({ at: now, message: clean, context });
  conn.errorHistory = history.slice(0, MAX_ERROR_HISTORY);
  writeConnections(list);
}

/**
 * Expands allowlisted Windows environment variables like %LOCALAPPDATA% safely.
 */
export function expandWindowsEnvVars(input: string, envOverride?: Record<string, string>): string {
  return String(input || '').replace(/%([A-Za-z0-9_()]+)%/g, (match, varName: string) => {
    const upper = varName.toUpperCase();
    const matchedKey = Array.from(ALLOWED_WINDOWS_ENV_VARS).find((k) => k.toUpperCase() === upper);
    if (!matchedKey) return match;
    if (envOverride) {
      const oKey = Object.keys(envOverride).find((k) => k.toUpperCase() === upper);
      if (oKey && envOverride[oKey]) return envOverride[oKey];
    }
    const pKey = Object.keys(process.env).find((k) => k.toUpperCase() === upper);
    if (pKey && process.env[pKey]) return String(process.env[pKey]);
    if (upper === 'LOCALAPPDATA') {
      return process.platform === 'win32'
        ? path.join(os.homedir(), 'AppData', 'Local')
        : `${os.homedir()}\\AppData\\Local`;
    }
    if (upper === 'APPDATA') {
      return process.platform === 'win32'
        ? path.join(os.homedir(), 'AppData', 'Roaming')
        : `${os.homedir()}\\AppData\\Roaming`;
    }
    if (upper === 'USERPROFILE') return os.homedir();
    return match;
  });
}

function stripOuterQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function splitSimpleArgs(raw: string): string[] {
  const out: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

/**
 * Safely parses common Windows cmd.exe launcher patterns such as:
 *   { "command": "cmd.exe", "args": ["/c", "cd /d %LOCALAPPDATA%\\Roblox && .\\mcp.bat"] }
 *   or { "command": "cmd", "args": ["/c", "C:\\Path\\mcp.bat"] }
 * Rejects all arbitrary chaining (; | ` $() < > newlines) and non-launcher commands.
 */
export function resolveCmdWrapperSafely(
  command: string,
  args: string[],
  envMap?: Record<string, string>
): { executable: string; args: string[]; cwd?: string; rawLauncher: string } {
  const base = path.basename(command).toLowerCase();
  if (base !== 'cmd' && base !== 'cmd.exe') {
    throw new Error(
      `Por segurança, o interpretador "${base}" não é aceito diretamente como servidor MCP. Informe o executável real do servidor (ex.: node, npx, python, uvx, .exe ou padrão cmd.exe /c cd /d <pasta> && <arquivo.bat>).`
    );
  }

  // Must start with /c or /d /s /c style flags
  const idxC = args.findIndex((a) => a.toLowerCase() === '/c');
  if (idxC === -1 || idxC >= args.length - 1) {
    throw new Error('Uso de cmd.exe inválido: informe ["/c", "cd /d <pasta> && .\\\\script.bat"].');
  }

  const beforeC = args.slice(0, idxC).map((a) => a.toLowerCase());
  const allowedFlags = new Set(['/d', '/s', '/q']);
  for (const flag of beforeC) {
    if (!allowedFlags.has(flag)) {
      throw new Error(`Flag não permitida para cmd.exe: "${flag}".`);
    }
  }

  const tail = args.slice(idxC + 1).join(' ').trim();
  if (!tail || /[;|`$<>()\r\n]/.test(tail)) {
    throw new Error(
      'Argumento de cmd.exe bloqueado por segurança: apenas o padrão "cd /d <pasta> && <launcher.bat|.cmd|.exe>" é permitido (sem ; | ` $ < >).'
    );
  }

  let cwd: string | undefined;
  let launcherSegment = tail;

  if (tail.includes('&&')) {
    const parts = tail.split('&&').map((p) => p.trim());
    if (parts.length !== 2) {
      throw new Error('Apenas uma operação "cd /d <pasta> && <launcher>" é permitida em cmd.exe.');
    }
    const cdMatch = parts[0].match(/^cd(?:\s+\/d)?\s+(.+)$/i);
    if (!cdMatch) {
      throw new Error('O primeiro comando antes de "&&" deve ser "cd /d <pasta>".');
    }
    cwd = expandWindowsEnvVars(stripOuterQuotes(cdMatch[1]), envMap);
    launcherSegment = parts[1];
  }

  // Block any remaining & after splitting the single safe &&
  if (launcherSegment.includes('&')) {
    throw new Error('Encadeamento adicional com "&" não é permitido na configuração MCP.');
  }

  const tokens = splitSimpleArgs(launcherSegment);
  if (tokens.length === 0) {
    throw new Error('Nenhum arquivo executável ou script .bat encontrado após cd.');
  }

  const expandedLauncher = expandWindowsEnvVars(tokens[0], envMap);
  const launcherExt = path.extname(expandedLauncher).toLowerCase();
  const isAllowedLauncher =
    launcherExt === '.bat' || launcherExt === '.cmd' || launcherExt === '.exe';
  if (!isAllowedLauncher) {
    throw new Error(
      `Launcher "${tokens[0]}" não permitido via cmd.exe. Apenas arquivos .bat, .cmd ou .exe são aceitos.`
    );
  }

  const finalLauncherPath =
    cwd && (expandedLauncher.startsWith('.\\') || expandedLauncher.startsWith('./'))
      ? path.win32.join(cwd, expandedLauncher)
      : expandedLauncher;

  const extraArgs = tokens.slice(1).map((t) => expandWindowsEnvVars(t, envMap));

  return {
    executable: finalLauncherPath,
    args: extraArgs,
    cwd,
    rawLauncher: tokens[0],
  };
}

function validateSafeCommand(cmd: string, args: string[] = []): string {
  const clean = String(cmd || '').trim();
  if (!clean) {
    throw new Error('O campo "command" está vazio na configuração MCP.');
  }
  if (clean.length > 320) {
    throw new Error('O campo "command" excede o tamanho máximo permitido.');
  }
  if (/[;&|`$<>()\r\n]/.test(clean)) {
    throw new Error(
      'Comando MCP inválido: caracteres especiais de shell (;, &, |, `, $, <, >) não são permitidos.'
    );
  }
  const base = path.basename(clean).toLowerCase();
  if (['cmd', 'cmd.exe'].includes(base)) {
    // Validate the safe cmd.exe wrapper pattern strictly
    resolveCmdWrapperSafely(clean, args);
    return clean;
  }
  if (['sh', 'bash', 'zsh', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'].includes(base)) {
    throw new Error(
      `Por segurança, o comando "${base}" não é aceito diretamente como servidor MCP. Informe o executável real do servidor (ex.: node, npx, python, uvx ou .exe).`
    );
  }
  return clean;
}

function validateSafeArgs(args: unknown): string[] {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) {
    throw new Error('O campo "args" deve ser uma lista (array) de strings.');
  }
  if (args.length > 40) {
    throw new Error('Número máximo de argumentos MCP excedido (40).');
  }
  return args.map((item) => {
    if (typeof item !== 'string') {
      throw new Error('Todos os itens de "args" na configuração MCP devem ser textos (strings).');
    }
    if (/[\r\n\0]/.test(item)) {
      throw new Error('Argumento MCP contém caracteres de controle inválidos.');
    }
    return item;
  });
}

function validateSafeCwd(cwd: unknown): string | undefined {
  if (cwd === undefined || cwd === null || cwd === '') return undefined;
  if (typeof cwd !== 'string') {
    throw new Error('O campo "cwd" deve ser uma string.');
  }
  if (/[;&|`$<>\r\n\0]/.test(cwd)) {
    throw new Error('O campo "cwd" contém caracteres inválidos.');
  }
  return cwd.trim().slice(0, 320);
}

function validateSafeMcpUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('URL do servidor MCP inválida. Use http:// ou https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocolo MCP inválido. Apenas HTTP ou HTTPS são permitidos.');
  }
  if (BLOCKED_META_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Endereço de metadados de nuvem bloqueado por segurança.');
  }
  return parsed.toString();
}

function sanitizeStringMap(obj: unknown, label: string): Record<string, string> {
  if (obj === undefined || obj === null) return {};
  if (typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`O campo "${label}" deve ser um objeto JSON chave/valor.`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(k)) {
      throw new Error(`Chave inválida em "${label}": ${k}`);
    }
    out[k] = String(v ?? '');
  }
  return out;
}

export interface ParsedMcpServerEntry {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  env: Record<string, string>;
  headers: Record<string, string>;
}

function parseSingleServerDef(inferredName: string, serverDef: any): ParsedMcpServerEntry {
  if (!serverDef || typeof serverDef !== 'object' || Array.isArray(serverDef)) {
    throw new Error(`Definição inválida para o servidor "${inferredName}".`);
  }
  const name = String(inferredName || '').trim().slice(0, 64);
  if (!name) {
    throw new Error('Informe um nome para esta conexão MCP.');
  }

  const hasUrl = typeof serverDef.url === 'string' && serverDef.url.trim().length > 0;
  const hasCommand = typeof serverDef.command === 'string' && serverDef.command.trim().length > 0;

  if (hasUrl && !hasCommand) {
    const url = validateSafeMcpUrl(serverDef.url);
    const headers = sanitizeStringMap(serverDef.headers, 'headers');
    return { name, transport: 'http', url, env: {}, headers };
  }

  if (hasCommand) {
    const args = validateSafeArgs(serverDef.args);
    const command = validateSafeCommand(serverDef.command, args);
    const cwd = validateSafeCwd(serverDef.cwd);
    const env = sanitizeStringMap(serverDef.env, 'env');
    return { name, transport: 'stdio', command, args, cwd, env, headers: {} };
  }

  throw new Error(
    `Servidor "${name}" incompleto. Informe "command" (STDIO local) ou "url" (HTTP remoto).`
  );
}

export function parseAndValidateMcpConfigBatch(
  rawJson: string,
  fallbackName?: string
): ParsedMcpServerEntry[] {
  let parsed: any;
  try {
    parsed = JSON.parse(String(rawJson || ''));
  } catch (err: any) {
    throw new Error(`JSON de configuração MCP inválido: ${err?.message || 'erro de sintaxe'}.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('A configuração MCP deve ser um objeto JSON.');
  }

  if (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)) {
    const entries = Object.entries(parsed.mcpServers);
    if (entries.length === 0) {
      throw new Error('O objeto "mcpServers" está vazio.');
    }
    return entries.map(([key, def]) =>
      parseSingleServerDef(entries.length === 1 && fallbackName?.trim() ? fallbackName.trim() : key, def)
    );
  }

  return [parseSingleServerDef(fallbackName?.trim() || '', parsed)];
}

export function parseAndValidateMcpConfig(nameInput: string, rawJson: string): ParsedMcpServerEntry {
  return parseAndValidateMcpConfigBatch(rawJson, nameInput)[0];
}

export function detectMcpCapabilities(tools: McpToolRecord[]): McpCapabilities {
  const caps: McpCapabilities = {
    hasPlayTest: false,
    hasStopTest: false,
    hasScreenshot: false,
    hasLogs: false,
  };
  for (const t of tools) {
    const n = t.name.toLowerCase();
    if (!caps.hasPlayTest && /(start.*play|play.*test|run_play|start_game|^play$)/.test(n)) {
      caps.hasPlayTest = true;
      caps.playToolName = t.name;
    }
    if (!caps.hasStopTest && /(stop.*play|stop.*test|end.*play|^stop$)/.test(n)) {
      caps.hasStopTest = true;
      caps.stopToolName = t.name;
    }
    if (!caps.hasScreenshot && /(screenshot|capture.*screen|take.*photo|viewport_image)/.test(n)) {
      caps.hasScreenshot = true;
      caps.screenshotToolName = t.name;
    }
    if (!caps.hasLogs && /(get.*log|output.*log|console.*output|read.*error|diagnostics)/.test(n)) {
      caps.hasLogs = true;
      caps.logsToolName = t.name;
    }
  }
  return caps;
}

function buildExpandedPreview(conn: StoredMcpConnection): string | undefined {
  if (conn.transport !== 'stdio' || !conn.command) return undefined;
  const base = path.basename(conn.command).toLowerCase();
  if (base === 'cmd' || base === 'cmd.exe') {
    try {
      const resolved = resolveCmdWrapperSafely(conn.command, conn.args || []);
      return `${resolved.executable}${resolved.args.length ? ' ' + resolved.args.join(' ') : ''}${resolved.cwd ? ` (cwd: ${resolved.cwd})` : ''}`;
    } catch {
      return undefined;
    }
  }
  const expandedCmd = expandWindowsEnvVars(conn.command);
  const expandedArgs = (conn.args || []).map((a) => expandWindowsEnvVars(a));
  const expandedCwd = conn.cwd ? expandWindowsEnvVars(conn.cwd) : '';
  return `${expandedCmd}${expandedArgs.length ? ' ' + expandedArgs.join(' ') : ''}${expandedCwd ? ` (cwd: ${expandedCwd})` : ''}`;
}

function toSummary(conn: StoredMcpConnection): McpConnectionSummary {
  const active = activeSessions.get(conn.id);
  const connected = Boolean(active);
  const approvedSet = new Set(conn.approvedTools || []);
  const previewObj: Record<string, any> =
    conn.transport === 'http'
      ? {
          url: conn.url,
          ...(conn.encryptedHeaders ? { headers: '/* protegido no cofre */' } : {}),
        }
      : {
          command: conn.command,
          args: conn.args || [],
          ...(conn.cwd ? { cwd: conn.cwd } : {}),
          ...(conn.encryptedEnv ? { env: '/* protegido no cofre */' } : {}),
        };

  return {
    id: conn.id,
    name: conn.name,
    transport: conn.transport,
    command: conn.command,
    args: conn.args,
    cwd: conn.cwd,
    expandedPreview: buildExpandedPreview(conn),
    url: conn.url,
    hasSecrets: conn.hasSecrets,
    connected,
    status: connected ? 'connected' : conn.lastError ? 'error' : 'disconnected',
    lastError: conn.lastError,
    errorHistory: Array.isArray(conn.errorHistory) ? conn.errorHistory : [],
    lastTestedAt: conn.lastTestedAt,
    tools: (conn.tools || []).map((t) => ({
      ...t,
      approved: approvedSet.has(t.name),
    })),
    capabilities: detectMcpCapabilities(conn.tools || []),
    rawConfigPreview: JSON.stringify({ mcpServers: { [conn.name]: previewObj } }, null, 2),
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
  };
}

export function listMcpConnections(): McpConnectionSummary[] {
  return readConnections().map(toSummary);
}

export function saveMcpConnection(params: {
  id?: string;
  name: string;
  configJson: string;
}): McpConnectionSummary {
  const validated = parseAndValidateMcpConfig(params.name, params.configJson);
  const list = readConnections();
  const now = new Date().toISOString();
  const hasSecrets =
    Object.keys(validated.env).length > 0 || Object.keys(validated.headers).length > 0;

  if (params.id) {
    const idx = list.findIndex((c) => c.id === params.id);
    if (idx === -1) throw new Error('Conexão MCP não encontrada.');
    disconnectMcpConnection(params.id);
    const prev = list[idx];
    const updated: StoredMcpConnection = {
      ...prev,
      name: validated.name,
      transport: validated.transport,
      command: validated.command,
      args: validated.args,
      cwd: validated.cwd,
      url: validated.url,
      encryptedEnv: Object.keys(validated.env).length > 0 ? encryptJson(validated.env) : undefined,
      encryptedHeaders:
        Object.keys(validated.headers).length > 0 ? encryptJson(validated.headers) : undefined,
      hasSecrets,
      lastError: undefined,
      updatedAt: now,
    };
    list[idx] = updated;
    writeConnections(list);
    return toSummary(updated);
  }

  const created: StoredMcpConnection = {
    id: `mcp-${crypto.randomBytes(6).toString('hex')}`,
    name: validated.name,
    transport: validated.transport,
    command: validated.command,
    args: validated.args,
    cwd: validated.cwd,
    url: validated.url,
    encryptedEnv: Object.keys(validated.env).length > 0 ? encryptJson(validated.env) : undefined,
    encryptedHeaders:
      Object.keys(validated.headers).length > 0 ? encryptJson(validated.headers) : undefined,
    hasSecrets,
    approvedTools: [],
    tools: [],
    errorHistory: [],
    createdAt: now,
    updatedAt: now,
  };
  list.push(created);
  writeConnections(list);
  return toSummary(created);
}

/**
 * Batch imports one or multiple servers from a standard {"mcpServers": {...}} JSON string.
 * Never marks servers as connected on import.
 */
export function importMcpConfigBatch(
  rawJson: string,
  fallbackName?: string
): { imported: McpConnectionSummary[]; updatedCount: number; createdCount: number } {
  const entries = parseAndValidateMcpConfigBatch(rawJson, fallbackName);
  const list = readConnections();
  const now = new Date().toISOString();
  const imported: McpConnectionSummary[] = [];
  let updatedCount = 0;
  let createdCount = 0;

  for (const validated of entries) {
    const hasSecrets =
      Object.keys(validated.env).length > 0 || Object.keys(validated.headers).length > 0;
    const existingIdx = list.findIndex((c) => c.name.toLowerCase() === validated.name.toLowerCase());
    if (existingIdx !== -1) {
      const prev = list[existingIdx];
      disconnectMcpConnection(prev.id);
      const updated: StoredMcpConnection = {
        ...prev,
        name: validated.name,
        transport: validated.transport,
        command: validated.command,
        args: validated.args,
        cwd: validated.cwd,
        url: validated.url,
        encryptedEnv:
          Object.keys(validated.env).length > 0 ? encryptJson(validated.env) : prev.encryptedEnv,
        encryptedHeaders:
          Object.keys(validated.headers).length > 0
            ? encryptJson(validated.headers)
            : prev.encryptedHeaders,
        hasSecrets: hasSecrets || prev.hasSecrets,
        lastError: undefined,
        updatedAt: now,
      };
      list[existingIdx] = updated;
      imported.push(toSummary(updated));
      updatedCount++;
    } else {
      const created: StoredMcpConnection = {
        id: `mcp-${crypto.randomBytes(6).toString('hex')}`,
        name: validated.name,
        transport: validated.transport,
        command: validated.command,
        args: validated.args,
        cwd: validated.cwd,
        url: validated.url,
        encryptedEnv: Object.keys(validated.env).length > 0 ? encryptJson(validated.env) : undefined,
        encryptedHeaders:
          Object.keys(validated.headers).length > 0 ? encryptJson(validated.headers) : undefined,
        hasSecrets,
        approvedTools: [],
        tools: [],
        errorHistory: [],
        createdAt: now,
        updatedAt: now,
      };
      list.push(created);
      imported.push(toSummary(created));
      createdCount++;
    }
  }

  writeConnections(list);
  return { imported, updatedCount, createdCount };
}

export function deleteMcpConnection(id: string): boolean {
  disconnectMcpConnection(id);
  const list = readConnections();
  const next = list.filter((c) => c.id !== id);
  if (next.length === list.length) return false;
  writeConnections(next);
  return true;
}

export function setMcpToolApproval(
  id: string,
  toolName: string,
  approved: boolean
): McpConnectionSummary {
  const list = readConnections();
  const conn = list.find((c) => c.id === id);
  if (!conn) throw new Error('Conexão MCP não encontrada.');
  const set = new Set(conn.approvedTools || []);
  if (approved) set.add(toolName);
  else set.delete(toolName);
  conn.approvedTools = Array.from(set);
  conn.updatedAt = new Date().toISOString();
  writeConnections(list);
  return toSummary(conn);
}

async function sendRpcHttp(
  url: string,
  headers: Record<string, string>,
  method: string,
  params: Record<string, any> = {},
  id?: number
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const body: Record<string, any> = { jsonrpc: '2.0', method, params };
    if (id !== undefined) body.id = id;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Servidor MCP HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const raw = await res.text();
      const lines = raw.split(/\r?\n/).filter((l) => l.startsWith('data:'));
      for (const line of lines.reverse()) {
        try {
          const parsed = JSON.parse(line.slice(5).trim());
          if (parsed?.error) throw new Error(parsed.error.message || 'Erro JSON-RPC MCP.');
          if ('result' in parsed) return parsed.result;
        } catch {
          // Continue
        }
      }
      return {};
    }
    if (id === undefined) return {};
    const parsed: any = await res.json();
    if (parsed?.error) throw new Error(parsed.error.message || 'Erro JSON-RPC MCP.');
    return parsed?.result ?? {};
  } finally {
    clearTimeout(timer);
  }
}

function sendRpcStdio(
  session: ActiveMcpSession,
  method: string,
  params: Record<string, any> = {},
  expectResponse = true
): Promise<any> {
  if (!session.proc || !session.proc.stdin || session.proc.killed) {
    return Promise.reject(new Error('Processo do servidor MCP não está ativo.'));
  }
  if (!expectResponse) {
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    session.proc.stdin.write(payload);
    return Promise.resolve({});
  }
  const id = session.nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      session.pending.delete(id);
      reject(new Error(`Timeout aguardando resposta MCP para "${method}".`));
    }, 15_000);
    session.pending.set(id, { resolve, reject, timer });
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    session.proc!.stdin!.write(payload, (err) => {
      if (err) {
        clearTimeout(timer);
        session.pending.delete(id);
        reject(new Error(`Falha ao escrever no servidor MCP: ${err.message}`));
      }
    });
  });
}

export function disconnectMcpConnection(id: string): McpConnectionSummary | null {
  const session = activeSessions.get(id);
  if (session) {
    for (const p of session.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Conexão MCP encerrada.'));
    }
    session.pending.clear();
    if (session.proc && !session.proc.killed) {
      try {
        session.proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    activeSessions.delete(id);
  }
  const conn = readConnections().find((c) => c.id === id);
  return conn ? toSummary(conn) : null;
}

export function disconnectAllMcp(): void {
  for (const id of Array.from(activeSessions.keys())) {
    disconnectMcpConnection(id);
  }
}

export async function connectMcpConnection(id: string): Promise<McpConnectionSummary> {
  const list = readConnections();
  const conn = list.find((c) => c.id === id);
  if (!conn) throw new Error('Conexão MCP não encontrada.');

  disconnectMcpConnection(id);

  try {
    let tools: McpToolRecord[] = [];
    if (conn.transport === 'http') {
      const headers = decryptJson(conn.encryptedHeaders);
      const url = validateSafeMcpUrl(conn.url || '');
      await sendRpcHttp(
        url,
        headers,
        'initialize',
        {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'tropa-ai', version: '4.3.0' },
        },
        1
      );
      await sendRpcHttp(url, headers, 'notifications/initialized', {}).catch(() => {});
      const toolResult = await sendRpcHttp(url, headers, 'tools/list', {}, 2);
      const rawTools = Array.isArray(toolResult?.tools) ? toolResult.tools : [];
      tools = rawTools
        .slice(0, 120)
        .map((t: any) => ({
          name: String(t.name || ''),
          description: String(t.description || '').slice(0, 400),
          inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
        }))
        .filter((t: McpToolRecord) => t.name.length > 0);

      activeSessions.set(id, {
        id,
        transport: 'http',
        url,
        headers,
        nextId: 3,
        buffer: '',
        pending: new Map(),
      });
    } else {
      const envSecrets = decryptJson(conn.encryptedEnv);
      const command = validateSafeCommand(conn.command || '', conn.args || []);
      const rawArgs = validateSafeArgs(conn.args || []);
      const base = path.basename(command).toLowerCase();

      let spawnCmd = expandWindowsEnvVars(command, envSecrets);
      let spawnArgs = rawArgs.map((a) => expandWindowsEnvVars(a, envSecrets));
      let spawnCwd = conn.cwd ? expandWindowsEnvVars(conn.cwd, envSecrets) : undefined;

      if (base === 'cmd' || base === 'cmd.exe') {
        const resolved = resolveCmdWrapperSafely(command, rawArgs, envSecrets);
        spawnCwd = resolved.cwd || spawnCwd;

        if (process.platform !== 'win32') {
          throw new Error(
            `Este servidor MCP usa launcher Windows ("${resolved.executable}"). O aplicativo precisa estar rodando no Windows com o software instalado (caminho expandido: ${resolved.executable}${spawnCwd ? `, pasta: ${spawnCwd}` : ''}).`
          );
        }

        if (!fs.existsSync(resolved.executable)) {
          throw new Error(
            `Launcher não encontrado no Windows: "${resolved.executable}". Verifique se o aplicativo (ex.: Roblox Studio) está instalado e se mcp.bat existe nesta pasta.`
          );
        }

        // Safely invoke cmd.exe with shell: false and explicit arguments array
        spawnCmd = 'cmd.exe';
        spawnArgs = ['/d', '/s', '/c', resolved.executable, ...resolved.args];
      } else if (spawnCwd && !fs.existsSync(spawnCwd)) {
        throw new Error(`Diretório "cwd" não encontrado: "${spawnCwd}".`);
      }

      const proc = spawn(spawnCmd, spawnArgs, {
        cwd: spawnCwd || undefined,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
        env: { ...process.env, ...envSecrets },
      });

      const session: ActiveMcpSession = {
        id,
        transport: 'stdio',
        proc,
        nextId: 1,
        buffer: '',
        pending: new Map(),
      };

      let stderrTail = '';
      proc.stderr?.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-800);
      });

      proc.stdout?.on('data', (chunk) => {
        session.buffer += chunk.toString('utf8');
        const lines = session.buffer.split(/\r?\n/);
        session.buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (typeof msg?.id === 'number' && session.pending.has(msg.id)) {
              const pending = session.pending.get(msg.id)!;
              clearTimeout(pending.timer);
              session.pending.delete(msg.id);
              if (msg.error) {
                pending.reject(new Error(msg.error.message || 'Erro retornado pelo servidor MCP.'));
              } else {
                pending.resolve(msg.result ?? {});
              }
            }
          } catch {
            // Ignore non-JSON log lines
          }
        }
      });

      proc.on('error', (err) => {
        const msg = `Falha ao iniciar "${spawnCmd}": ${err.message}`;
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(msg));
        }
        session.pending.clear();
        activeSessions.delete(id);
        recordConnectionError(id, msg, 'spawn_error');
      });

      proc.on('close', (code) => {
        const msg = `Processo MCP encerrado (código ${code ?? 'desconhecido'}).${stderrTail ? ` Detalhe: ${stderrTail.trim()}` : ''}`;
        const hadPending = session.pending.size > 0;
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(msg));
        }
        session.pending.clear();
        const wasActive = activeSessions.delete(id);
        if (hadPending || (wasActive && code !== 0)) {
          recordConnectionError(id, msg, 'process_exit');
        }
      });

      activeSessions.set(id, session);

      try {
        await sendRpcStdio(session, 'initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'tropa-ai', version: '4.3.0' },
        });
        await sendRpcStdio(session, 'notifications/initialized', {}, false);
        const toolResult = await sendRpcStdio(session, 'tools/list', {});
        const rawTools = Array.isArray(toolResult?.tools) ? toolResult.tools : [];
        tools = rawTools
          .slice(0, 120)
          .map((t: any) => ({
            name: String(t.name || ''),
            description: String(t.description || '').slice(0, 400),
            inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
          }))
          .filter((t: McpToolRecord) => t.name.length > 0);
      } catch (rpcErr) {
        disconnectMcpConnection(id);
        throw rpcErr;
      }
    }

    const latestList = readConnections();
    const target = latestList.find((c) => c.id === id);
    if (!target) throw new Error('Conexão removida durante a inicialização.');
    target.tools = tools;
    target.lastError = undefined;
    target.lastTestedAt = new Date().toISOString();
    target.updatedAt = target.lastTestedAt;
    writeConnections(latestList);
    return toSummary(target);
  } catch (err: any) {
    const message = String(err?.message || 'Falha ao conectar ao servidor MCP.').slice(0, 420);
    recordConnectionError(id, message, 'connect');
    throw new Error(message);
  }
}

export async function reconnectMcpConnection(id: string): Promise<McpConnectionSummary> {
  disconnectMcpConnection(id);
  return connectMcpConnection(id);
}

export async function callAuthorizedMcpTool(params: {
  connectionId: string;
  toolName: string;
  args: Record<string, any>;
}): Promise<{ ok: boolean; result?: any; text?: string; error?: string }> {
  const list = readConnections();
  const conn = list.find((c) => c.id === params.connectionId);
  if (!conn) return { ok: false, error: 'Conexão MCP não encontrada.' };
  if (!(conn.approvedTools || []).includes(params.toolName)) {
    return {
      ok: false,
      error: `A ferramenta MCP "${params.toolName}" não está autorizada. Autorize-a em Settings → MCP Connections.`,
    };
  }
  const session = activeSessions.get(params.connectionId);
  if (!session) {
    return {
      ok: false,
      error: `A conexão MCP "${conn.name}" está desconectada. Clique em Connect/Reconnect em Settings → MCP Connections.`,
    };
  }
  try {
    const raw =
      session.transport === 'http'
        ? await sendRpcHttp(
            session.url!,
            session.headers || {},
            'tools/call',
            { name: params.toolName, arguments: params.args || {} },
            session.nextId++
          )
        : await sendRpcStdio(session, 'tools/call', {
            name: params.toolName,
            arguments: params.args || {},
          });
    const textParts: string[] = [];
    if (Array.isArray(raw?.content)) {
      for (const c of raw.content) {
        if (typeof c?.text === 'string') textParts.push(c.text);
      }
    }
    const text = textParts.join('\n').trim() || JSON.stringify(raw).slice(0, 1400);
    if (raw?.isError) {
      recordConnectionError(params.connectionId, `Erro na ferramenta ${params.toolName}: ${text.slice(0, 260)}`, 'tool_call');
    }
    return {
      ok: !raw?.isError,
      result: raw,
      text,
      error: raw?.isError ? text || 'Erro ao executar ferramenta MCP.' : undefined,
    };
  } catch (err: any) {
    const msg = String(err?.message || 'Erro ao chamar ferramenta MCP.');
    recordConnectionError(params.connectionId, msg, 'tool_call');
    return { ok: false, error: msg };
  }
}

export function getAuthorizedMcpToolsForAgent(): Array<{
  connectionId: string;
  connectionName: string;
  toolName: string;
  description: string;
  connected: boolean;
}> {
  const out: Array<{
    connectionId: string;
    connectionName: string;
    toolName: string;
    description: string;
    connected: boolean;
  }> = [];
  for (const conn of readConnections()) {
    const approved = new Set(conn.approvedTools || []);
    const connected = activeSessions.has(conn.id);
    for (const tool of conn.tools || []) {
      if (approved.has(tool.name)) {
        out.push({
          connectionId: conn.id,
          connectionName: conn.name,
          toolName: tool.name,
          description: tool.description,
          connected,
        });
      }
    }
  }
  return out;
}
