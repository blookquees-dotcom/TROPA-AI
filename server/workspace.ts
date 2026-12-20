import path from 'path';
import fs from 'fs';
import os from 'os';
import JSZip from 'jszip';

export interface WorkspaceFileInfo {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: string;
  extension: string;
  kind: 'file' | 'folder' | 'zip' | 'image' | 'pdf' | 'code' | 'document';
  downloadUrl?: string;
}

export interface GeneratedArtifact {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  mimeType: string;
  kind: 'file' | 'zip' | 'project';
  downloadUrl: string;
  createdAt: string;
}

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB per file
export const MAX_ZIP_ENTRIES = 500;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB total extraction limit

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.html', '.css', '.scss',
  '.json', '.md', '.yml', '.yaml', '.toml', '.xml', '.sql', '.sh', '.ps1', '.bat',
  '.cs', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.php', '.rb', '.env', '.gitignore',
]);

const DOC_EXTENSIONS = new Set(['.txt', '.csv', '.tsv', '.log', '.rtf', '.doc', '.docx', '.xls', '.xlsx', '.odt']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);

export function getWorkspaceRoot(): string {
  const configured = process.env.TROPA_WORKSPACE_DIR?.trim();
  const root = configured
    ? path.resolve(configured)
    : path.resolve(os.tmpdir(), 'tropa-ai-workspace');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
  fs.mkdirSync(path.join(root, 'archives'), { recursive: true });
  fs.mkdirSync(path.join(root, '.trash'), { recursive: true });
  return root;
}

export function sanitizeSegment(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\0<>:"|?*]/g, '_')
    .replace(/^\.+$/, '_')
    .trim();
  return cleaned || 'untitled';
}

export function normalizeRelativePath(input: string): string {
  const normalized = String(input || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!normalized || normalized.includes('\0')) return '';
  const parts = normalized.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new Error('Caminho relativo inválido (tentativa de sair do workspace).');
    }
  }
  return parts.map(sanitizeSegment).join('/');
}

/**
 * Resolves a relative path strictly inside the isolated workspace root.
 * Guards against traversal, null bytes, and symlinks pointing outside the root.
 */
export function resolveSafePath(relPath: string, options?: { allowRoot?: boolean }): string {
  const root = path.resolve(getWorkspaceRoot());
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  const cleanRel = normalizeRelativePath(relPath);

  if (!cleanRel) {
    if (options?.allowRoot) return root;
    throw new Error('Informe um caminho de arquivo ou pasta válido.');
  }

  const target = path.resolve(root, cleanRel);
  if (target !== root && !target.startsWith(rootPrefix)) {
    throw new Error('Acesso bloqueado: o caminho está fora do workspace isolado.');
  }

  // Prevent symlink escape on existing ancestors
  let probe = target;
  while (probe !== root && probe.startsWith(rootPrefix)) {
    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      const realRoot = fs.realpathSync(root);
      const realRootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
      if (realProbe !== realRoot && !realProbe.startsWith(realRootPrefix)) {
        throw new Error('Acesso bloqueado: link simbólico aponta para fora do workspace.');
      }
      break;
    }
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  return target;
}

export function toRelativePosix(absPath: string): string {
  const root = path.resolve(getWorkspaceRoot());
  return path.relative(root, absPath).split(path.sep).join('/');
}

export function buildDownloadUrl(relativePath: string): string {
  return `/api/workspace/download?path=${encodeURIComponent(relativePath)}`;
}

export function detectMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.zip': 'application/zip',
    '.pdf': 'application/pdf',
    '.json': 'application/json',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.ts': 'text/plain; charset=utf-8',
    '.tsx': 'text/plain; charset=utf-8',
    '.py': 'text/x-python; charset=utf-8',
    '.ps1': 'text/plain; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
  };
  return map[ext] || 'application/octet-stream';
}

function classifyKind(name: string, isDirectory: boolean): WorkspaceFileInfo['kind'] {
  if (isDirectory) return 'folder';
  const ext = path.extname(name).toLowerCase();
  if (ext === '.zip') return 'zip';
  if (ext === '.pdf') return 'pdf';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (DOC_EXTENSIONS.has(ext)) return 'document';
  return 'file';
}

