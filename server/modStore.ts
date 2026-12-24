import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getModDataDir } from './appPaths.ts';

export type ModScriptLanguage = 'lua' | 'luau' | 'roblox_luau';

export interface ModSecurityLimits {
  timeoutMs: number;
  maxInstructions: number;
  maxMemoryMb: number;
  maxOutputLines: number;
  allowSandboxRun: boolean;
}

export interface ModEditorPrefs {
  theme: 'obsidian' | 'midnight' | 'crimson';
  fontSize: number;
  tabSize: number;
  useSpaces: boolean;
  wordWrap: boolean;
  autoAnalyze: boolean;
  security: ModSecurityLimits;
}

export interface ModScriptRecord {
  id: string;
  projectId: string;
  name: string;
  relativePath: string;
  language: ModScriptLanguage;
  updatedAt: string;
  createdAt: string;
  sizeBytes: number;
}

export interface ModProjectRecord {
  id: string;
  name: string;
  description: string;
  studioPlacePath?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModAnalysisHistoryEntry {
  id: string;
  scriptId?: string;
  scriptName: string;
  language: ModScriptLanguage;
  status: 'valid' | 'warnings' | 'errors' | 'inconclusive';
  errorCount: number;
  warningCount: number;
  robloxApiCount: number;
  unknownApiCount: number;
  securityNoticeCount: number;
  summary: string;
  analyzedAt: string;
}

const DEFAULT_PREFS: ModEditorPrefs = {
  theme: 'obsidian',
  fontSize: 13,
  tabSize: 2,
  useSpaces: true,
  wordWrap: false,
  autoAnalyze: true,
  security: {
    timeoutMs: 2000,
    maxInstructions: 250_000,
    maxMemoryMb: 64,
    maxOutputLines: 200,
    allowSandboxRun: true,
  },
};

function modFile(name: string): string {
  return path.join(getModDataDir(), name);
}

function scriptsRoot(): string {
  const dir = path.join(getModDataDir(), 'scripts');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function safeName(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._\-\s]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/\.{2,}/g, '.')
    .slice(0, 64);
  return cleaned || fallback;
}

function resolveInsideScripts(relativePath: string): string {
  const root = path.resolve(scriptsRoot());
  const normalized = String(relativePath || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(root, normalized);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('Caminho de script inválido ou fora da pasta MOD.');
  }
  return resolved;
}

export function getModPrefs(): ModEditorPrefs {
  const stored = readJson<Partial<ModEditorPrefs>>(modFile('prefs.json'), {});
  return {
    theme:
      stored.theme === 'midnight' || stored.theme === 'crimson' ? stored.theme : 'obsidian',
    fontSize: clampInt(stored.fontSize, 11, 22, DEFAULT_PREFS.fontSize),
    tabSize: clampInt(stored.tabSize, 2, 8, DEFAULT_PREFS.tabSize),
    useSpaces: typeof stored.useSpaces === 'boolean' ? stored.useSpaces : DEFAULT_PREFS.useSpaces,
    wordWrap: typeof stored.wordWrap === 'boolean' ? stored.wordWrap : DEFAULT_PREFS.wordWrap,
    autoAnalyze:
      typeof stored.autoAnalyze === 'boolean' ? stored.autoAnalyze : DEFAULT_PREFS.autoAnalyze,
    security: {
      timeoutMs: clampInt(stored.security?.timeoutMs, 250, 10_000, DEFAULT_PREFS.security.timeoutMs),
      maxInstructions: clampInt(
        stored.security?.maxInstructions,
        10_000,
        5_000_000,
        DEFAULT_PREFS.security.maxInstructions
      ),
      maxMemoryMb: clampInt(stored.security?.maxMemoryMb, 32, 256, DEFAULT_PREFS.security.maxMemoryMb),
      maxOutputLines: clampInt(
        stored.security?.maxOutputLines,
        20,
        1000,
        DEFAULT_PREFS.security.maxOutputLines
      ),
      allowSandboxRun:
        typeof stored.security?.allowSandboxRun === 'boolean'
          ? stored.security.allowSandboxRun
          : DEFAULT_PREFS.security.allowSandboxRun,
    },
  };
}

