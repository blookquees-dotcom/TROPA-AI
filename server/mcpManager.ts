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
  url?: string;
  encryptedEnv?: EncryptedSecretBlob;
  encryptedHeaders?: EncryptedSecretBlob;
  hasSecrets: boolean;
  approvedTools: string[];
  tools: McpToolRecord[];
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
  url?: string;
  hasSecrets: boolean;
  connected: boolean;
  status: 'disconnected' | 'connected' | 'error';
  lastError?: string;
  lastTestedAt?: string;
  tools: Array<McpToolRecord & { approved: boolean }>;
  rawConfigPreview: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_MCP_FILE = path.join(os.tmpdir(), 'tropa-ai-mcp-connections.json');
const BLOCKED_META_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);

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
  fs.writeFileSync(fp, JSON.stringify({ version: 1, connections: list }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function validateSafeCommand(cmd: string): string {
  const clean = String(cmd || '').trim();
  if (!clean) {
    throw new Error('O campo "command" está vazio na configuração MCP.');
  }
  if (clean.length > 260) {
    throw new Error('O campo "command" excede o tamanho máximo permitido.');
  }
  // Reject shell metacharacters, command chaining, or newline injection
  if (/[;&|`$<>()\r\n]/.test(clean)) {
    throw new Error(
      'Comando MCP inválido: caracteres especiais de shell (;, &, |, `, $, <, >) não são permitidos.'
    );
  }
  // Reject direct shell interpreters wrapping arbitrary script strings unless explicitly disallowed
  const base = path.basename(clean).toLowerCase();
  if (['cmd', 'cmd.exe', 'sh', 'bash', 'zsh', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'].includes(base)) {
    throw new Error(
      `Por segurança, o comando "${base}" não é aceito diretamente como servidor MCP. Informe o executável real do servidor (ex.: node, npx, python, uvx ou caminho .exe).`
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

export function parseAndValidateMcpConfig(nameInput: string, rawJson: string): {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env: Record<string, string>;
  headers: Record<string, string>;
} {
  let parsed: any;
  try {
    parsed = JSON.parse(String(rawJson || ''));
  } catch (err: any) {
    throw new Error(`JSON de configuração MCP inválido: ${err?.message || 'erro de sintaxe'}.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('A configuração MCP deve ser um objeto JSON.');
  }

  let serverDef = parsed;
  let inferredName = String(nameInput || '').trim();

  // Support standard {"mcpServers": {"my-server": {...}}} JSON format
  if (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)) {
    const keys = Object.keys(parsed.mcpServers);
    if (keys.length === 0) {
      throw new Error('O objeto "mcpServers" está vazio.');
    }
    const pickedKey = keys[0];
    if (!inferredName) inferredName = pickedKey;
    serverDef = parsed.mcpServers[pickedKey];
  }

  if (!serverDef || typeof serverDef !== 'object' || Array.isArray(serverDef)) {
    throw new Error('Definição do servidor MCP inválida.');
  }

  if (!inferredName) {
    throw new Error('Informe um nome para esta conexão MCP.');
  }
  inferredName = inferredName.slice(0, 64);

  const hasUrl = typeof serverDef.url === 'string' && serverDef.url.trim().length > 0;
  const hasCommand = typeof serverDef.command === 'string' && serverDef.command.trim().length > 0;

  if (hasUrl && !hasCommand) {
    const url = validateSafeMcpUrl(serverDef.url);
    const headers = sanitizeStringMap(serverDef.headers, 'headers');
    return { name: inferredName, transport: 'http', url, env: {}, headers };
  }

  if (hasCommand) {
    const command = validateSafeCommand(serverDef.command);
    const args = validateSafeArgs(serverDef.args);
    const env = sanitizeStringMap(serverDef.env, 'env');
    return { name: inferredName, transport: 'stdio', command, args, env, headers: {} };
  }

  throw new Error(
    'Configuração MCP incompleta. Informe "command" (para servidor stdio local) ou "url" (para servidor HTTP/SSE).'
  );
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
          ...(conn.encryptedEnv ? { env: '/* protegido no cofre */' } : {}),
        };

  return {
    id: conn.id,
    name: conn.name,
    transport: conn.transport,
    command: conn.command,
    args: conn.args,
    url: conn.url,
    hasSecrets: conn.hasSecrets,
    connected,
    status: connected ? 'connected' : conn.lastError ? 'error' : 'disconnected',
    lastError: conn.lastError,
    lastTestedAt: conn.lastTestedAt,
    tools: (conn.tools || []).map((t) => ({
      ...t,
      approved: approvedSet.has(t.name),
    })),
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
    url: validated.url,
    encryptedEnv: Object.keys(validated.env).length > 0 ? encryptJson(validated.env) : undefined,
    encryptedHeaders:
      Object.keys(validated.headers).length > 0 ? encryptJson(validated.headers) : undefined,
    hasSecrets,
    approvedTools: [],
    tools: [],
    createdAt: now,
    updatedAt: now,
  };
  list.push(created);
  writeConnections(list);
  return toSummary(created);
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
    }, 12_000);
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
          clientInfo: { name: 'tropa-ai', version: '4.2.0' },
        },
        1
      );
      await sendRpcHttp(url, headers, 'notifications/initialized', {}).catch(() => {});
      const toolResult = await sendRpcHttp(url, headers, 'tools/list', {}, 2);
      const rawTools = Array.isArray(toolResult?.tools) ? toolResult.tools : [];
      tools = rawTools.slice(0, 100).map((t: any) => ({
        name: String(t.name || ''),
        description: String(t.description || '').slice(0, 400),
        inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
      })).filter((t: McpToolRecord) => t.name.length > 0);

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
      const command = validateSafeCommand(conn.command || '');
      const args = validateSafeArgs(conn.args || []);
      const envSecrets = decryptJson(conn.encryptedEnv);

      // Explicitly never pass shell: true
      const proc = spawn(command, args, {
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
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-600);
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
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(`Falha ao iniciar "${command}": ${err.message}`));
        }
        session.pending.clear();
        activeSessions.delete(id);
      });

      proc.on('close', (code) => {
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(
            new Error(
              `Servidor MCP encerrado (código ${code}).${stderrTail ? ` Detalhe: ${stderrTail.trim()}` : ''}`
            )
          );
        }
        session.pending.clear();
        activeSessions.delete(id);
      });

      activeSessions.set(id, session);

      try {
        await sendRpcStdio(session, 'initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'tropa-ai', version: '4.2.0' },
        });
        await sendRpcStdio(session, 'notifications/initialized', {}, false);
        const toolResult = await sendRpcStdio(session, 'tools/list', {});
        const rawTools = Array.isArray(toolResult?.tools) ? toolResult.tools : [];
        tools = rawTools.slice(0, 100).map((t: any) => ({
          name: String(t.name || ''),
          description: String(t.description || '').slice(0, 400),
          inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
        })).filter((t: McpToolRecord) => t.name.length > 0);
      } catch (rpcErr) {
        disconnectMcpConnection(id);
        throw rpcErr;
      }
    }

    conn.tools = tools;
    conn.lastError = undefined;
    conn.lastTestedAt = new Date().toISOString();
    conn.updatedAt = conn.lastTestedAt;
    writeConnections(list);
    return toSummary(conn);
  } catch (err: any) {
    conn.lastError = String(err?.message || 'Falha ao conectar ao servidor MCP.').slice(0, 400);
    conn.lastTestedAt = new Date().toISOString();
    conn.updatedAt = conn.lastTestedAt;
    writeConnections(list);
    throw new Error(conn.lastError);
  }
}

export async function callAuthorizedMcpTool(params: {
  connectionId: string;
  toolName: string;
  args: Record<string, any>;
}): Promise<{ ok: boolean; result?: any; text?: string; error?: string }> {
  const list = readConnections();
  const conn = list.find((c) => c.id === params.connectionId);
  if (!conn) {
    return { ok: false, error: 'Conexão MCP não encontrada.' };
  }
  if (!(conn.approvedTools || []).includes(params.toolName)) {
    return {
      ok: false,
      error: `A ferramenta MCP "${params.toolName}" não está autorizada. Autorize-a em Configurações → MCP Connections.`,
    };
  }
  const session = activeSessions.get(params.connectionId);
  if (!session) {
    return {
      ok: false,
      error: `A conexão MCP "${conn.name}" está desconectada. Clique em Connect em Configurações → MCP Connections.`,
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
    return {
      ok: !raw?.isError,
      result: raw,
      text: textParts.join('\n').trim() || JSON.stringify(raw).slice(0, 1200),
      error: raw?.isError ? textParts.join('\n') || 'Erro ao executar ferramenta MCP.' : undefined,
    };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Erro ao chamar ferramenta MCP.') };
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