export function makeArtifact(absPath: string, kind?: GeneratedArtifact['kind']): GeneratedArtifact {
  const stat = fs.statSync(absPath);
  const rel = toRelativePosix(absPath);
  const name = path.basename(absPath);
  const ext = path.extname(name).toLowerCase();
  return {
    id: `art-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    relativePath: rel,
    size: stat.size,
    mimeType: detectMimeType(name),
    kind: kind || (ext === '.zip' ? 'zip' : 'file'),
    downloadUrl: buildDownloadUrl(rel),
    createdAt: new Date().toISOString(),
  };
}

export function listWorkspaceFiles(subDir = '', options?: { includeTrash?: boolean }): WorkspaceFileInfo[] {
  const targetDir = resolveSafePath(subDir, { allowRoot: true });
  if (!fs.existsSync(targetDir)) return [];
  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) return [];

  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  const results: WorkspaceFileInfo[] = [];

  for (const entry of entries) {
    if (!options?.includeTrash && entry.name === '.trash' && !subDir) continue;
    const full = path.join(targetDir, entry.name);
    let info: fs.Stats;
    try {
      info = fs.statSync(full);
    } catch {
      continue;
    }
    const rel = toRelativePosix(full);
    const isDir = info.isDirectory();
    results.push({
      name: entry.name,
      relativePath: rel,
      isDirectory: isDir,
      size: isDir ? 0 : info.size,
      modifiedAt: info.mtime.toISOString(),
      extension: isDir ? '' : path.extname(entry.name).toLowerCase(),
      kind: classifyKind(entry.name, isDir),
      downloadUrl: isDir ? undefined : buildDownloadUrl(rel),
    });
  }

  return results.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}

export function listWorkspaceFilesRecursive(subDir = '', maxDepth = 4): WorkspaceFileInfo[] {
  const collected: WorkspaceFileInfo[] = [];
  const walk = (rel: string, depth: number) => {
    if (depth > maxDepth || collected.length >= 250) return;
    const items = listWorkspaceFiles(rel);
    for (const item of items) {
      collected.push(item);
      if (item.isDirectory && item.relativePath !== '.trash') {
        walk(item.relativePath, depth + 1);
      }
      if (collected.length >= 250) break;
    }
  };
  walk(subDir, 0);
  return collected;
}

export function createFolder(relPath: string): WorkspaceFileInfo {
  const abs = resolveSafePath(relPath);
  fs.mkdirSync(abs, { recursive: true });
  const rel = toRelativePosix(abs);
  const stat = fs.statSync(abs);
  return {
    name: path.basename(abs),
    relativePath: rel,
    isDirectory: true,
    size: 0,
    modifiedAt: stat.mtime.toISOString(),
    extension: '',
    kind: 'folder',
  };
}

/**
 * Writes a text file inside the isolated workspace.
 * If overwriting an existing file and backupOnOverwrite is true (default),
 * saves a timestamped backup copy in `.backups/` before replacing.
 */
export function writeWorkspaceFile(params: {
  relativePath: string;
  content: string;
  backupOnOverwrite?: boolean;
}): { artifact: GeneratedArtifact; backupPath: string | null } {
  const abs = resolveSafePath(params.relativePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });

  let backupPath: string | null = null;
  if (fs.existsSync(abs) && fs.statSync(abs).isFile() && params.backupOnOverwrite !== false) {
    const backupDir = path.join(getWorkspaceRoot(), '.backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const relKey = toRelativePosix(abs).replace(/\//g, '__');
    const bakAbs = path.join(backupDir, `${stamp}_${relKey}.bak`);
    fs.copyFileSync(abs, bakAbs);
    backupPath = toRelativePosix(bakAbs);
  }

  fs.writeFileSync(abs, params.content, 'utf-8');
  return { artifact: makeArtifact(abs, 'file'), backupPath };
}

/**
 * Saves an uploaded file strictly inside `uploads/` without ever executing it.
 */
export function saveUploadedFile(params: {
  filename: string;
  dataBase64: string;
  subFolder?: string;
}): { artifact: GeneratedArtifact; info: WorkspaceFileInfo } {
  const cleanName = sanitizeSegment(path.basename(params.filename || 'upload.bin'));
  const cleanBase64 = String(params.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleanBase64, 'base64');

  if (buffer.length === 0) {
    throw new Error('O arquivo enviado está vazio.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`O arquivo "${cleanName}" excede o limite de 15 MB.`);
  }

  const folder = params.subFolder ? `uploads/${normalizeRelativePath(params.subFolder)}` : 'uploads';
  const dirAbs = resolveSafePath(folder);
  fs.mkdirSync(dirAbs, { recursive: true });

  // Avoid silent overwrite on uploaded files
  let finalName = cleanName;
  let abs = path.join(dirAbs, finalName);
  if (fs.existsSync(abs)) {
    const ext = path.extname(cleanName);
    const stem = path.basename(cleanName, ext);
    finalName = `${stem}_${Date.now()}${ext}`;
    abs = path.join(dirAbs, finalName);
  }

  fs.writeFileSync(abs, buffer);
  const rel = toRelativePosix(abs);
  const stat = fs.statSync(abs);
  const info: WorkspaceFileInfo = {
    name: finalName,
    relativePath: rel,
    isDirectory: false,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    extension: path.extname(finalName).toLowerCase(),
    kind: classifyKind(finalName, false),
    downloadUrl: buildDownloadUrl(rel),
  };

  return { artifact: makeArtifact(abs, 'file'), info };
}

export function readWorkspaceFileForContext(relPath: string, maxChars = 18_000): {
  relativePath: string;
  name: string;
  mimeType: string;
  size: number;
  kind: WorkspaceFileInfo['kind'];
  textContent?: string;
  base64Data?: string;
  truncated?: boolean;
  note?: string;
} {
  const abs = resolveSafePath(relPath);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
    throw new Error(`Arquivo não encontrado: ${relPath}`);
  }
  const stat = fs.statSync(abs);
  const name = path.basename(abs);
  const ext = path.extname(name).toLowerCase();
  const mimeType = detectMimeType(name);
  const kind = classifyKind(name, false);

  if (kind === 'image' || kind === 'pdf') {
    if (stat.size > 6 * 1024 * 1024) {
      return {
        relativePath: toRelativePosix(abs),
        name,
        mimeType,
        size: stat.size,
        kind,
        note: 'Arquivo binário grande demais para envio multimodal inline (limite 6 MB).',
      };
    }
    const buf = fs.readFileSync(abs);
    return {
      relativePath: toRelativePosix(abs),
      name,
      mimeType,
      size: stat.size,
      kind,
      base64Data: buf.toString('base64'),
    };
  }

  if (kind === 'zip') {
    return {
      relativePath: toRelativePosix(abs),
      name,
      mimeType,
      size: stat.size,
      kind,
      note: 'Arquivo compactado ZIP. Use a ação de extração segura para listar ou inspecionar o conteúdo.',
    };
  }

  if (ext === '.docx' || ext === '.xlsx' || ext === '.doc' || ext === '.xls') {
    return {
      relativePath: toRelativePosix(abs),
      name,
      mimeType,
      size: stat.size,
      kind,
      note: `Documento Office (${ext}). Metadados disponíveis; para extração avançada de texto converta para TXT/CSV/PDF ou abra localmente.`,
    };
  }

  const raw = fs.readFileSync(abs, 'utf-8');
  const truncated = raw.length > maxChars;
  return {
    relativePath: toRelativePosix(abs),
    name,
    mimeType,
    size: stat.size,
    kind,
    textContent: truncated ? raw.slice(0, maxChars) : raw,
    truncated,
  };
}

export function deleteWorkspaceEntry(params: {
  relativePath: string;
  permanent?: boolean;
  confirmedByUser?: boolean;
}): { mode: 'trash' | 'permanent'; trashedPath?: string; deletedPath: string } {
  const abs = resolveSafePath(params.relativePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Item não encontrado: ${params.relativePath}`);
  }
  const rel = toRelativePosix(abs);

  if (params.permanent) {
    if (params.confirmedByUser !== true) {
      const err: any = new Error('Exclusão permanente exige confirmação explícita do usuário.');
      err.code = 'CONFIRMATION_REQUIRED';
      throw err;
    }
    fs.rmSync(abs, { recursive: true, force: true });
    return { mode: 'permanent', deletedPath: rel };
  }

  // Safe default: move to workspace .trash for recovery
  const trashDir = path.join(getWorkspaceRoot(), '.trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destName = `${stamp}_${sanitizeSegment(path.basename(abs))}`;
  const destAbs = path.join(trashDir, destName);
  fs.renameSync(abs, destAbs);
  return {
    mode: 'trash',
    deletedPath: rel,
    trashedPath: toRelativePosix(destAbs),
  };
}

