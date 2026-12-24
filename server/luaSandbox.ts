import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { analyzeLuaOrLuau } from './luaAnalyzer.ts';
import type { ModSecurityLimits } from './modStore.ts';

const require = createRequire(import.meta.url);

export interface SandboxRunResult {
  ok: boolean;
  runId: string;
  status: 'completed' | 'error' | 'timeout' | 'canceled' | 'blocked_roblox_api' | 'blocked_disabled';
  stdout: string[];
  error?: string;
  durationMs: number;
  instructionsUsed?: number;
  truncated?: boolean;
  environment: 'fengari_lua_5_3_sandbox';
  limits: ModSecurityLimits;
}

const activeWorkers = new Map<string, Worker>();

export function cancelSandboxRun(runId: string): boolean {
  const worker = activeWorkers.get(runId);
  if (!worker) return false;
  activeWorkers.delete(runId);
  void worker.terminate();
  return true;
}

const WORKER_SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads');
const fengari = require(workerData.fengariPath);
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

const { code, maxInstructions, maxOutputLines } = workerData;
const stdout = [];
let truncated = false;
let instructionsUsed = 0;

function pushLine(line) {
  if (stdout.length >= maxOutputLines) {
    truncated = true;
    return;
  }
  const safe = String(line).slice(0, 4000);
  stdout.push(safe);
}

const L = lauxlib.luaL_newstate();
if (!L) {
  parentPort.postMessage({ status: 'error', stdout, error: 'Falha ao inicializar VM Lua isolada.' });
  process.exit(0);
}

// Open ONLY strictly safe Lua standard libraries — NO io, NO os, NO package/require, NO debug!
lauxlib.luaL_requiref(L, to_luastring('_G'), lualib.luaopen_base, 1);
lua.lua_pop(L, 1);
lauxlib.luaL_requiref(L, to_luastring('table'), lualib.luaopen_table, 1);
lua.lua_pop(L, 1);
lauxlib.luaL_requiref(L, to_luastring('string'), lualib.luaopen_string, 1);
lua.lua_pop(L, 1);
lauxlib.luaL_requiref(L, to_luastring('math'), lualib.luaopen_math, 1);
lua.lua_pop(L, 1);
lauxlib.luaL_requiref(L, to_luastring('utf8'), lualib.luaopen_utf8, 1);
lua.lua_pop(L, 1);

// Remove unsafe base functions (filesystem/dynamic code loading/GC abuse)
const blockedGlobals = ['dofile', 'loadfile', 'load', 'loadstring', 'require', 'module', 'collectgarbage', 'io', 'os', 'debug', 'package'];
for (const name of blockedGlobals) {
  lua.lua_pushnil(L);
  lua.lua_setglobal(L, to_luastring(name));
}

// Override print() & warn() to capture structured output cleanly
const captureFn = (prefix) => (state) => {
  const nargs = lua.lua_gettop(state);
  const parts = [];
  for (let i = 1; i <= nargs; i++) {
    lauxlib.luaL_tolstring(state, i);
    const s = lua.lua_tolstring(state, -1);
    parts.push(s ? to_jsstring(s) : 'nil');
    lua.lua_pop(state, 1);
  }
  pushLine(prefix + parts.join('\\t'));
  return 0;
};

lua.lua_pushjsfunction(L, captureFn(''));
lua.lua_setglobal(L, to_luastring('print'));
lua.lua_pushjsfunction(L, captureFn('[warn] '));
lua.lua_setglobal(L, to_luastring('warn'));

// Provide lightweight Roblox-compatible typeof() helper for pure Lua scripts
lua.lua_pushjsfunction(L, (state) => {
  const t = lua.lua_type(state, 1);
  lua.lua_pushstring(state, lua.lua_typename(state, t));
  return 1;
});
lua.lua_setglobal(L, to_luastring('typeof'));

// Real VM instruction-count hook to stop infinite loops deterministically!
const step = 1000;
lua.lua_sethook(L, (state) => {
  instructionsUsed += step;
  if (instructionsUsed >= maxInstructions) {
    lauxlib.luaL_error(state, to_luastring('LIMITE_INSTRUCOES: execução interrompida (possível loop infinito ou script pesado).'));
  }
}, lua.LUA_MASKCOUNT, step);

const loadStatus = lauxlib.luaL_loadbuffer(L, to_luastring(code), null, to_luastring('script.lua'));
if (loadStatus !== lua.LUA_OK) {
  const errBytes = lua.lua_tolstring(L, -1);
  const msg = errBytes ? to_jsstring(errBytes) : 'Erro de sintaxe ao carregar script na VM Lua.';
  parentPort.postMessage({ status: 'error', stdout, truncated, instructionsUsed, error: msg });
  process.exit(0);
}