export function saveModPrefs(patch: Partial<ModEditorPrefs>): ModEditorPrefs {
  const current = getModPrefs();
  const next: ModEditorPrefs = {
    theme: patch.theme === 'midnight' || patch.theme === 'crimson' || patch.theme === 'obsidian'
      ? patch.theme
      : current.theme,
    fontSize: clampInt(patch.fontSize, 11, 22, current.fontSize),
    tabSize: clampInt(patch.tabSize, 2, 8, current.tabSize),
    useSpaces: typeof patch.useSpaces === 'boolean' ? patch.useSpaces : current.useSpaces,
    wordWrap: typeof patch.wordWrap === 'boolean' ? patch.wordWrap : current.wordWrap,
    autoAnalyze: typeof patch.autoAnalyze === 'boolean' ? patch.autoAnalyze : current.autoAnalyze,
    security: {
      timeoutMs: clampInt(patch.security?.timeoutMs, 250, 10_000, current.security.timeoutMs),
      maxInstructions: clampInt(
        patch.security?.maxInstructions,
        10_000,
        5_000_000,
        current.security.maxInstructions
      ),
      maxMemoryMb: clampInt(patch.security?.maxMemoryMb, 32, 256, current.security.maxMemoryMb),
      maxOutputLines: clampInt(
        patch.security?.maxOutputLines,
        20,
        1000,
        current.security.maxOutputLines
      ),
      allowSandboxRun:
        typeof patch.security?.allowSandboxRun === 'boolean'
          ? patch.security.allowSandboxRun
          : current.security.allowSandboxRun,
    },
  };
  writeJson(modFile('prefs.json'), next);
  return next;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

interface ProjectsBlob {
  projects: ModProjectRecord[];
  scripts: ModScriptRecord[];
}

function loadBlob(): ProjectsBlob {
  const blob = readJson<ProjectsBlob>(modFile('projects.json'), { projects: [], scripts: [] });
  if (!Array.isArray(blob.projects)) blob.projects = [];
  if (!Array.isArray(blob.scripts)) blob.scripts = [];
  if (blob.projects.length === 0) {
    const now = new Date().toISOString();
    const defaultProj: ModProjectRecord = {
      id: 'proj-default',
      name: 'Meu Projeto Roblox',
      description: 'Espaço padrão para scripts Lua e Luau salvos localmente.',
      createdAt: now,
      updatedAt: now,
    };
    blob.projects.push(defaultProj);
    writeJson(modFile('projects.json'), blob);
  }
  return blob;
}

export function listModWorkspace(): {
  dataDir: string;
  projects: ModProjectRecord[];
  scripts: ModScriptRecord[];
  history: ModAnalysisHistoryEntry[];
  prefs: ModEditorPrefs;
} {
  const blob = loadBlob();
  return {
    dataDir: getModDataDir(),
    projects: blob.projects,
    scripts: blob.scripts,
    history: getAnalysisHistory(40),
    prefs: getModPrefs(),
  };
}

export function createModProject(input: {
  name: string;
  description?: string;
  studioPlacePath?: string;
}): ModProjectRecord {
  const blob = loadBlob();
  const now = new Date().toISOString();
  const proj: ModProjectRecord = {
    id: `proj-${crypto.randomBytes(6).toString('hex')}`,
    name: String(input.name || 'Novo Projeto').trim().slice(0, 80) || 'Novo Projeto',
    description: String(input.description || '').trim().slice(0, 240),
    ...(input.studioPlacePath?.trim()
      ? { studioPlacePath: input.studioPlacePath.trim().slice(0, 400) }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
  blob.projects.unshift(proj);
  writeJson(modFile('projects.json'), blob);
  return proj;
}

export function updateModProject(
  projectId: string,
  patch: { name?: string; description?: string; studioPlacePath?: string }
): ModProjectRecord | null {
  const blob = loadBlob();
  const proj = blob.projects.find((p) => p.id === projectId);
  if (!proj) return null;
  if (typeof patch.name === 'string' && patch.name.trim()) proj.name = patch.name.trim().slice(0, 80);
  if (typeof patch.description === 'string') proj.description = patch.description.trim().slice(0, 240);
  if (typeof patch.studioPlacePath === 'string') {
    proj.studioPlacePath = patch.studioPlacePath.trim().slice(0, 400) || undefined;
  }
  proj.updatedAt = new Date().toISOString();
  writeJson(modFile('projects.json'), blob);
  return proj;
}

export function saveModScript(input: {
  id?: string;
  projectId?: string;
  name: string;
  content: string;
  language: ModScriptLanguage;
}): { script: ModScriptRecord; content: string } {
  const blob = loadBlob();
  const now = new Date().toISOString();
  const project =
    blob.projects.find((p) => p.id === input.projectId) || blob.projects[0];
  const ext = input.language === 'lua' ? '.lua' : '.luau';
  const rawName = String(input.name || 'script').trim();
  const baseWithExt = /\.(lua|luau)$/i.test(rawName) ? rawName : `${rawName}${ext}`;
  const cleanFile = safeName(baseWithExt, `script${ext}`);
  const safeContent = String(input.content ?? '');
  if (Buffer.byteLength(safeContent, 'utf8') > 1_000_000) {
    throw new Error('O script excede o limite máximo de 1 MB.');
  }

  let existing = input.id ? blob.scripts.find((s) => s.id === input.id) : undefined;
  const relDir = safeName(project.id, 'proj-default');

  if (existing) {
    const absPath = resolveInsideScripts(existing.relativePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, safeContent, 'utf8');
    existing.name = rawName.slice(0, 80) || existing.name;
    existing.language = input.language;
    existing.updatedAt = now;
    existing.sizeBytes = Buffer.byteLength(safeContent, 'utf8');
    project.updatedAt = now;
    writeJson(modFile('projects.json'), blob);
    return { script: existing, content: safeContent };
  }

  const id = `scr-${crypto.randomBytes(6).toString('hex')}`;
  const relPath = path.join(relDir, `${id}-${cleanFile}`).replace(/\\/g, '/');
  const absPath = resolveInsideScripts(relPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, safeContent, 'utf8');

  const record: ModScriptRecord = {
    id,
    projectId: project.id,
    name: rawName.slice(0, 80) || cleanFile,
    relativePath: relPath,
    language: input.language,
    createdAt: now,
    updatedAt: now,
    sizeBytes: Buffer.byteLength(safeContent, 'utf8'),
  };
  blob.scripts.unshift(record);
  project.updatedAt = now;
  writeJson(modFile('projects.json'), blob);
  return { script: record, content: safeContent };
}

export function readModScript(scriptId: string): { script: ModScriptRecord; content: string } | null {
  const blob = loadBlob();
  const script = blob.scripts.find((s) => s.id === scriptId);
  if (!script) return null;
  const absPath = resolveInsideScripts(script.relativePath);
  if (!fs.existsSync(absPath)) return null;
  const content = fs.readFileSync(absPath, 'utf8');
  return { script, content };
}

export function deleteModScript(scriptId: string): boolean {
  const blob = loadBlob();
  const idx = blob.scripts.findIndex((s) => s.id === scriptId);
  if (idx === -1) return false;
  const [removed] = blob.scripts.splice(idx, 1);
  try {
    const absPath = resolveInsideScripts(removed.relativePath);
    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
  } catch {
    // Ignore missing file on disk
  }
  writeJson(modFile('projects.json'), blob);
  return true;
}

export function getAnalysisHistory(limit = 40): ModAnalysisHistoryEntry[] {
  const list = readJson<ModAnalysisHistoryEntry[]>(modFile('analysis-history.json'), []);
  return Array.isArray(list) ? list.slice(0, Math.max(1, Math.min(100, limit))) : [];
}

export function appendAnalysisHistory(entry: Omit<ModAnalysisHistoryEntry, 'id' | 'analyzedAt'>): ModAnalysisHistoryEntry {
  const full: ModAnalysisHistoryEntry = {
    ...entry,
    id: `an-${crypto.randomBytes(5).toString('hex')}`,
    analyzedAt: new Date().toISOString(),
  };
  const existing = getAnalysisHistory(99);
  writeJson(modFile('analysis-history.json'), [full, ...existing].slice(0, 100));
  return full;
}