export function moveWorkspaceEntry(fromRel: string, toRel: string): WorkspaceFileInfo {
  const fromAbs = resolveSafePath(fromRel);
  if (!fs.existsSync(fromAbs)) {
    throw new Error(`Origem não encontrada: ${fromRel}`);
  }
  const toAbs = resolveSafePath(toRel);
  fs.mkdirSync(path.dirname(toAbs), { recursive: true });
  fs.renameSync(fromAbs, toAbs);
  const stat = fs.statSync(toAbs);
  const isDir = stat.isDirectory();
  const rel = toRelativePosix(toAbs);
  return {
    name: path.basename(toAbs),
    relativePath: rel,
    isDirectory: isDir,
    size: isDir ? 0 : stat.size,
    modifiedAt: stat.mtime.toISOString(),
    extension: isDir ? '' : path.extname(toAbs).toLowerCase(),
    kind: classifyKind(path.basename(toAbs), isDir),
    downloadUrl: isDir ? undefined : buildDownloadUrl(rel),
  };
}

async function addDirectoryToZip(zip: JSZip, dirAbs: string, baseInZip: string): Promise<void> {
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.trash' || entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dirAbs, entry.name);
    const zipEntryPath = baseInZip ? `${baseInZip}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await addDirectoryToZip(zip, full, zipEntryPath);
    } else if (entry.isFile()) {
      const content = fs.readFileSync(full);
      zip.file(zipEntryPath, content);
    }
  }
}

export async function createZipArchive(params: {
  sourcePaths: string[];
  outputName?: string;
}): Promise<{ artifact: GeneratedArtifact; fileCount: number }> {
  const sources = Array.isArray(params.sourcePaths) ? params.sourcePaths.filter(Boolean) : [];
  if (sources.length === 0) {
    throw new Error('Informe ao menos um arquivo ou pasta para compactar em ZIP.');
  }

  const zip = new JSZip();
  let fileCount = 0;

  for (const rel of sources) {
    const abs = resolveSafePath(rel);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    const baseName = path.basename(abs);
    if (stat.isDirectory()) {
      const before = Object.keys(zip.files).length;
      await addDirectoryToZip(zip, abs, baseName);
      fileCount += Object.keys(zip.files).length - before;
    } else if (stat.isFile()) {
      zip.file(baseName, fs.readFileSync(abs));
      fileCount++;
    }
  }

  if (fileCount === 0) {
    throw new Error('Nenhum arquivo válido foi encontrado para compactar.');
  }

  const rawName = params.outputName?.trim() || `tropa-arquivo-${Date.now()}.zip`;
  const safeName = sanitizeSegment(rawName.toLowerCase().endsWith('.zip') ? rawName : `${rawName}.zip`);
  const outAbs = resolveSafePath(`archives/${safeName}`);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(outAbs, buffer);

  return {
    artifact: makeArtifact(outAbs, 'zip'),
    fileCount,
  };
}

/**
 * Safely extracts a ZIP archive inside the workspace with strict zip-slip protection,
 * entry count limits, and total uncompressed size limits. Never executes any file.
 */
export async function extractZipSafe(params: {
  zipRelativePath: string;
  destinationFolder?: string;
}): Promise<{ destinationPath: string; extractedFiles: string[]; skippedEntries: number }> {
  const zipAbs = resolveSafePath(params.zipRelativePath);
  if (!fs.existsSync(zipAbs) || !fs.statSync(zipAbs).isFile()) {
    throw new Error(`Arquivo ZIP não encontrado: ${params.zipRelativePath}`);
  }

  const zipData = fs.readFileSync(zipAbs);
  const zip = await JSZip.loadAsync(zipData);

  const defaultFolderName = sanitizeSegment(path.basename(zipAbs, path.extname(zipAbs)));
  const destRel = params.destinationFolder
    ? normalizeRelativePath(params.destinationFolder)
    : `extracted/${defaultFolderName}`;
  const destAbs = resolveSafePath(destRel);
  const destPrefix = destAbs.endsWith(path.sep) ? destAbs : destAbs + path.sep;
  fs.mkdirSync(destAbs, { recursive: true });

  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`O ZIP contém mais de ${MAX_ZIP_ENTRIES} entradas (limite de segurança).`);
  }

  let totalBytes = 0;
  let skippedEntries = 0;
  const extractedFiles: string[] = [];

  for (const entry of entries) {
    const rawEntryName = entry.name.replace(/\\/g, '/');
    if (
      !rawEntryName ||
      rawEntryName.startsWith('/') ||
      /^[A-Za-z]:/.test(rawEntryName) ||
      rawEntryName.includes('\0')
    ) {
      skippedEntries++;
      continue;
    }

    const parts = rawEntryName.split('/').filter(Boolean);
    if (parts.some((p) => p === '..')) {
      throw new Error(`Extração bloqueada por segurança (zip-slip detectado em "${rawEntryName}").`);
    }

    const outTarget = path.resolve(destAbs, ...parts);
    if (outTarget !== destAbs && !outTarget.startsWith(destPrefix)) {
      throw new Error(`Extração bloqueada por segurança (destino fora da pasta permitida).`);
    }

    if (entry.dir) {
      fs.mkdirSync(outTarget, { recursive: true });
      continue;
    }

    const buf = await entry.async('nodebuffer');
    totalBytes += buf.length;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Extração interrompida: tamanho descompactado excede 50 MB.');
    }

    fs.mkdirSync(path.dirname(outTarget), { recursive: true });
    fs.writeFileSync(outTarget, buf);
    extractedFiles.push(toRelativePosix(outTarget));
  }

  return {
    destinationPath: toRelativePosix(destAbs),
    extractedFiles,
    skippedEntries,
  };
}

/**
 * Creates a complete multi-file project inside `projects/<projectName>` and optionally zips it.
 * Backs up any existing file with the same name before overwriting.
 */
export async function createProjectScaffold(params: {
  projectName: string;
  files: Array<{ path: string; content: string }>;
  zipOutput?: boolean;
}): Promise<{
  projectPath: string;
  createdFiles: GeneratedArtifact[];
  zipArtifact: GeneratedArtifact | null;
  backupCount: number;
}> {
  const safeProject = sanitizeSegment(params.projectName || `projeto-${Date.now()}`);
  const projectRel = `projects/${safeProject}`;
  createFolder(projectRel);

  const createdFiles: GeneratedArtifact[] = [];
  let backupCount = 0;

  for (const file of params.files) {
    const cleanFileRel = normalizeRelativePath(file.path);
    if (!cleanFileRel) continue;
    const { artifact, backupPath } = writeWorkspaceFile({
      relativePath: `${projectRel}/${cleanFileRel}`,
      content: String(file.content ?? ''),
      backupOnOverwrite: true,
    });
    if (backupPath) backupCount++;
    createdFiles.push(artifact);
  }

  let zipArtifact: GeneratedArtifact | null = null;
  if (params.zipOutput !== false && createdFiles.length > 0) {
    const zipped = await createZipArchive({
      sourcePaths: [projectRel],
      outputName: `${safeProject}.zip`,
    });
    zipArtifact = zipped.artifact;
  }

  return {
    projectPath: projectRel,
    createdFiles,
    zipArtifact,
    backupCount,
  };
}

function createBackupIfExists(abs: string): string | null {
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  const backupDir = path.join(getWorkspaceRoot(), '.backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const relKey = toRelativePosix(abs).replace(/[/\\]/g, '__');
  const bakAbs = path.join(backupDir, `${stamp}_${relKey}.bak`);
  fs.copyFileSync(abs, bakAbs);
  return toRelativePosix(bakAbs);
}

/**
 * Safely copies a file or directory inside the isolated workspace.
 * Creates a backup if overwriting an existing file.
 */
export function copyWorkspaceEntry(params: {
  sourcePath: string;
  destinationPath: string;
}): { artifact: GeneratedArtifact; backupPath: string | null } {
  const srcAbs = resolveSafePath(params.sourcePath);
  if (!fs.existsSync(srcAbs)) {
    throw new Error(`Origem não encontrada: ${params.sourcePath}`);
  }
  const destAbs = resolveSafePath(params.destinationPath);
  let backupPath: string | null = null;
  if (fs.existsSync(destAbs) && fs.statSync(destAbs).isFile()) {
    backupPath = createBackupIfExists(destAbs);
  }
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.cpSync(srcAbs, destAbs, { recursive: true, force: true });
  const isDir = fs.statSync(destAbs).isDirectory();
  return {
    artifact: makeArtifact(destAbs, isDir ? 'project' : 'file'),
    backupPath,
  };
}

/**
 * Safely moves or renames a file or directory inside the isolated workspace with overwrite backup.
 */
export function moveWorkspaceEntrySafe(params: {
  sourcePath: string;
  destinationPath: string;
}): { from: string; to: string; artifact: GeneratedArtifact; backupPath: string | null } {
  const srcAbs = resolveSafePath(params.sourcePath);
  if (!fs.existsSync(srcAbs)) {
    throw new Error(`Origem não encontrada: ${params.sourcePath}`);
  }
  const destAbs = resolveSafePath(params.destinationPath);
  if (srcAbs === destAbs) {
    const isDir = fs.statSync(destAbs).isDirectory();
    return {
      from: toRelativePosix(srcAbs),
      to: toRelativePosix(destAbs),
      artifact: makeArtifact(destAbs, isDir ? 'project' : 'file'),
      backupPath: null,
    };
  }
  let backupPath: string | null = null;
  if (fs.existsSync(destAbs) && fs.statSync(destAbs).isFile()) {
    backupPath = createBackupIfExists(destAbs);
  }
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.renameSync(srcAbs, destAbs);
  const isDir = fs.statSync(destAbs).isDirectory();
  return {
    from: toRelativePosix(srcAbs),
    to: toRelativePosix(destAbs),
    artifact: makeArtifact(destAbs, isDir ? 'project' : 'file'),
    backupPath,
  };
}

export function renameWorkspaceEntry(params: {
  sourcePath: string;
  newName: string;
}): { from: string; to: string; artifact: GeneratedArtifact; backupPath: string | null } {
  const srcAbs = resolveSafePath(params.sourcePath);
  if (!fs.existsSync(srcAbs)) {
    throw new Error(`Item não encontrado: ${params.sourcePath}`);
  }
  const cleanName = sanitizeSegment(path.basename(params.newName || ''));
  if (!cleanName) {
    throw new Error('Informe um novo nome válido.');
  }
  const parentRel = toRelativePosix(path.dirname(srcAbs));
  const destRel = parentRel && parentRel !== '.' ? `${parentRel}/${cleanName}` : cleanName;
  return moveWorkspaceEntrySafe({
    sourcePath: toRelativePosix(srcAbs),
    destinationPath: destRel,
  });
}

// ---- v4.3 Screenshots & Backup Diff/Restore ----
export interface WorkspaceScreenshotInfo {
  id: string;
  label: string;
  phase: 'before' | 'after' | 'check';
  taskId?: string;
  relativePath: string;
  downloadUrl: string;
  size: number;
  capturedAt: string;
}

export interface WorkspaceBackupInfo {
  relativePath: string;
  originalPathGuess: string;
  size: number;
  createdAt: string;
}

export function saveScreenshot(params: {
  dataUrl: string;
  label: string;
  phase?: 'before' | 'after' | 'check';
  taskId?: string;
}): WorkspaceScreenshotInfo {
  const raw = String(params.dataUrl || '');
  const match = raw.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!match) {
    throw new Error('Formato de captura inválido. Esperado data URL PNG/JPEG/WEBP em base64.');
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > 8 * 1024 * 1024) {
    throw new Error('Tamanho de captura inválido (limite de 8 MB).');
  }

  const shotsDir = resolveSafePath('screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = sanitizeSegment(String(params.label || 'captura').slice(0, 40));
  const phase = params.phase === 'before' || params.phase === 'after' ? params.phase : 'check';
  const fileName = `${stamp}_${phase}_${safeLabel}.${ext}`;
  const abs = path.join(shotsDir, fileName);
  fs.writeFileSync(abs, buffer);

  // Enforce retention cap of 40 screenshots to avoid unbounded disk bloat
  try {
    const files = fs
      .readdirSync(shotsDir)
      .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
      .map((f) => ({ f, mtime: fs.statSync(path.join(shotsDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of files.slice(40)) {
      fs.unlinkSync(path.join(shotsDir, stale.f));
    }
  } catch {
    // Non-fatal cleanup error
  }

  const rel = toRelativePosix(abs);
  return {
    id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label: String(params.label || 'Captura').slice(0, 80),
    phase,
    taskId: params.taskId ? String(params.taskId).slice(0, 64) : undefined,
    relativePath: rel,
    downloadUrl: buildDownloadUrl(rel),
    size: buffer.length,
    capturedAt: new Date().toISOString(),
  };
}

export function listScreenshots(): WorkspaceScreenshotInfo[] {
  const shotsDir = path.join(getWorkspaceRoot(), 'screenshots');
  if (!fs.existsSync(shotsDir)) return [];
  return fs
    .readdirSync(shotsDir)
    .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
    .map((f) => {
      const abs = path.join(shotsDir, f);
      const stat = fs.statSync(abs);
      const rel = toRelativePosix(abs);
      const phase: 'before' | 'after' | 'check' = f.includes('_before_')
        ? 'before'
        : f.includes('_after_')
          ? 'after'
          : 'check';
      return {
        id: f,
        label: f.replace(/^\d{4}-\d{2}-\d{2}T[^_]+_(before|after|check)_/, '').replace(/\.[^.]+$/, ''),
        phase,
        relativePath: rel,
        downloadUrl: buildDownloadUrl(rel),
        size: stat.size,
        capturedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
    .slice(0, 30);
}

export function listBackups(): WorkspaceBackupInfo[] {
  const backupDir = path.join(getWorkspaceRoot(), '.backups');
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.bak'))
    .map((f) => {
      const abs = path.join(backupDir, f);
      const stat = fs.statSync(abs);
      const withoutStamp = f.replace(/^\d{4}-\d{2}-\d{2}T[^_]+_/, '').replace(/\.bak$/, '');
      return {
        relativePath: `.backups/${f}`,
        originalPathGuess: withoutStamp.replace(/__/g, '/'),
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 40);
}

export function getFileDiff(relativePath: string): {
  relativePath: string;
  backupPath: string | null;
  hasBackup: boolean;
  changedLines: number;
  summary: string;
  diffPreview: string;
} {
  const abs = resolveSafePath(relativePath);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
    throw new Error(`Arquivo não encontrado: ${relativePath}`);
  }
  const rel = toRelativePosix(abs);
  const relKey = rel.replace(/\//g, '__');
  const backupDir = path.join(getWorkspaceRoot(), '.backups');
  const candidates = fs.existsSync(backupDir)
    ? fs
        .readdirSync(backupDir)
        .filter((f) => f.endsWith(`_${relKey}.bak`))
        .sort()
        .reverse()
    : [];

  if (candidates.length === 0) {
    return {
      relativePath: rel,
      backupPath: null,
      hasBackup: false,
      changedLines: 0,
      summary: 'Nenhum backup anterior encontrado para este arquivo.',
      diffPreview: '',
    };
  }

  const latestBak = candidates[0];
  const bakAbs = path.join(backupDir, latestBak);
  const oldLines = fs.readFileSync(bakAbs, 'utf-8').split(/\r?\n/);
  const newLines = fs.readFileSync(abs, 'utf-8').split(/\r?\n/);
  const maxLen = Math.max(oldLines.length, newLines.length);
  const diffs: string[] = [];
  let changedLines = 0;

  for (let i = 0; i < maxLen; i++) {
    const o = oldLines[i];
    const n = newLines[i];
    if (o !== n) {
      changedLines++;
      if (diffs.length < 80) {
        if (o !== undefined) diffs.push(`- L${i + 1}: ${o.slice(0, 140)}`);
        if (n !== undefined) diffs.push(`+ L${i + 1}: ${n.slice(0, 140)}`);
      }
    }
  }

  return {
    relativePath: rel,
    backupPath: `.backups/${latestBak}`,
    hasBackup: true,
    changedLines,
    summary:
      changedLines === 0
        ? 'O arquivo atual é idêntico ao último backup.'
        : `${changedLines} linha(s) diferente(s) em relação a .backups/${latestBak}.`,
    diffPreview: diffs.join('\n'),
  };
}

export function restoreBackup(backupPath: string): { restoredTo: string; artifact: GeneratedArtifact } {
  const cleanBak = normalizeRelativePath(backupPath);
  if (!cleanBak.startsWith('.backups/') || !cleanBak.endsWith('.bak')) {
    throw new Error('Caminho de backup inválido.');
  }
  const bakAbs = resolveSafePath(cleanBak);
  if (!fs.existsSync(bakAbs) || !fs.statSync(bakAbs).isFile()) {
    throw new Error('Backup não encontrado.');
  }
  const fileName = path.basename(bakAbs);
  const originalRel = fileName
    .replace(/^\d{4}-\d{2}-\d{2}T[^_]+_/, '')
    .replace(/\.bak$/, '')
    .replace(/__/g, '/');
  const destAbs = resolveSafePath(originalRel);
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.copyFileSync(bakAbs, destAbs);
  return { restoredTo: toRelativePosix(destAbs), artifact: makeArtifact(destAbs, 'file') };
}