const runStatus = lua.lua_pcall(L, 0, 0, 0);
if (runStatus !== lua.LUA_OK) {
  const errBytes = lua.lua_tolstring(L, -1);
  const msg = errBytes ? to_jsstring(errBytes) : 'Erro em tempo de execução no sandbox Lua.';
  const isLimit = msg.includes('LIMITE_INSTRUCOES');
  parentPort.postMessage({
    status: isLimit ? 'timeout' : 'error',
    stdout,
    truncated,
    instructionsUsed,
    error: msg,
  });
  process.exit(0);
}

parentPort.postMessage({ status: 'completed', stdout, truncated, instructionsUsed });
`;

export async function runLuaInSandbox(params: {
  code: string;
  limits: ModSecurityLimits;
  runId?: string;
}): Promise<SandboxRunResult> {
  const runId = params.runId || `run-${crypto.randomBytes(6).toString('hex')}`;
  const startedAt = Date.now();
  const limits = params.limits;

  if (!limits.allowSandboxRun) {
    return {
      ok: false,
      runId,
      status: 'blocked_disabled',
      stdout: [],
      error: 'A execução no sandbox está desativada nas configurações de segurança do MOD.',
      durationMs: Date.now() - startedAt,
      environment: 'fengari_lua_5_3_sandbox',
      limits,
    };
  }

  // Honest pre-check: NEVER simulate Roblox API execution or silently pass invalid code
  const analysis = analyzeLuaOrLuau(params.code);
  if (!analysis.canRunInSandbox) {
    return {
      ok: false,
      runId,
      status: analysis.robloxApisUsed.length > 0 || analysis.detectedLanguage === 'luau'
        ? 'blocked_roblox_api'
        : 'error',
      stdout: [],
      error: analysis.sandboxReason,
      durationMs: Date.now() - startedAt,
      environment: 'fengari_lua_5_3_sandbox',
      limits,
    };
  }

  let fengariPath = 'fengari';
  try {
    fengariPath = require.resolve('fengari');
  } catch {
    return {
      ok: false,
      runId,
      status: 'error',
      stdout: [],
      error: 'Runtime Lua isolado (fengari) não está disponível neste ambiente.',
      durationMs: Date.now() - startedAt,
      environment: 'fengari_lua_5_3_sandbox',
      limits,
    };
  }

  return new Promise<SandboxRunResult>((resolve) => {
    let settled = false;
    const worker = new Worker(WORKER_SCRIPT, {
      eval: true,
      workerData: {
        fengariPath,
        code: params.code,
        maxInstructions: limits.maxInstructions,
        maxOutputLines: limits.maxOutputLines,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: Math.max(32, Math.min(256, limits.maxMemoryMb)),
        maxYoungGenerationSizeMb: 32,
      },
    });
    activeWorkers.set(runId, worker);

    const finish = (result: Omit<SandboxRunResult, 'runId' | 'durationMs' | 'environment' | 'limits'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeWorkers.delete(runId);
      resolve({
        ...result,
        runId,
        durationMs: Date.now() - startedAt,
        environment: 'fengari_lua_5_3_sandbox',
        limits,
      });
    };

    const timer = setTimeout(() => {
      void worker.terminate();
      finish({
        ok: false,
        status: 'timeout',
        stdout: [],
        error: `Tempo limite excedido (${limits.timeoutMs} ms). Execução encerrada com segurança.`,
      });
    }, limits.timeoutMs);

    worker.once('message', (msg: any) => {
      const status = msg?.status === 'completed' ? 'completed' : msg?.status === 'timeout' ? 'timeout' : 'error';
      finish({
        ok: status === 'completed',
        status,
        stdout: Array.isArray(msg?.stdout) ? msg.stdout : [],
        truncated: Boolean(msg?.truncated),
        instructionsUsed: typeof msg?.instructionsUsed === 'number' ? msg.instructionsUsed : undefined,
        error: msg?.error ? String(msg.error) : undefined,
      });
    });

    worker.once('error', (err: any) => {
      finish({
        ok: false,
        status: 'error',
        stdout: [],
        error: err?.message || 'O worker do sandbox encontrou um erro (possível excesso de memória).',
      });
    });

    worker.once('exit', (code) => {
      if (!settled) {
        finish({
          ok: false,
          status: code === 0 ? 'error' : 'canceled',
          stdout: [],
          error: code === 0 ? 'Execução encerrada sem retorno.' : 'Execução cancelada ou interrompida por limite de recursos.',
        });
      }
    });
  });
}
