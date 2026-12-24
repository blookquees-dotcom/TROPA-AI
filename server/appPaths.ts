import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Single source of truth for all writable TROPA AI runtime data directories.
 * Never writes mutable state, logs, caches, databases, or relay files inside
 * the installation directory (e.g. C:\Program Files\TROPA AI\resources\dist-server).
 */
export function resolveTropaDataDir(): string {
  const configured = process.env.TROPA_DATA_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim()
      || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'TROPA AI', 'data');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'TROPA AI', 'data');
  }
  const xdg = process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'TROPA AI', 'data');
}

export function ensureWritableDir(dirPath: string): string {
  fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}

/**
 * Safely copies a legacy file into the new data location ONCE, without
 * overwriting newer data or deleting the source file. Read-only / missing
 * legacy paths (EPERM, EACCES, ENOENT) are silently skipped.
 */
export function migrateLegacyFileOnce(legacyPath: string, targetPath: string): boolean {
  try {
    if (!legacyPath || !targetPath) return false;
    const resolvedLegacy = path.resolve(legacyPath);
    const resolvedTarget = path.resolve(targetPath);
    if (resolvedLegacy === resolvedTarget) return false;
    if (fs.existsSync(resolvedTarget)) return false;
    if (!fs.existsSync(resolvedLegacy)) return false;
    const stat = fs.statSync(resolvedLegacy);
    if (!stat.isFile()) return false;
    fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
    fs.copyFileSync(resolvedLegacy, resolvedTarget, fs.constants.COPYFILE_EXCL);
    return true;
  } catch {
    return false;
  }
}

export function getRelayDataDir(): string {
  const configured = process.env.TROPA_RELAY_DIR?.trim();
  const dir = configured ? path.resolve(configured) : path.join(resolveTropaDataDir(), 'relay');
  ensureWritableDir(dir);
  return dir;
}

export function getRelayStoreFile(): string {
  const target = path.join(getRelayDataDir(), 'relay-store.json');
  // Safe one-time migration from legacy relative/install locations
  const legacyCandidates = [
    process.env.TROPA_LEGACY_INSTALL_DIR
      ? path.join(process.env.TROPA_LEGACY_INSTALL_DIR, '.tropa-data', 'relay', 'relay-store.json')
      : '',
    path.join(process.cwd(), '.tropa-data', 'relay', 'relay-store.json'),
  ].filter(Boolean);
  for (const legacy of legacyCandidates) {
    if (migrateLegacyFileOnce(legacy, target)) break;
  }
  return target;
}

export function getModelsRootDirPath(): string {
  const configured = process.env.TROPA_MODELS_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  const preferred = path.join(resolveTropaDataDir(), 'models');
  // Preserve multi-GB legacy %LOCALAPPDATA%\TROPA AI\Models without copying if already populated
  if (process.platform === 'win32' && process.env.LOCALAPPDATA?.trim()) {
    const legacyModelsDir = path.join(process.env.LOCALAPPDATA.trim(), 'TROPA AI', 'Models');
    try {
      const preferredLib = path.join(preferred, 'library.json');
      const legacyLib = path.join(legacyModelsDir, 'library.json');
      if (!fs.existsSync(preferredLib) && fs.existsSync(legacyLib)) {
        return legacyModelsDir;
      }
    } catch {
      // Ignore probe error and use preferred path
    }
  }
  return preferred;
}

export function getWorkspaceDataDir(): string {
  const configured = process.env.TROPA_WORKSPACE_DIR?.trim();
  const dir = configured ? path.resolve(configured) : path.join(resolveTropaDataDir(), 'workspace');
  ensureWritableDir(dir);
  return dir;
}

export function getVaultFilePath(): string {
  const configured = process.env.TROPA_VAULT_FILE?.trim();
  if (configured) return path.resolve(configured);
  const dir = ensureWritableDir(resolveTropaDataDir());
  return path.join(dir, 'provider-vault.enc');
}

export function getMcpFilePathDefault(): string {
  const configured = process.env.TROPA_MCP_FILE?.trim();
  if (configured) return path.resolve(configured);
  const dir = ensureWritableDir(resolveTropaDataDir());
  const target = path.join(dir, 'mcp-connections.json');
  migrateLegacyFileOnce(path.join(os.tmpdir(), 'tropa-ai-mcp-connections.json'), target);
  return target;
}

export function getPrivateHistoryFilePath(): string {
  const configured = process.env.TROPA_PRIVATE_HISTORY_FILE?.trim();
  if (configured) return path.resolve(configured);
  const dir = ensureWritableDir(resolveTropaDataDir());
  const target = path.join(dir, 'private-call-history.enc');
  migrateLegacyFileOnce(path.join(os.tmpdir(), 'tropa-ai-private-calls.enc'), target);
  return target;
}

export function getUsageFilePathDefault(): string {
  const configured = process.env.TROPA_USAGE_FILE?.trim();
  if (configured) return path.resolve(configured);
  const dir = ensureWritableDir(resolveTropaDataDir());
  const target = path.join(dir, 'api-usage.json');
  migrateLegacyFileOnce(path.join(os.tmpdir(), 'tropa-ai-usage.json'), target);
  return target;
}

export function getModDataDir(): string {
  const configured = process.env.TROPA_MOD_DIR?.trim();
  const dir = configured ? path.resolve(configured) : path.join(resolveTropaDataDir(), 'mod');
  ensureWritableDir(dir);
  ensureWritableDir(path.join(dir, 'scripts'));
  return dir;
}

