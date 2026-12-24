import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getModelsRootDirPath } from './appPaths.ts';
import { execFile } from 'node:child_process';
import type {
  LocalHardwareInfo,
  LocalModelCapability,
  LocalModelCatalogItem,
  LocalModelEntry,
  LocalModelFormat,
  LocalModelInspectionResult,
  LocalModelRuntimeId,
  LocalModelTestResult,
  LocalRuntimeStatus,
  LocalTransferJob,
} from '../src/types';

// ---- Constants & Security Allowlists ----
function getOllamaEndpoint(): string {
  const configured = (process.env.OLLAMA_HOST || process.env.TROPA_OLLAMA_ENDPOINT || '').trim();
  if (!configured) return 'http://127.0.0.1:11434';
  const normalized = /^https?:\/\//i.test(configured) ? configured : `http://${configured}`;
  return normalized.replace(/\/+$/, '');
}
const OLLAMA_ENDPOINT = getOllamaEndpoint();
const OLLAMA_INSTALL_URL = 'https://ollama.com/download/windows';

export function validateOllamaTag(raw: string): { ok: true; tag: string } | { ok: false; error: string } {
  const tag = String(raw || '').trim();
  if (!tag) return { ok: false, error: 'Informe o nome do modelo Ollama (ex.: mistral:7b, llava:7b, gemma3:4b).' };
  if (tag.length > 140) return { ok: false, error: 'Nome de modelo muito longo.' };
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*(?::[a-zA-Z0-9._-]+)?$/.test(tag)) {
    return {
      ok: false,
      error: `Nome de modelo inválido ("${tag}"). Use o formato oficial do Ollama (ex.: modelo ou modelo:tag).`,
    };
  }
  return { ok: true, tag };
}

interface OllamaTagModelInfo {
  name: string;
  size: number;
  modifiedAt?: string;
  details?: {
    parent_model?: string;
    format?: string;
    family?: string;
    families?: string[];
    parameter_size?: string;
    quantization_level?: string;
  };
}

function parseParameterCountBillions(parameterSize?: string | null): number | null {
  if (!parameterSize) return null;
  const m = String(parameterSize).trim().match(/^([\d.]+)\s*([bmkt])/i);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2].toLowerCase();
  if (unit === 'b') return num;
  if (unit === 'm') return num / 1000;
  if (unit === 'k') return num / 1_000_000;
  if (unit === 't') return num * 1000;
  return null;
}

export function estimateRuntimeRamBytes(params: {
  sizeBytes: number;
  supportsVision?: boolean;
  parameterSize?: string | null;
  contextLength?: number | null;
  approxRamGbHint?: number;
}): number {
  const disk = Math.max(0, Number(params.sizeBytes) || 0);
  const visionOverhead = params.supportsVision ? 900 * 1024 ** 2 : 0; // mmproj + image tokens
  const ctx = Math.min(Math.max(2048, Number(params.contextLength) || 4096), 32768);
  const kvCacheOverhead = Math.round((ctx / 4096) * 550 * 1024 ** 2); // runtime KV cache estimate
  const baseOsBuffer = 750 * 1024 ** 2;

  if (disk > 0) {
    return Math.round(disk * 1.28 + visionOverhead + kvCacheOverhead + baseOsBuffer);
  }
  const paramB = parseParameterCountBillions(params.parameterSize);
  if (paramB !== null) {
    return Math.round(paramB * 0.72 * 1024 ** 3 + visionOverhead + kvCacheOverhead + baseOsBuffer);
  }
  if (params.approxRamGbHint && params.approxRamGbHint > 0) {
    return Math.round(params.approxRamGbHint * 1024 ** 3);
  }
  return Math.round(4 * 1024 ** 3);
}

export function evaluateModelCompatibility(
  params: {
    sizeBytes: number;
    supportsVision?: boolean;
    parameterSize?: string | null;
    contextLength?: number | null;
    approxRamGbHint?: number;
  },
  hardware: LocalHardwareInfo
): import('../src/types').LocalCompatibilityReport {
  const estimatedRuntimeRamBytes = estimateRuntimeRamBytes(params);
  const estimatedDiskBytes = Math.round(Math.max(params.sizeBytes || 0, 500 * 1024 ** 2) * 1.15);
  const risks: string[] = [];

  const vramTotal = hardware.gpuVramTotalBytes || 0;
  const vramFree = hardware.gpuVramFreeBytes || 0;
  const ramTotal = hardware.ramTotalBytes || 0;
  const ramFree = hardware.ramFreeBytes || 0;
  const diskFree = hardware.diskFreeBytes || 0;

  const hasGpu = Boolean(hardware.gpuName && vramTotal > 0);
  const fitsInGpu = hasGpu && vramTotal >= estimatedRuntimeRamBytes * 0.92;
  const usesGpu = hasGpu && (vramFree >= params.sizeBytes * 0.7 || vramTotal >= params.sizeBytes * 0.8);

  if (diskFree > 0 && diskFree < estimatedDiskBytes) {
    risks.push(
      `Espaço em disco insuficiente: precisa de ~${formatBytesHuman(estimatedDiskBytes)}, disponível ${formatBytesHuman(diskFree)}.`
    );
  }
  if (!hasGpu) {
    risks.push('Sem GPU NVIDIA com VRAM detectada — execução em CPU pode ser mais lenta.');
  } else if (!fitsInGpu && vramTotal > 0) {
    risks.push(
      `VRAM total (${formatBytesHuman(vramTotal)}) abaixo do ideal (~${formatBytesHuman(estimatedRuntimeRamBytes)}): parte do modelo usará RAM do sistema.`
    );
  }

  let level: import('../src/types').LocalCompatibilityLevel = 'green';
  let label = 'Adequado para testar';
  let explanation = '';

  if (diskFree > 0 && diskFree < params.sizeBytes) {
    level = 'red';
    label = 'Espaço insuficiente';
    explanation = `O disco livre (${formatBytesHuman(diskFree)}) parece menor que o tamanho do modelo (${formatBytesHuman(params.sizeBytes)}).`;
  } else if (estimatedRuntimeRamBytes > ramTotal * 0.95 && !fitsInGpu) {
    level = 'red';
    label = 'Recursos insuficientes';
    explanation = `Execução estimada em ~${formatBytesHuman(estimatedRuntimeRamBytes)}, acima da RAM total disponível (${formatBytesHuman(ramTotal)}). Pode falhar ao carregar ou travar o sistema.`;
    risks.push('Risco alto de falta de memória (OOM) ou lentidão extrema por paginação em disco.');
  } else if (fitsInGpu || (ramFree >= estimatedRuntimeRamBytes && ramTotal >= estimatedRuntimeRamBytes * 1.15)) {
    level = 'green';
    label = 'Adequado para testar';
    explanation = fitsInGpu
      ? `GPU ${hardware.gpuName} (${formatBytesHuman(vramTotal)} VRAM) comporta bem a execução estimada (~${formatBytesHuman(estimatedRuntimeRamBytes)}).`
      : `RAM total (${formatBytesHuman(ramTotal)}) e livre (${formatBytesHuman(ramFree)}) atendem à execução estimada (~${formatBytesHuman(estimatedRuntimeRamBytes)}).`;
  } else {
    level = 'yellow';
    label = 'Pode funcionar com limitações';
    explanation = `Memória apertada: execução estimada em ~${formatBytesHuman(estimatedRuntimeRamBytes)} vs RAM livre ${formatBytesHuman(ramFree)} (${formatBytesHuman(ramTotal)} total). Pode apresentar lentidão.`;
    risks.push('Feche programas pesados ou reduza o tamanho do contexto para melhor desempenho.');
  }

  return {
    level,
    label,
    explanation,
    estimatedRuntimeRamBytes,
    estimatedDiskBytes,
    usesGpu,
    risks,
    allowUserTest: true, // Never hard-block models purely on heuristic estimates!
  };
}

export interface OllamaShowInspection {
  ok: boolean;
  family: string;
  families: string[];
  parameterSize: string | null;
  quantization: string;
  architecture: string;
  contextLength: number | null;
  license?: string;
  rawCapabilities: string[];
  capabilities: LocalModelCapability[];
  supportsVision: boolean;
  visionEvidence: string;
  metadataSource: 'ollama_show';
}

export async function inspectOllamaModelShow(tag: string): Promise<OllamaShowInspection | null> {
  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: tag }),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => ({}));
    if (!data || typeof data !== 'object') return null;

    const details = data.details || {};
    const modelInfo = data.model_info && typeof data.model_info === 'object' ? data.model_info : {};
    const rawCaps: string[] = Array.isArray(data.capabilities)
      ? data.capabilities.map((c: any) => String(c || '').toLowerCase()).filter(Boolean)
      : [];
    const families: string[] = Array.isArray(details.families)
      ? details.families.map((f: any) => String(f || '').toLowerCase()).filter(Boolean)
      : details.family
        ? [String(details.family).toLowerCase()]
        : [];
    const architecture = String(
      modelInfo['general.architecture'] || details.family || families[0] || 'ollama'
    ).trim();
    const family = String(details.family || families[0] || architecture || 'Ollama').trim();
    const parameterSize = typeof details.parameter_size === 'string' && details.parameter_size.trim()
      ? details.parameter_size.trim()
      : null;
    const quantization = typeof details.quantization_level === 'string' && details.quantization_level.trim()
      ? details.quantization_level.trim()
      : 'Gerenciada pelo Ollama';
    const license = typeof data.license === 'string' && data.license.trim()
      ? data.license.trim().slice(0, 140)
      : undefined;

    // Extract context length dynamically from any *.context_length key
    let contextLength: number | null = null;
    for (const [k, v] of Object.entries(modelInfo)) {
      if (/context_length$/i.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        contextLength = v;
        break;
      }
    }

    // Strict real metadata check for Vision (never blind guess on all models!)
    const hasCapVision = rawCaps.includes('vision');
    const hasProjectorInfo = Boolean(
      data.projector_info && typeof data.projector_info === 'object' && Object.keys(data.projector_info).length > 0
    );
    const hasModelInfoVision = Object.keys(modelInfo).some((k) =>
      /(\.vision\.|^clip\.|vision_tower|mm_projector|image_token)/i.test(k)
    );
    const hasVisionFamily = families.some((f) =>
      VISION_ARCHITECTURES.has(f) || /vision|vl|llava|clip|pixtral|moondream|minicpm|gemma3/i.test(f)
    );

    const evidenceParts: string[] = [];
    if (hasCapVision) evidenceParts.push('capabilities inclui "vision"');
    if (hasProjectorInfo) evidenceParts.push('projector_info multimodal presente');
    if (hasModelInfoVision) evidenceParts.push('metadados de visão presentes em model_info');
    if (hasVisionFamily && (hasCapVision || hasProjectorInfo || hasModelInfoVision || /clip|mllama|llava|vl/i.test(families.join(' ')))) {
      evidenceParts.push(`família multimodal (${families.join(', ')})`);
    }

    const supportsVision =
      hasCapVision ||
      hasProjectorInfo ||
      hasModelInfoVision ||
      families.some((f) => f === 'clip' || f === 'mllama' || f === 'llava' || /vl$/i.test(f));

    const visionEvidence = supportsVision
      ? `Confirmado via Ollama /api/show: ${evidenceParts.join(' + ') || 'metadados multimodais detectados'}.`
      : 'Metadados do /api/show não indicam suporte a visão (modelo textual).';

    // Detect other capabilities strictly from real metadata / template
    const caps = new Set<LocalModelCapability>();
    if (rawCaps.includes('embedding') || /embed/i.test(architecture)) {
      caps.add('embedding');
    } else {
      caps.add('text');
    }
    if (supportsVision) {
      caps.add('vision');
      caps.add('multimodal');
    }
    const hasCapTools = rawCaps.includes('tools');
    const templateStr = typeof data.template === 'string' ? data.template : '';
    const templateHasTools = /(\.Tools\b|<tool_call>|tool_calls)/i.test(templateStr);
    if (hasCapTools || templateHasTools) {
      caps.add('tools');
    }
    if (rawCaps.includes('thinking') || /think/i.test(templateStr) || /\br1\b|qwq|thinking/i.test(tag)) {
      caps.add('thinking');
    }
    if (rawCaps.includes('audio') || Object.keys(modelInfo).some((k) => /\.audio\./i.test(k))) {
      caps.add('audio');
      caps.add('multimodal');
    }
    if (/coder|codellama|codegemma|starcoder|deepseek-coder|qwen.*coder|devstral/i.test(`${tag} ${family}`)) {
      caps.add('code');
    }

    return {
      ok: true,
      family,
      families,
      parameterSize,
      quantization,
      architecture,
      contextLength,
      license,
      rawCapabilities: rawCaps,
      capabilities: Array.from(caps),
      supportsVision,
      visionEvidence,
      metadataSource: 'ollama_show',
    };
  } catch {
    return null;
  }
}

async function probeOllamaTagsFull(): Promise<OllamaTagModelInfo[]> {
  try {
    const tagsRes = await fetch(`${OLLAMA_ENDPOINT}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!tagsRes.ok) return [];
    const data: any = await tagsRes.json().catch(() => ({}));
    if (!Array.isArray(data?.models)) return [];
    return data.models
      .map((m: any) => ({
        name: String(m?.name || m?.model || '').trim(),
        size: Number(m?.size || 0),
        modifiedAt: typeof m?.modified_at === 'string' ? m.modified_at : undefined,
        details: m?.details && typeof m.details === 'object' ? m.details : undefined,
      }))
      .filter((m: OllamaTagModelInfo) => Boolean(m.name));
  } catch {
    return [];
  }
}

// Strict allowlist for direct model downloads (prevents SSRF / untrusted hosts)
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'ollama.com',
  'registry.ollama.ai',
  'huggingface.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'cas-bridge.xethub.hf.co',
]);

// Files we NEVER execute and refuse to copy as model weights
const DANGEROUS_EXTENSIONS = new Set([
  '.bat',
  '.cmd',
  '.exe',
  '.msi',
  '.ps1',
  '.psm1',
  '.vbs',
  '.js',
  '.jse',
  '.wsf',
  '.scr',
  '.com',
  '.dll',
  '.so',
  '.dylib',
  '.sh',
  '.py',
  '.rb',
  '.jar',
  '.app',
  '.reg',
  '.hta',
]);

const VISION_ARCHITECTURES = new Set([
  'llava',
  'qwen2vl',
  'qwen2_5_vl',
  'qwen25vl',
  'mllama',
  'gemma3',
  'minicpmv',
  'pixtral',
  'moondream',
  'idefics2',
  'idefics3',
  'paligemma',
  'internvl',
  'phi3v',
  'deepseek_vl',
  'clip',
]);

const VISION_CONFIG_CLASSES = [
  /llava/i,
  /qwen2.*vl/i,
  /mllama/i,
  /gemma3/i,
  /pixtral/i,
  /minicpmv/i,
  /moondream/i,
  /idefics/i,
  /paligemma/i,
  /internvl/i,
  /vision/i,
];

// Official curated Ollama catalog (real verified tags & official pages, zero invented links)
export const OFFICIAL_LOCAL_CATALOG: LocalModelCatalogItem[] = [
  {
    id: 'llama3.2-1b',
    name: 'Llama 3.2 1B',
    developer: 'Meta',
    ollamaTag: 'llama3.2:1b',
    sizeLabel: '~1,3 GB',
    approxSizeBytes: 1_300_000_000,
    format: 'ollama_managed',
    supportsVision: false,
    capabilities: ['text'],
    requirements: '4 GB RAM (roda bem em CPU)',
    approxRamGb: 3,
    license: 'Llama 3.2 Community License',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/llama3.2:1b',
    description: 'Ultraleve e rápido para perguntas simples, resumos e respostas instantâneas offline.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'llama3.2-3b',
    name: 'Llama 3.2 3B',
    developer: 'Meta',
    ollamaTag: 'llama3.2:3b',
    sizeLabel: '~2,0 GB',
    approxSizeBytes: 2_000_000_000,
    format: 'ollama_managed',
    supportsVision: false,
    capabilities: ['text', 'code'],
    requirements: '6–8 GB RAM',
    approxRamGb: 4.5,
    license: 'Llama 3.2 Community License',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/llama3.2:3b',
    description: 'Equilíbrio ideal entre velocidade e qualidade para PCs com 8 GB de RAM.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'qwen2.5-3b',
    name: 'Qwen 2.5 3B',
    developer: 'Alibaba Cloud (Qwen)',
    ollamaTag: 'qwen2.5:3b',
    sizeLabel: '~1,9 GB',
    approxSizeBytes: 1_900_000_000,
    format: 'ollama_managed',
    supportsVision: false,
    capabilities: ['text', 'code'],
    requirements: '6–8 GB RAM',
    approxRamGb: 4.5,
    license: 'Qwen Research / Apache 2.0 (conforme variante)',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/qwen2.5:3b',
    description: 'Ótimo suporte a português e tarefas de raciocínio compacto.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'phi4-mini',
    name: 'Phi-4 Mini',
    developer: 'Microsoft',
    ollamaTag: 'phi4-mini',
    sizeLabel: '~2,5 GB',
    approxSizeBytes: 2_500_000_000,
    format: 'ollama_managed',
    supportsVision: false,
    capabilities: ['text', 'code'],
    requirements: '8 GB RAM',
    approxRamGb: 5,
    license: 'MIT',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/phi4-mini',
    description: 'Modelo compacto da Microsoft focado em lógica, instrução e programação.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'gemma3-4b',
    name: 'Gemma 3 4B (Visão)',
    developer: 'Google',
    ollamaTag: 'gemma3:4b',
    sizeLabel: '~3,3 GB',
    approxSizeBytes: 3_300_000_000,
    format: 'ollama_managed',
    supportsVision: true,
    capabilities: ['text', 'vision', 'multimodal'],
    requirements: '8 GB RAM (recomendado 12 GB ou GPU 4+ GB)',
    approxRamGb: 6,
    license: 'Gemma Terms of Use',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/gemma3:4b',
    description: 'Modelo multimodal compacto com texto e leitura de imagens no próprio computador.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'qwen2.5vl-3b',
    name: 'Qwen 2.5 VL 3B (Visão)',
    developer: 'Alibaba Cloud (Qwen)',
    ollamaTag: 'qwen2.5vl:3b',
    sizeLabel: '~3,2 GB',
    approxSizeBytes: 3_200_000_000,
    format: 'ollama_managed',
    supportsVision: true,
    capabilities: ['text', 'vision', 'multimodal'],
    requirements: '8 GB RAM (recomendado GPU 4+ GB)',
    approxRamGb: 6,
    license: 'Qwen License',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/qwen2.5vl:3b',
    description: 'Especializado em leitura de telas, OCR e interpretação de interfaces e gráficos.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'llava-7b',
    name: 'LLaVA 7B (Visão)',
    developer: 'LLaVA Team',
    ollamaTag: 'llava:7b',
    sizeLabel: '~4,7 GB',
    approxSizeBytes: 4_700_000_000,
    format: 'ollama_managed',
    supportsVision: true,
    capabilities: ['text', 'vision', 'multimodal'],
    requirements: '12–16 GB RAM ou GPU 6+ GB',
    approxRamGb: 8,
    license: 'Apache 2.0 (pesos base Llama 2)',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/llava:7b',
    description: 'Modelo clássico de visão e linguagem para descrever imagens e capturas de tela.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'qwen2.5-coder-7b',
    name: 'Qwen 2.5 Coder 7B',
    developer: 'Alibaba Cloud (Qwen)',
    ollamaTag: 'qwen2.5-coder:7b',
    sizeLabel: '~4,7 GB',
    approxSizeBytes: 4_700_000_000,
    format: 'ollama_managed',
    supportsVision: false,
    capabilities: ['text', 'code'],
    requirements: '12–16 GB RAM ou GPU 6+ GB',
    approxRamGb: 8,
    license: 'Apache 2.0',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/qwen2.5-coder:7b',
    description: 'Especializado em geração, depuração e explicação de código offline.',
    downloadMode: 'ollama_pull',
  },
  {
    id: 'llama3.2-vision-11b',
    name: 'Llama 3.2 Vision 11B',
    developer: 'Meta',
    ollamaTag: 'llama3.2-vision:11b',
    sizeLabel: '~7,9 GB',
    approxSizeBytes: 7_900_000_000,
    format: 'ollama_managed',
    supportsVision: true,
    capabilities: ['text', 'vision', 'multimodal'],
    requirements: '16+ GB RAM ou GPU 8–12 GB',
    approxRamGb: 12,
    license: 'Llama 3.2 Community License',
    runtimeCompatible: true,
    runtime: 'ollama',
    officialUrl: 'https://ollama.com/library/llama3.2-vision:11b',
    description: 'Alta precisão para leitura de documentos, prints complexos e raciocínio visual.',
    downloadMode: 'ollama_pull',
  },
];

// Minimal valid 16x16 solid-red PNG for real vision-model smoke test (no external files needed)
const TEST_RED_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFUlEQVR42mP8z8AARAwmY1Q9qnkAAJ7tA/0D8P3PAAAAAElFTkSuQmCC';

// ---- Managed Storage Layout ----
export function getModelsRootDir(): string {
  return getModelsRootDirPath();
}

function getStagingDir(): string {
  return path.join(getModelsRootDir(), '.staging');
}

function getLibraryFile(): string {
  return path.join(getModelsRootDir(), 'library.json');
}

function getJobsFile(): string {
  return path.join(getModelsRootDir(), 'jobs.json');
}

export function ensureModelsRoot(): string {
  const root = getModelsRootDir();
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(getStagingDir(), { recursive: true });
  return root;
}

function isConfinedToDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `model-${Date.now()}`;
}

function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.(gguf|safetensors|bin)$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

// ---- Persistence ----
export function readLibrary(): LocalModelEntry[] {
  ensureModelsRoot();
  const file = getLibraryFile();
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLibrary(entries: LocalModelEntry[]): void {
  ensureModelsRoot();
  const file = getLibraryFile();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

// In-memory active jobs + persisted snapshot for crash recovery
const activeJobs = new Map<string, LocalTransferJob>();
const jobControllers = new Map<string, { abort: () => void; pause?: () => void }>();

function loadPersistedJobs(): LocalTransferJob[] {
  ensureModelsRoot();
  const file = getJobsFile();
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistJobs(): void {
  try {
    ensureModelsRoot();
    const list = Array.from(activeJobs.values()).slice(-40);
    const tmp = `${getJobsFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf-8');
    fs.renameSync(tmp, getJobsFile());
  } catch {
    // Ignore transient persistence error
  }
}

export function getAllJobs(): LocalTransferJob[] {
  // Hydrate recoverable interrupted jobs on first read
  if (activeJobs.size === 0) {
    for (const saved of loadPersistedJobs()) {
      if (saved.status === 'running' || saved.status === 'verifying' || saved.status === 'registering') {
        saved.status = 'paused';
        saved.recoverable = true;
        saved.canResume = Boolean(saved.sourcePath || saved.catalogId);
        saved.message = 'Operação interrompida anteriormente. Você pode continuar ou reiniciar.';
      }
      activeJobs.set(saved.id, saved);
    }
  }
  return Array.from(activeJobs.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function getRecoverableStagingJobs(): Array<{ stagingId: string; path: string; sizeBytes: number; job?: LocalTransferJob }> {
  ensureModelsRoot();
  const staging = getStagingDir();
  if (!fs.existsSync(staging)) return [];
  const jobs = getAllJobs();
  const out: Array<{ stagingId: string; path: string; sizeBytes: number; job?: LocalTransferJob }> = [];
  for (const name of fs.readdirSync(staging)) {
    const full = path.join(staging, name);
    try {
      const sizeBytes = computeDirSize(full);
      const job = jobs.find((j) => j.stagingPath === full && j.status !== 'completed');
      out.push({ stagingId: name, path: full, sizeBytes, job });
    } catch {
      // Skip unreadable staging entries
    }
  }
  return out;
}

export function dismissStagingEntry(stagingId: string): boolean {
  const safe = sanitizeId(stagingId);
  const full = path.join(getStagingDir(), safe);
  if (!isConfinedToDir(full, getStagingDir())) return false;
  if (fs.existsSync(full)) {
    fs.rmSync(full, { recursive: true, force: true });
  }
  for (const [id, job] of activeJobs.entries()) {
    if (job.stagingPath === full) activeJobs.delete(id);
  }
  persistJobs();
  return true;
}

function computeDirSize(target: string): number {
  if (!fs.existsSync(target)) return 0;
  const st = fs.lstatSync(target);
  if (st.isSymbolicLink()) return 0;
  if (st.isFile()) return st.size;
  let total = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    total += computeDirSize(path.join(target, entry.name));
  }
  return total;
}

// ---- Hardware Inspection ----
function probeNvidiaGpu(): Promise<{ name: string; totalBytes: number; freeBytes: number } | null> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'],
      { timeout: 2500, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const firstLine = stdout.trim().split(/\r?\n/)[0] || '';
        const parts = firstLine.split(',').map((p) => p.trim());
        if (parts.length >= 3) {
          const totalMb = Number(parts[1]);
          const freeMb = Number(parts[2]);
          if (Number.isFinite(totalMb) && totalMb > 0) {
            resolve({
              name: parts[0],
              totalBytes: totalMb * 1024 * 1024,
              freeBytes: Number.isFinite(freeMb) ? freeMb * 1024 * 1024 : 0,
            });
            return;
          }
        }
        resolve(null);
      }
    );
  });
}

export async function getHardwareInfo(): Promise<LocalHardwareInfo> {
  const root = ensureModelsRoot();
  let diskTotalBytes = 0;
  let diskFreeBytes = 0;
  try {
    const statfs = (fs as any).statfsSync?.(root);
    if (statfs) {
      diskTotalBytes = Number(statfs.blocks) * Number(statfs.bsize);
      diskFreeBytes = Number(statfs.bavail) * Number(statfs.bsize);
    }
  } catch {
    // Fallback if statfsSync unavailable
  }

  const gpu = await probeNvidiaGpu();
  const cpus = os.cpus() || [];
  return {
    platform: process.platform,
    arch: process.arch,
    ramTotalBytes: os.totalmem(),
    ramFreeBytes: os.freemem(),
    diskTotalBytes,
    diskFreeBytes,
    gpuName: gpu?.name || null,
    gpuVramTotalBytes: gpu?.totalBytes ?? null,
    gpuVramFreeBytes: gpu?.freeBytes ?? null,
    cpuCores: cpus.length || 1,
    cpuModel: cpus[0]?.model ? String(cpus[0].model).trim() : null,
  };
}

// ---- Ollama Runtime Detection ----
export async function detectLocalRuntime(): Promise<LocalRuntimeStatus> {
  const checkedAt = new Date().toISOString();
  const base: LocalRuntimeStatus = {
    ollamaInstalled: false,
    ollamaRunning: false,
    ollamaVersion: null,
    ollamaEndpoint: OLLAMA_ENDPOINT,
    installedTags: [],
    loadedModels: [],
    installUrl: OLLAMA_INSTALL_URL,
    checkedAt,
  };

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const verRes = await fetch(`${OLLAMA_ENDPOINT}/api/version`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (verRes.ok) {
      const verData: any = await verRes.json().catch(() => ({}));
      base.ollamaInstalled = true;
      base.ollamaRunning = true;
      base.ollamaVersion = typeof verData?.version === 'string' ? verData.version : 'detectado';
    }
  } catch (err: any) {
    base.error =
      err?.name === 'AbortError'
        ? 'Tempo esgotado ao contactar Ollama em 127.0.0.1:11434.'
        : 'Ollama não está em execução em 127.0.0.1:11434.';
  }

  if (base.ollamaRunning) {
    try {
      const tagsRes = await fetch(`${OLLAMA_ENDPOINT}/api/tags`, { signal: AbortSignal.timeout(2500) });
      if (tagsRes.ok) {
        const data: any = await tagsRes.json().catch(() => ({}));
        base.installedTags = Array.isArray(data?.models)
          ? data.models.map((m: any) => String(m?.name || '')).filter(Boolean)
          : [];
      }
    } catch {
      // Non-fatal
    }
    try {
      const psRes = await fetch(`${OLLAMA_ENDPOINT}/api/ps`, { signal: AbortSignal.timeout(2000) });
      if (psRes.ok) {
        const data: any = await psRes.json().catch(() => ({}));
        base.loadedModels = Array.isArray(data?.models)
          ? data.models.map((m: any) => ({
              name: String(m?.name || ''),
              sizeBytes: Number(m?.size || 0),
              sizeVramBytes: Number(m?.size_vram || 0),
              expiresAt: m?.expires_at ? String(m.expires_at) : undefined,
            }))
          : [];
      }
    } catch {
      // Non-fatal
    }
  }

  return base;
}

// ---- Real Binary Parsers (GGUF & Safetensors) ----
interface GgufHeaderInfo {
  valid: boolean;
  version: number;
  tensorCount: number;
  kvCount: number;
  metadata: Record<string, string | number | boolean>;
  error?: string;
}

function readGgufString(buf: Buffer, offset: number, maxLen: number): { value: string; next: number } | null {
  if (offset + 8 > maxLen) return null;
  const strLenBig = buf.readBigUInt64LE(offset);
  if (strLenBig > 1_000_000n) return null;
  const strLen = Number(strLenBig);
  if (offset + 8 + strLen > maxLen) return null;
  const value = buf.toString('utf-8', offset + 8, offset + 8 + strLen);
  return { value, next: offset + 8 + strLen };
}

function skipGgufValue(buf: Buffer, offset: number, vType: number, maxLen: number): number | null {
  switch (vType) {
    case 0: // UINT8
    case 1: // INT8
    case 7: // BOOL
      return offset + 1 <= maxLen ? offset + 1 : null;
    case 2: // UINT16
    case 3: // INT16
      return offset + 2 <= maxLen ? offset + 2 : null;
    case 4: // UINT32
    case 5: // INT32
    case 6: // FLOAT32
      return offset + 4 <= maxLen ? offset + 4 : null;
    case 8: { // STRING
      const s = readGgufString(buf, offset, maxLen);
      return s ? s.next : null;
    }
    case 9: { // ARRAY
      if (offset + 12 > maxLen) return null;
      const elemType = buf.readUInt32LE(offset);
      const countBig = buf.readBigUInt64LE(offset + 4);
      // Cap skipping huge arrays to avoid stalls
      if (countBig > 4096n) return null;
      let cur = offset + 12;
      for (let i = 0; i < Number(countBig); i++) {
        const next = skipGgufValue(buf, cur, elemType, maxLen);
        if (next === null) return null;
        cur = next;
      }
      return cur;
    }
    case 10: // UINT64
    case 11: // INT64
    case 12: // FLOAT64
      return offset + 8 <= maxLen ? offset + 8 : null;
    default:
      return null;
  }
}

export function parseGgufHeader(filePath: string): GgufHeaderInfo {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size < 24) {
      return { valid: false, version: 0, tensorCount: 0, kvCount: 0, metadata: {}, error: 'Arquivo GGUF menor que o cabeçalho mínimo (24 bytes).' };
    }
    const readSize = Math.min(stat.size, 256 * 1024); // First 256KB holds header metadata
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, 0);

    const magic = buf.toString('ascii', 0, 4);
    if (magic !== 'GGUF') {
      return { valid: false, version: 0, tensorCount: 0, kvCount: 0, metadata: {}, error: `Assinatura mágica inválida ("${magic.replace(/[^\x20-\x7e]/g, '?')}"). Não é um arquivo GGUF válido.` };
    }

    const version = buf.readUInt32LE(4);
    if (version < 1 || version > 3) {
      return { valid: false, version, tensorCount: 0, kvCount: 0, metadata: {}, error: `Versão GGUF não suportada: v${version}.` };
    }

    const tensorCount = Number(buf.readBigUInt64LE(8));
    const kvCount = Number(buf.readBigUInt64LE(16));
    if (tensorCount <= 0) {
      return { valid: false, version, tensorCount, kvCount, metadata: {}, error: 'Arquivo GGUF não possui tensores (possivelmente incompleto ou corrompido).' };
    }

    const metadata: Record<string, string | number | boolean> = {};
    let offset = 24;
    const maxKv = Math.min(kvCount, 128);
    for (let i = 0; i < maxKv; i++) {
      const k = readGgufString(buf, offset, readSize);
      if (!k) break;
      offset = k.next;
      if (offset + 4 > readSize) break;
      const vType = buf.readUInt32LE(offset);
      offset += 4;
      if (vType === 8) {
        const s = readGgufString(buf, offset, readSize);
        if (!s) break;
        if (s.value.length <= 240) metadata[k.value] = s.value;
        offset = s.next;
      } else if (vType === 4 && offset + 4 <= readSize) {
        metadata[k.value] = buf.readUInt32LE(offset);
        offset += 4;
      } else if (vType === 5 && offset + 4 <= readSize) {
        metadata[k.value] = buf.readInt32LE(offset);
        offset += 4;
      } else if (vType === 7 && offset + 1 <= readSize) {
        metadata[k.value] = buf.readUInt8(offset) !== 0;
        offset += 1;
      } else {
        const next = skipGgufValue(buf, offset, vType, readSize);
        if (next === null) break;
        offset = next;
      }
    }

    return { valid: true, version, tensorCount, kvCount, metadata };
  } finally {
    fs.closeSync(fd);
  }
}

const GGUF_FILE_TYPE_MAP: Record<number, string> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'Q2_K_S',
  22: 'IQ3_XS',
  23: 'IQ3_XXS',
  24: 'IQ1_S',
  25: 'IQ4_NL',
  26: 'IQ3_S',
  27: 'IQ3_M',
  28: 'IQ2_S',
  29: 'IQ2_M',
  30: 'IQ4_XS',
  31: 'IQ1_M',
  32: 'BF16',
};

interface SafetensorsHeaderInfo {
  valid: boolean;
  tensorCount: number;
  dtypes: string[];
  hasVisionTensors: boolean;
  truncated: boolean;
  error?: string;
}

export function parseSafetensorsHeader(filePath: string): SafetensorsHeaderInfo {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size < 16) {
      return { valid: false, tensorCount: 0, dtypes: [], hasVisionTensors: false, truncated: true, error: 'Arquivo Safetensors menor que o tamanho mínimo.' };
    }
    const lenBuf = Buffer.alloc(8);
    fs.readSync(fd, lenBuf, 0, 8, 0);
    const headerLenBig = lenBuf.readBigUInt64LE(0);
    if (headerLenBig <= 2n || headerLenBig > 64n * 1024n * 1024n) {
      return { valid: false, tensorCount: 0, dtypes: [], hasVisionTensors: false, truncated: true, error: 'Comprimento do cabeçalho Safetensors inválido.' };
    }
    const headerLen = Number(headerLenBig);
    if (8 + headerLen > stat.size) {
      return { valid: false, tensorCount: 0, dtypes: [], hasVisionTensors: false, truncated: true, error: 'Arquivo Safetensors incompleto: o cabeçalho JSON excede o tamanho real do arquivo.' };
    }
    const hdrBuf = Buffer.alloc(headerLen);
    fs.readSync(fd, hdrBuf, 0, headerLen, 8);
    const parsed = JSON.parse(hdrBuf.toString('utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, tensorCount: 0, dtypes: [], hasVisionTensors: false, truncated: false, error: 'Cabeçalho JSON Safetensors malformado.' };
    }

    const dtypes = new Set<string>();
    let tensorCount = 0;
    let maxOffset = 0;
    let hasVisionTensors = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '__metadata__') continue;
      const entry = v as any;
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.data_offsets)) {
        continue;
      }
      tensorCount++;
      if (typeof entry.dtype === 'string') dtypes.add(entry.dtype);
      if (/vision|visual|mm_projector|multi_modal_projector|patch_embed/i.test(k)) {
        hasVisionTensors = true;
      }
      const end = Number(entry.data_offsets[1]);
      if (Number.isFinite(end) && end > maxOffset) maxOffset = end;
    }

    const dataAvailable = stat.size - 8 - headerLen;
    if (tensorCount === 0) {
      return { valid: false, tensorCount: 0, dtypes: [], hasVisionTensors: false, truncated: false, error: 'Arquivo Safetensors não contém tensores válidos.' };
    }
    if (maxOffset > dataAvailable) {
      return {
        valid: false,
        tensorCount,
        dtypes: Array.from(dtypes),
        hasVisionTensors,
        truncated: true,
        error: `Arquivo Safetensors truncado/incompleto: requer ${formatBytesHuman(maxOffset)} de pesos, mas apenas ${formatBytesHuman(dataAvailable)} estão presentes.`,
      };
    }

    return {
      valid: true,
      tensorCount,
      dtypes: Array.from(dtypes),
      hasVisionTensors,
      truncated: false,
    };
  } catch (err: any) {
    return {
      valid: false,
      tensorCount: 0,
      dtypes: [],
      hasVisionTensors: false,
      truncated: false,
      error: `Falha ao validar estrutura Safetensors: ${err?.message || 'JSON inválido'}.`,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function walkFolder(rootDir: string, maxFiles = 200): Array<{ relativePath: string; fullPath: string; sizeBytes: number; isDangerous: boolean }> {
  const out: Array<{ relativePath: string; fullPath: string; sizeBytes: number; isDangerous: boolean }> = [];
  const visit = (dir: string, depth: number) => {
    if (depth > 4 || out.length >= maxFiles) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full, depth + 1);
      } else if (entry.isFile()) {
        const st = fs.statSync(full);
        const ext = path.extname(entry.name).toLowerCase();
        out.push({
          relativePath: path.relative(rootDir, full).replace(/\\/g, '/'),
          fullPath: full,
          sizeBytes: st.size,
          isDangerous: DANGEROUS_EXTENSIONS.has(ext),
        });
      }
    }
  };
  visit(rootDir, 0);
  return out;
}

// ---- Full Inspection Engine ----
export async function inspectLocalModelSource(
  sourcePathRaw: string,
  expectedSha256Raw?: string
): Promise<LocalModelInspectionResult> {
  const sourcePath = String(sourcePathRaw || '').trim();
  const expectedSha256 = (expectedSha256Raw || '').trim().toLowerCase() || null;
  const errors: string[] = [];
  const warnings: string[] = [];

  const baseInvalid = (msg: string): LocalModelInspectionResult => {
    const res: LocalModelInspectionResult = {
      ok: false,
      sourcePath,
      isDirectory: false,
      exists: false,
      empty: true,
      format: 'unknown',
      formatRecognized: false,
      complete: false,
      runtimeCompatible: false,
      compatibleRuntime: 'none',
      runtimeNote: 'Incompatível.',
      name: 'Não identificado',
      family: 'Não identificado',
      version: 'Não identificado',
      quantization: 'Não identificado',
      architecture: 'Não identificado',
      capabilities: [],
      supportsVision: false,
      visionEvidence: 'Não identificado',
      totalSizeBytes: 0,
      estimatedRamBytes: 0,
      hasEnoughDisk: false,
      hasEnoughRam: false,
      memoryWarning: null,
      filesFound: [],
      missingFiles: [],
      dangerousFilesIgnored: [],
      sha256: null,
      sha256MatchesExpected: null,
      integrityStatus: 'invalid',
      integrityNote: msg,
      mmprojRelativePath: null,
      duplicateOf: null,
      errors: [msg],
      warnings,
      diagnosticText: '',
    };
    res.diagnosticText = buildDiagnosticText('Inspeção de modelo local', res.errors, res.warnings, { sourcePath });
    return res;
  };

  if (!sourcePath || sourcePath.includes('\0')) {
    return baseInvalid('Caminho de arquivo ou pasta inválido.');
  }
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) {
    return baseInvalid(`Arquivo ou pasta não encontrado: ${resolved}`);
  }

  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink()) {
    return baseInvalid('Links simbólicos não são permitidos por segurança na importação.');
  }

  const isDirectory = stat.isDirectory();
  const files = isDirectory
    ? walkFolder(resolved)
    : [
        {
          relativePath: path.basename(resolved),
          fullPath: resolved,
          sizeBytes: stat.size,
          isDangerous: DANGEROUS_EXTENSIONS.has(path.extname(resolved).toLowerCase()),
        },
      ];

  const dangerousFilesIgnored = files.filter((f) => f.isDangerous).map((f) => f.relativePath);
  if (dangerousFilesIgnored.length > 0) {
    warnings.push(
      `Segurança: ${dangerousFilesIgnored.length} arquivo(s) executável/script serão ignorados e nunca executados: ${dangerousFilesIgnored.slice(0, 5).join(', ')}.`
    );
  }

  const safeFiles = files.filter((f) => !f.isDangerous);
  const totalSizeBytes = safeFiles.reduce((s, f) => s + f.sizeBytes, 0);
  if (safeFiles.length === 0 || totalSizeBytes === 0) {
    const emptyRes = baseInvalid('O arquivo ou pasta está vazio ou contém apenas arquivos não permitidos.');
    emptyRes.exists = true;
    emptyRes.isDirectory = isDirectory;
    emptyRes.dangerousFilesIgnored = dangerousFilesIgnored;
    return emptyRes;
  }

  const hardware = await getHardwareInfo();
  const runtime = await detectLocalRuntime();

  const ggufFiles = safeFiles.filter((f) => f.relativePath.toLowerCase().endsWith('.gguf'));
  const stFiles = safeFiles.filter((f) => f.relativePath.toLowerCase().endsWith('.safetensors'));
  const indexFile = safeFiles.find((f) => /model\.safetensors\.index\.json$/i.test(f.relativePath));
  const configFile = safeFiles.find((f) => /(^|\/)config\.json$/i.test(f.relativePath));
  const processorFile = safeFiles.find((f) =>
    /(^|\/)(preprocessor_config|processor_config|image_processor)\.json$/i.test(f.relativePath)
  );
  const tokenizerFile = safeFiles.find((f) =>
    /(^|\/)(tokenizer\.json|tokenizer\.model|vocab\.json)$/i.test(f.relativePath)
  );

  let format: LocalModelFormat = 'unknown';
  let formatRecognized = false;
  let complete = true;
  let name = 'Não identificado';
  let family = 'Não identificado';
  let version = 'Não identificado';
  let quantization = 'Não identificado';
  let architecture = 'Não identificado';
  let supportsVision = false;
  let visionEvidence = 'Sem evidência estrutural de visão.';
  let capabilities: LocalModelCapability[] = [];
  let missingFiles: string[] = [];
  let mmprojRelativePath: string | null = null;
  let compatibleRuntime: LocalModelRuntimeId = 'none';
  let runtimeCompatible = false;
  let runtimeNote = 'Formato não reconhecido.';
  let primaryWeightFile: { fullPath: string; relativePath: string; sizeBytes: number } | null = null;
  let sha256: string | null = null;

  // 1) GGUF Inspection
  if (ggufFiles.length > 0) {
    // Separate optional mmproj vision projector from primary model weights
    const mmproj = ggufFiles.find((f) => /mmproj/i.test(path.basename(f.relativePath)));
    const mainGguf = ggufFiles
      .filter((f) => f !== mmproj)
      .sort((a, b) => b.sizeBytes - a.sizeBytes)[0] || ggufFiles[0];

    primaryWeightFile = mainGguf;
    const hdr = parseGgufHeader(mainGguf.fullPath);
    if (!hdr.valid) {
      errors.push(hdr.error || 'Cabeçalho GGUF inválido.');
    } else {
      format = 'gguf';
      formatRecognized = true;
      version = `GGUF v${hdr.version}`;
      const archRaw = String(hdr.metadata['general.architecture'] || '').trim();
      if (archRaw) {
        architecture = archRaw;
        family = archRaw;
      }
      const metaName = String(hdr.metadata['general.name'] || '').trim();
      name = metaName || path.basename(mainGguf.relativePath, '.gguf');
      const fileTypeNum = hdr.metadata['general.file_type'];
      if (typeof fileTypeNum === 'number' && GGUF_FILE_TYPE_MAP[fileTypeNum]) {
        quantization = GGUF_FILE_TYPE_MAP[fileTypeNum];
      } else {
        const qMatch = path.basename(mainGguf.relativePath).match(/(Q\d_[A-Z0-9_]+|IQ\d_[A-Z]+|F16|F32|BF16)/i);
        if (qMatch) quantization = qMatch[1].toUpperCase();
      }

      // Check real vision evidence (never name alone!)
      const hasEmbeddedVision = Object.keys(hdr.metadata).some((k) => /vision|mmproj|clip\./i.test(k));
      const archIsVision = archRaw ? VISION_ARCHITECTURES.has(archRaw.toLowerCase()) : false;
      if (mmproj) {
        const projHdr = parseGgufHeader(mmproj.fullPath);
        if (projHdr.valid) {
          supportsVision = true;
          mmprojRelativePath = mmproj.relativePath;
          visionEvidence = `Projetor multimodal válido encontrado (${mmproj.relativePath}) com ${projHdr.tensorCount} tensores.`;
        } else {
          warnings.push(`Arquivo mmproj detectado (${mmproj.relativePath}), porém inválido: ${projHdr.error}`);
        }
      } else if (hasEmbeddedVision) {
        supportsVision = true;
        visionEvidence = `Metadados estruturais de visão presentes no cabeçalho GGUF (${hdr.tensorCount} tensores).`;
      } else if (archIsVision) {
        warnings.push(
          `Arquitetura "${archRaw}" costuma suportar visão, mas nenhum arquivo projetor (mmproj.gguf) ou metadado visual embutido foi encontrado.`
        );
        visionEvidence = 'Arquitetura multimodal sem projetor mmproj confirmado.';
      }

      capabilities = ['text'];
      if (supportsVision) capabilities.push('vision', 'multimodal');
      if (/coder|code/i.test(name)) capabilities.push('code');

      compatibleRuntime = 'ollama';
      runtimeCompatible = runtime.ollamaRunning;
      runtimeNote = runtime.ollamaRunning
        ? `Compatível com Ollama v${runtime.ollamaVersion || 'local'} (importação real via Modelfile).`
        : 'Formato GGUF suportado pelo Ollama, mas o serviço Ollama não está rodando agora. Instale/inicie o Ollama para ativar.';
    }
  }
  // 2) Safetensors Inspection
  else if (stFiles.length > 0) {
    // Check sharded index completeness
    if (indexFile) {
      try {
        const idx = JSON.parse(fs.readFileSync(indexFile.fullPath, 'utf-8'));
        const weightMap = idx?.weight_map;
        if (weightMap && typeof weightMap === 'object') {
          const requiredShards = new Set<string>(Object.values(weightMap).map((v) => String(v)));
          const presentNames = new Set(stFiles.map((f) => path.basename(f.relativePath)));
          for (const shard of requiredShards) {
            if (!presentNames.has(path.basename(shard))) {
              missingFiles.push(shard);
            }
          }
        }
      } catch {
        warnings.push('Não foi possível ler model.safetensors.index.json.');
      }
    }

    // Validate all safetensors files (truncated check)
    let anyVisionTensor = false;
    let firstDtype = '';
    let validCount = 0;
    for (const sf of stFiles) {
      const info = parseSafetensorsHeader(sf.fullPath);
      if (!info.valid) {
        complete = false;
        errors.push(`${sf.relativePath}: ${info.error}`);
      } else {
        validCount++;
        if (info.hasVisionTensors) anyVisionTensor = true;
        if (!firstDtype && info.dtypes.length > 0) firstDtype = info.dtypes[0];
      }
    }

    if (validCount > 0) {
      format = 'safetensors';
      formatRecognized = true;
      primaryWeightFile = stFiles.sort((a, b) => b.sizeBytes - a.sizeBytes)[0];
      quantization = firstDtype || 'Não identificado';
      name = isDirectory ? path.basename(resolved) : path.basename(primaryWeightFile.relativePath, '.safetensors');

      if (!configFile) {
        missingFiles.push('config.json');
      } else {
        try {
          const cfg = JSON.parse(fs.readFileSync(configFile.fullPath, 'utf-8'));
          if (typeof cfg?.model_type === 'string') family = cfg.model_type;
          if (Array.isArray(cfg?.architectures) && cfg.architectures[0]) {
            architecture = String(cfg.architectures[0]);
          }
          if (typeof cfg?._name_or_path === 'string' && cfg._name_or_path.trim()) {
            name = cfg._name_or_path.split('/').pop() || name;
          }
          const cfgHasVision = Boolean(
            cfg?.vision_config ||
              cfg?.visual ||
              cfg?.mm_vision_tower ||
              cfg?.image_token_index ||
              VISION_CONFIG_CLASSES.some((re) => re.test(architecture))
          );
          if (cfgHasVision && (anyVisionTensor || Boolean(processorFile))) {
            supportsVision = true;
            visionEvidence = `config.json (${architecture}) + ${processorFile ? processorFile.relativePath : 'tensores visuais confirmados'}.`;
          } else if (cfgHasVision && !processorFile) {
            missingFiles.push('preprocessor_config.json / processor_config.json');
            warnings.push('Configuração indica visão, mas falta o processador de imagem (preprocessor_config.json).');
            visionEvidence = 'Arquitetura visual detectada, porém processador de imagem ausente.';
          }
        } catch {
          warnings.push('config.json presente, mas inválido.');
        }
      }

      if (!tokenizerFile) {
        warnings.push('Arquivo de tokenizer (tokenizer.json / tokenizer.model) não encontrado na pasta.');
      }

      if (missingFiles.length > 0) {
        complete = false;
        errors.push(`Arquivos obrigatórios ausentes: ${missingFiles.join(', ')}.`);
      }

      capabilities = ['text'];
      if (supportsVision) capabilities.push('vision', 'multimodal');
      if (/coder|code/i.test(name)) capabilities.push('code');

      compatibleRuntime = 'safetensors_adapter';
      runtimeCompatible = false; // Honest: Ollama does NOT run raw Safetensors directly without conversion
      runtimeNote =
        'Safetensors validado e salvo com estrutura preservada. O Ollama não executa Safetensors diretamente sem conversão prévia para GGUF ou runtime Python/Transformers.';
    }
  } else {
    errors.push(
      'Formato não suportado ou não reconhecido. Formatos seguros aceitos: GGUF (.gguf) e Safetensors (.safetensors).'
    );
  }

  // SHA-256 computation for files up to 12 GB (streams cleanly without RAM spike)
  let sha256MatchesExpected: boolean | null = null;
  let integrityStatus: LocalModelInspectionResult['integrityStatus'] = 'invalid';
  let integrityNote = 'Arquivo não reconhecido ou inválido.';
  if (formatRecognized && primaryWeightFile && primaryWeightFile.sizeBytes <= 12 * 1024 ** 3) {
    try {
      sha256 = await computeFileSha256(primaryWeightFile.fullPath);
      if (expectedSha256) {
        sha256MatchesExpected = sha256 === expectedSha256;
        if (sha256MatchesExpected) {
          integrityStatus = 'verified_sha256';
          integrityNote = 'Checksum SHA-256 confirmado com o valor oficial fornecido.';
        } else {
          integrityStatus = 'mismatch_sha256';
          integrityNote = 'ALERTA: o SHA-256 calculado NÃO corresponde ao checksum oficial informado.';
          errors.push(integrityNote);
        }
      } else {
        integrityStatus = 'structural_only';
        integrityNote =
          'Verificação estrutural concluída. Sem checksum SHA-256 oficial fornecido, a autenticidade da origem não foi confirmada.';
      }
    } catch (err: any) {
      integrityStatus = 'structural_only';
      integrityNote = `Não foi possível calcular SHA-256: ${err?.message || 'erro de leitura'}.`;
    }
  } else if (formatRecognized) {
    integrityStatus = 'structural_only';
    integrityNote = 'Arquivo muito grande para cálculo imediato de SHA-256 antes da cópia; verificação estrutural concluída.';
  }

  // Memory & Disk estimates
  const estimatedRamBytes =
    format === 'safetensors' ? Math.round(totalSizeBytes * 1.4) : Math.round(totalSizeBytes * 1.25);
  const hasEnoughDisk = hardware.diskFreeBytes === 0 ? true : hardware.diskFreeBytes > totalSizeBytes + 500 * 1024 * 1024;
  const hasEnoughRam = hardware.ramFreeBytes > estimatedRamBytes || hardware.ramTotalBytes > estimatedRamBytes * 1.15;

  let memoryWarning: string | null = null;
  if (!hasEnoughDisk) {
    errors.push(
      `Espaço em disco insuficiente: necessário ~${formatBytesHuman(totalSizeBytes + 500 * 1024 * 1024)}, disponível ${formatBytesHuman(hardware.diskFreeBytes)}.`
    );
  }
  if (!hasEnoughRam) {
    memoryWarning = `Memória RAM apertada: este modelo pode exigir ~${formatBytesHuman(estimatedRamBytes)}, mas você possui ${formatBytesHuman(hardware.ramFreeBytes)} livres (${formatBytesHuman(hardware.ramTotalBytes)} totais). Pode ficar lento ou não carregar.`;
    warnings.push(memoryWarning);
  } else if (!hardware.gpuName) {
    memoryWarning = 'Nenhuma GPU NVIDIA detectada — o modelo será executado em CPU (pode responder mais devagar).';
    warnings.push(memoryWarning);
  }

  // Duplicate detection against installed library
  const library = readLibrary();
  const norm = normalizeName(name);
  const dup = library.find(
    (m) => (sha256 && m.sha256 && m.sha256 === sha256) || (normalizeName(m.name) === norm && Math.abs(m.sizeBytes - totalSizeBytes) < 1024)
  );
  const duplicateOf = dup
    ? { id: dup.id, name: dup.name, installedAt: dup.installedAt, sizeBytes: dup.sizeBytes }
    : null;

  const ok = formatRecognized && complete && hasEnoughDisk && integrityStatus !== 'mismatch_sha256' && errors.length === 0;
  const diagnosticText = buildDiagnosticText('Inspeção de modelo local', errors, warnings, {
    sourcePath,
    format,
    name,
    architecture,
    size: formatBytesHuman(totalSizeBytes),
    estimatedRam: formatBytesHuman(estimatedRamBytes),
    diskFree: formatBytesHuman(hardware.diskFreeBytes),
    ramFree: formatBytesHuman(hardware.ramFreeBytes),
    ollamaRunning: String(runtime.ollamaRunning),
    sha256: sha256 || 'n/a',
  });

  return {
    ok,
    sourcePath,
    isDirectory,
    exists: true,
    empty: false,
    format,
    formatRecognized,
    complete,
    runtimeCompatible,
    compatibleRuntime,
    runtimeNote,
    name,
    family,
    version,
    quantization,
    architecture,
    capabilities,
    supportsVision,
    visionEvidence,
    totalSizeBytes,
    estimatedRamBytes,
    hasEnoughDisk,
    hasEnoughRam,
    memoryWarning,
    filesFound: safeFiles.slice(0, 60).map((f) => ({ relativePath: f.relativePath, sizeBytes: f.sizeBytes })),
    missingFiles,
    dangerousFilesIgnored,
    sha256,
    sha256MatchesExpected,
    integrityStatus,
    integrityNote,
    mmprojRelativePath,
    duplicateOf,
    errors,
    warnings,
    diagnosticText,
  };
}

function buildDiagnosticText(
  title: string,
  errors: string[],
  warnings: string[],
  meta: Record<string, string>
): string {
  const lines = [
    `=== TROPA AI 5.0 — Diagnóstico: ${title} ===`,
    `Data: ${new Date().toISOString()}`,
    `SO: ${process.platform} (${process.arch})`,
    ...Object.entries(meta).map(([k, v]) => `${k}: ${v}`),
  ];
  if (errors.length > 0) lines.push('', 'Erros:', ...errors.map((e) => `- ${e}`));
  if (warnings.length > 0) lines.push('', 'Avisos:', ...warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

// ---- Async Copy with Real Progress ----
async function copyFileWithProgress(
  src: string,
  dest: string,
  signal: AbortSignal,
  onChunk: (bytes: number) => void
): Promise<void> {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  return new Promise((resolve, reject) => {
    const read = fs.createReadStream(src, { highWaterMark: 1024 * 1024 });
    const write = fs.createWriteStream(dest);
    const onAbort = () => {
      read.destroy();
      write.destroy();
      reject(new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    read.on('data', (chunk) => onChunk(Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk)));
    read.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      write.destroy();
      reject(err);
    });
    write.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      read.destroy();
      reject(err);
    });
    write.on('finish', () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
    read.pipe(write);
  });
}

// ---- Ollama Registration Helper ----
export async function registerGgufWithOllama(entry: LocalModelEntry): Promise<{ ok: boolean; ollamaTag?: string; error?: string }> {
  const runtime = await detectLocalRuntime();
  if (!runtime.ollamaRunning) {
    return {
      ok: false,
      error: 'Ollama não está instalado ou não está em execução em 127.0.0.1:11434.',
    };
  }
  if (entry.format !== 'gguf' || !entry.entryFileRelative) {
    return {
      ok: false,
      error: 'Somente arquivos GGUF podem ser importados diretamente pelo Ollama. Safetensors exige conversão prévia.',
    };
  }
  const weightAbs = path.join(entry.managedPath, entry.entryFileRelative);
  if (!isConfinedToDir(weightAbs, getModelsRootDir()) || !fs.existsSync(weightAbs)) {
    return { ok: false, error: 'Arquivo de peso gerenciado não encontrado.' };
  }

  const tag = `tropa-${sanitizeId(entry.name)}:latest`;
  let modelfile = `FROM "${weightAbs.replace(/"/g, '\\"')}"\n`;
  if (entry.mmprojRelativePath) {
    const mmAbs = path.join(entry.managedPath, entry.mmprojRelativePath);
    if (isConfinedToDir(mmAbs, getModelsRootDir()) && fs.existsSync(mmAbs)) {
      modelfile += `FROM "${mmAbs.replace(/"/g, '\\"')}"\n`;
    }
  }

  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: tag, modelfile, stream: false }),
      signal: AbortSignal.timeout(120_000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || `Erro HTTP ${res.status} ao registrar no Ollama.` };
    }
    return { ok: true, ollamaTag: tag };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha de comunicação com o Ollama.' };
  }
}

// ---- Start Real Async Import Job ----
export async function startImportJob(params: {
  sourcePath: string;
  duplicateAction?: 'use_existing' | 'update' | 'keep_both';
  expectedSha256?: string;
  autoRegisterRuntime?: boolean;
}): Promise<{ ok: boolean; job?: LocalTransferJob; existingModel?: LocalModelEntry; inspection?: LocalModelInspectionResult; error?: string }> {
  const inspection = await inspectLocalModelSource(params.sourcePath, params.expectedSha256);
  if (!inspection.ok) {
    return {
      ok: false,
      inspection,
      error: inspection.errors[0] || 'Modelo inválido ou incompleto.',
    };
  }

  // Handle duplicate policy (never silently overwrite!)
  if (inspection.duplicateOf) {
    const action = params.duplicateAction;
    if (!action) {
      return {
        ok: false,
        inspection,
        error: `Modelo duplicado detectado: "${inspection.duplicateOf.name}". Escolha usar o existente, atualizar ou manter ambas.`,
      };
    }
    if (action === 'use_existing') {
      const existing = readLibrary().find((m) => m.id === inspection.duplicateOf!.id);
      return { ok: true, existingModel: existing, inspection };
    }
  }

  const root = ensureModelsRoot();
  const jobId = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const modelId =
    params.duplicateAction === 'update' && inspection.duplicateOf
      ? inspection.duplicateOf.id
      : `${sanitizeId(inspection.name)}-${Date.now().toString(36)}`;
  const stagingPath = path.join(getStagingDir(), jobId);
  const finalPath = path.join(root, modelId);

  const job: LocalTransferJob = {
    id: jobId,
    kind: 'import',
    modelName: inspection.name,
    status: 'running',
    progressPct: 0,
    bytesDone: 0,
    bytesTotal: inspection.totalSizeBytes,
    speedBytesPerSec: 0,
    message: 'Copiando arquivos para a pasta gerenciada do TROPA AI...',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    canPause: false,
    canResume: true,
    sourcePath: inspection.sourcePath,
    stagingPath,
  };
  activeJobs.set(jobId, job);
  persistJobs();

  const abortCtrl = new AbortController();
  jobControllers.set(jobId, { abort: () => abortCtrl.abort() });

  // Run asynchronously so UI never blocks
  void (async () => {
    const startedMs = Date.now();
    try {
      await fs.promises.mkdir(stagingPath, { recursive: true });
      const resolvedSrc = path.resolve(inspection.sourcePath);
      const srcFiles = inspection.isDirectory
        ? walkFolder(resolvedSrc).filter((f) => !f.isDangerous)
        : [
            {
              relativePath: path.basename(resolvedSrc),
              fullPath: resolvedSrc,
              sizeBytes: inspection.totalSizeBytes,
              isDangerous: false,
            },
          ];

      let done = 0;
      let lastSaveMs = 0;
      for (const f of srcFiles) {
        const dest = path.join(stagingPath, f.relativePath);
        if (!isConfinedToDir(dest, stagingPath)) {
          throw new Error(`Caminho inválido ignorado: ${f.relativePath}`);
        }
        await copyFileWithProgress(f.fullPath, dest, abortCtrl.signal, (chunkBytes) => {
          done += chunkBytes;
          const elapsedSec = Math.max(0.1, (Date.now() - startedMs) / 1000);
          job.bytesDone = Math.min(done, inspection.totalSizeBytes);
          job.progressPct = Math.min(92, Math.round((job.bytesDone / Math.max(1, inspection.totalSizeBytes)) * 92));
          job.speedBytesPerSec = Math.round(job.bytesDone / elapsedSec);
          job.updatedAt = new Date().toISOString();
          if (Date.now() - lastSaveMs > 750) {
            lastSaveMs = Date.now();
            persistJobs();
          }
        });
      }

      // Verify after copy
      job.status = 'verifying';
      job.message = 'Verificando integridade após a cópia...';
      job.progressPct = 94;
      job.updatedAt = new Date().toISOString();
      persistJobs();

      const copiedPrimary = inspection.filesFound
        .filter((f) => f.relativePath.endsWith('.gguf') || f.relativePath.endsWith('.safetensors'))
        .sort((a, b) => b.sizeBytes - a.sizeBytes)[0];

      const postSha =
        copiedPrimary && copiedPrimary.sizeBytes <= 12 * 1024 ** 3
          ? await computeFileSha256(path.join(stagingPath, copiedPrimary.relativePath))
          : inspection.sha256;

      if (inspection.sha256 && postSha && inspection.sha256 !== postSha) {
        throw new Error('Falha de integridade após a cópia: o SHA-256 do arquivo copiado difere do original.');
      }

      // Atomic swap into managed models directory (never destroys user's original!)
      if (params.duplicateAction === 'update' && fs.existsSync(finalPath)) {
        const backupPath = `${finalPath}.bak-${Date.now()}`;
        await fs.promises.rename(finalPath, backupPath);
        try {
          await fs.promises.rename(stagingPath, finalPath);
          fs.rmSync(backupPath, { recursive: true, force: true });
        } catch (renameErr) {
          await fs.promises.rename(backupPath, finalPath).catch(() => {});
          throw renameErr;
        }
      } else {
        await fs.promises.rename(stagingPath, finalPath);
      }

      // Write per-model manifest
      const entryFileRelative =
        inspection.format === 'gguf'
          ? inspection.filesFound
              .filter((f) => f.relativePath.toLowerCase().endsWith('.gguf') && !/mmproj/i.test(f.relativePath))
              .sort((a, b) => b.sizeBytes - a.sizeBytes)[0]?.relativePath || copiedPrimary?.relativePath || null
          : copiedPrimary?.relativePath || null;

      const entry: LocalModelEntry = {
        id: modelId,
        name: inspection.name,
        family: inspection.family,
        version: inspection.version,
        quantization: inspection.quantization,
        architecture: inspection.architecture,
        format: inspection.format,
        runtime: inspection.compatibleRuntime,
        ollamaTag: null,
        capabilities: inspection.capabilities,
        supportsVision: inspection.supportsVision,
        visionEvidence: inspection.visionEvidence,
        sizeBytes: inspection.totalSizeBytes,
        estimatedRamBytes: inspection.estimatedRamBytes,
        managedPath: finalPath,
        entryFileRelative,
        mmprojRelativePath: inspection.mmprojRelativePath,
        sha256: postSha,
        integrityStatus: inspection.integrityStatus,
        integrityNote: inspection.integrityNote,
        status: inspection.format === 'safetensors' ? 'needs_conversion' : 'needs_runtime',
        sourceOrigin: inspection.isDirectory ? 'import_folder' : 'import_file',
        installedAt: new Date().toISOString(),
      };

      // Optional real runtime registration (Ollama for GGUF)
      if (params.autoRegisterRuntime !== false && entry.format === 'gguf') {
        job.status = 'registering';
        job.message = 'Registrando modelo GGUF no runtime local (Ollama)...';
        job.progressPct = 97;
        persistJobs();
        const reg = await registerGgufWithOllama(entry);
        if (reg.ok && reg.ollamaTag) {
          entry.ollamaTag = reg.ollamaTag;
          entry.status = 'ready';
        } else {
          entry.status = 'needs_runtime';
          entry.lastError = reg.error;
        }
      }

      fs.writeFileSync(path.join(finalPath, 'manifest.json'), JSON.stringify(entry, null, 2), 'utf-8');

      const lib = readLibrary().filter((m) => m.id !== entry.id);
      lib.unshift(entry);
      writeLibrary(lib);

      job.status = 'completed';
      job.progressPct = 100;
      job.resultModelId = entry.id;
      job.message =
        entry.status === 'ready'
          ? 'Importado, verificado e pronto no Ollama!'
          : entry.format === 'safetensors'
            ? 'Safetensors importado e verificado. Requer conversão para GGUF para rodar no Ollama.'
            : 'Arquivos importados com segurança. Inicie/instale o Ollama para ativar o modelo.';
      job.updatedAt = new Date().toISOString();
      persistJobs();
    } catch (err: any) {
      if (err?.message === 'ABORTED') {
        job.status = 'canceled';
        job.message = 'Importação cancelada pelo usuário.';
      } else {
        job.status = 'failed';
        job.error = err?.message || 'Erro durante a importação.';
        job.message = job.error || 'Falha na importação.';
        job.diagnosticText = buildDiagnosticText('Falha na importação', [job.message], [], {
          modelName: inspection.name,
          sourcePath: inspection.sourcePath,
        });
      }
      job.updatedAt = new Date().toISOString();
      persistJobs();
      // Keep staging clean only when explicitly canceled
      if (job.status === 'canceled' && fs.existsSync(stagingPath)) {
        fs.rmSync(stagingPath, { recursive: true, force: true });
      }
    } finally {
      jobControllers.delete(jobId);
    }
  })();

  return { ok: true, job, inspection };
}

// ---- Download Official Model via Ollama Pull OR Allowlisted HTTPS ----
export function isAllowedDownloadUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export async function startCatalogDownloadJob(catalogId: string): Promise<{ ok: boolean; job?: LocalTransferJob; error?: string }> {
  const item = OFFICIAL_LOCAL_CATALOG.find((c) => c.id === catalogId);
  if (!item) {
    return { ok: false, error: 'Modelo não encontrado no catálogo oficial.' };
  }
  return startOllamaPullJob({
    ollamaTag: item.ollamaTag,
    displayName: item.name,
    catalogId: item.id,
    approxSizeBytes: item.approxSizeBytes,
    approxRamGb: item.approxRamGb,
    officialUrl: item.officialUrl,
    license: item.license,
  });
}

export async function startOllamaPullJob(params: {
  ollamaTag: string;
  displayName?: string;
  catalogId?: string;
  approxSizeBytes?: number;
  approxRamGb?: number;
  officialUrl?: string;
  license?: string;
}): Promise<{ ok: boolean; job?: LocalTransferJob; error?: string }> {
  const validated = validateOllamaTag(params.ollamaTag);
  if (!validated.ok) return { ok: false, error: validated.error };
  const tag = validated.tag;
  const cat = params.catalogId
    ? OFFICIAL_LOCAL_CATALOG.find((c) => c.id === params.catalogId)
    : OFFICIAL_LOCAL_CATALOG.find((c) => c.ollamaTag === tag);
  const displayName = (params.displayName || cat?.name || tag).trim();

  const runtime = await detectLocalRuntime();
  if (!runtime.ollamaRunning) {
    return {
      ok: false,
      error: `Para baixar "${displayName}" (${tag}), o Ollama precisa estar instalado e rodando (${OLLAMA_INSTALL_URL}).`,
    };
  }

  const hardware = await getHardwareInfo();
  const approxSize = params.approxSizeBytes || cat?.approxSizeBytes || 0;
  if (hardware.diskFreeBytes > 0 && approxSize > 0 && hardware.diskFreeBytes < approxSize) {
    return {
      ok: false,
      error: `Espaço livre insuficiente em disco: disponível ${formatBytesHuman(hardware.diskFreeBytes)}, estimado para "${displayName}": ${formatBytesHuman(approxSize)}.`,
    };
  }

  // Prevent duplicate simultaneous pulls of the exact same tag
  for (const existing of activeJobs.values()) {
    if (existing.ollamaTag === tag && (existing.status === 'running' || existing.status === 'verifying')) {
      return { ok: true, job: existing };
    }
  }

  const jobId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const job: LocalTransferJob = {
    id: jobId,
    kind: 'download',
    modelName: displayName,
    ollamaTag: tag,
    status: 'running',
    progressPct: 0,
    bytesDone: 0,
    bytesTotal: approxSize,
    speedBytesPerSec: 0,
    message: `Conectando ao Ollama para baixar "${tag}"...`,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    canPause: true,
    canResume: true,
    catalogId: params.catalogId || cat?.id,
  };
  activeJobs.set(jobId, job);
  persistJobs();

  const abortCtrl = new AbortController();
  jobControllers.set(jobId, {
    abort: () => abortCtrl.abort(),
    pause: () => abortCtrl.abort(),
  });

  void (async () => {
    const startedMs = Date.now();
    try {
      const res = await fetch(`${OLLAMA_ENDPOINT}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: tag, stream: true }),
        signal: abortCtrl.signal,
      });
      if (!res.ok || !res.body) {
        const errBody: any = await res.json().catch(() => ({}));
        throw new Error(
          errBody?.error || `Erro HTTP ${res.status} ao iniciar download de "${tag}" no Ollama.`
        );
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let lastPersist = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          let evt: any;
          try {
            evt = JSON.parse(line);
          } catch {
            continue;
          }
          if (evt?.error) throw new Error(String(evt.error));
          if (typeof evt?.status === 'string') job.message = evt.status;
          if (typeof evt?.completed === 'number' && typeof evt?.total === 'number' && evt.total > 0) {
            job.bytesDone = evt.completed;
            job.bytesTotal = evt.total;
            job.progressPct = Math.min(98, Math.round((evt.completed / evt.total) * 100));
            const elapsed = Math.max(0.1, (Date.now() - startedMs) / 1000);
            job.speedBytesPerSec = Math.round(evt.completed / elapsed);
          }
          job.updatedAt = new Date().toISOString();
          if (Date.now() - lastPersist > 650) {
            lastPersist = Date.now();
            persistJobs();
          }
        }
      }

      // Confirm REAL installation in Ollama /api/tags BEFORE marking installed!
      job.status = 'verifying';
      job.progressPct = 99;
      job.message = `Confirmando instalação real de "${tag}" no Ollama...`;
      job.updatedAt = new Date().toISOString();
      persistJobs();

      const tagsNow = await probeOllamaTagsFull();
      const normalizedTarget = tag.includes(':') ? tag : `${tag}:latest`;
      const installedTagObj = tagsNow.find((t) => t.name === tag || t.name === normalizedTarget);
      if (!installedTagObj) {
        throw new Error(
          `O download terminou, mas "${tag}" não apareceu em /api/tags do Ollama. Verifique espaço em disco ou tente novamente.`
        );
      }

      const realTag = installedTagObj.name;
      const showInfo = await inspectOllamaModelShow(realTag);
      const sizeBytes = installedTagObj.size || job.bytesTotal || approxSize;
      const supportsVision = showInfo ? showInfo.supportsVision : Boolean(cat?.supportsVision);
      const capabilities: LocalModelCapability[] = showInfo
        ? showInfo.capabilities
        : cat?.capabilities || ['text'];
      const compat = evaluateModelCompatibility(
        {
          sizeBytes,
          supportsVision,
          parameterSize: showInfo?.parameterSize || installedTagObj.details?.parameter_size || null,
          contextLength: showInfo?.contextLength || null,
          approxRamGbHint: params.approxRamGb || cat?.approxRamGb,
        },
        await getHardwareInfo()
      );

      const modelId = `ollama-${sanitizeId(realTag)}`;
      const entry: LocalModelEntry = {
        id: modelId,
        name: cat?.name || realTag,
        family: showInfo?.family || installedTagObj.details?.family || cat?.developer || 'Ollama',
        families: showInfo?.families || installedTagObj.details?.families || undefined,
        version: realTag,
        quantization: showInfo?.quantization || installedTagObj.details?.quantization_level || 'Gerenciada pelo Ollama',
        architecture: showInfo?.architecture || installedTagObj.details?.family || 'ollama',
        parameterSize: showInfo?.parameterSize || installedTagObj.details?.parameter_size || null,
        contextLength: showInfo?.contextLength || null,
        rawCapabilities: showInfo?.rawCapabilities || undefined,
        metadataSource: showInfo ? 'ollama_show' : 'catalog_fallback',
        format: 'ollama_managed',
        runtime: 'ollama',
        ollamaTag: realTag,
        capabilities,
        supportsVision,
        visionEvidence: showInfo
          ? showInfo.visionEvidence
          : supportsVision
            ? 'Suporte multimodal informado pelo catálogo (execute /api/show ou teste para confirmar).'
            : 'Metadados ainda não confirmados.',
        sizeBytes,
        estimatedRamBytes: compat.estimatedRuntimeRamBytes,
        compatibility: compat,
        managedPath: path.join(getModelsRootDir(), modelId),
        entryFileRelative: null,
        mmprojRelativePath: null,
        sha256: null,
        integrityStatus: 'structural_only',
        integrityNote: 'Baixado e confirmado em /api/tags do Ollama local.',
        status: 'ready',
        sourceOrigin: 'download_ollama',
        sourceUrl: params.officialUrl || cat?.officialUrl || `https://ollama.com/library/${realTag.split(':')[0]}`,
        license: showInfo?.license || params.license || cat?.license,
        installedAt: installedTagObj.modifiedAt || new Date().toISOString(),
      };
      const lib = readLibrary().filter((m) => m.id !== entry.id && m.ollamaTag !== realTag);
      lib.unshift(entry);
      writeLibrary(lib);

      job.status = 'completed';
      job.progressPct = 100;
      job.bytesDone = sizeBytes;
      job.bytesTotal = sizeBytes;
      job.resultModelId = entry.id;
      job.ollamaTag = realTag;
      job.message = `Instalado e confirmado no Ollama (${realTag}).`;
      job.updatedAt = new Date().toISOString();
      persistJobs();
    } catch (err: any) {
      if (job.status === 'paused') {
        job.message = 'Download pausado. Clique em Retomar para continuar de onde parou (Ollama preserva camadas já baixadas).';
      } else if (job.status === 'canceled' || err?.name === 'AbortError') {
        job.status = 'canceled';
        job.message = 'Download cancelado.';
      } else {
        job.status = 'failed';
        job.error = err?.message || 'Erro de conexão durante o download.';
        job.message = job.error || 'Falha no download.';
      }
      job.updatedAt = new Date().toISOString();
      persistJobs();
    } finally {
      jobControllers.delete(jobId);
    }
  })();

  return { ok: true, job };
}

export function controlTransferJob(
  jobId: string,
  action: 'pause' | 'resume' | 'cancel'
): { ok: boolean; job?: LocalTransferJob; error?: string } {
  const job = activeJobs.get(jobId);
  if (!job) return { ok: false, error: 'Tarefa não encontrada.' };

  if (action === 'pause') {
    job.status = 'paused';
    job.message = 'Pausando...';
    job.updatedAt = new Date().toISOString();
    jobControllers.get(jobId)?.pause?.();
    persistJobs();
    return { ok: true, job };
  }
  if (action === 'cancel') {
    job.status = 'canceled';
    job.message = 'Cancelando...';
    job.updatedAt = new Date().toISOString();
    jobControllers.get(jobId)?.abort();
    persistJobs();
    return { ok: true, job };
  }
  if (action === 'resume') {
    if (job.kind === 'download' && (job.catalogId || job.ollamaTag)) {
      const catId = job.catalogId;
      const tag = job.ollamaTag;
      const name = job.modelName;
      activeJobs.delete(jobId);
      persistJobs();
      if (catId) {
        void startCatalogDownloadJob(catId);
      } else if (tag) {
        void startOllamaPullJob({ ollamaTag: tag, displayName: name });
      }
      return { ok: true, job };
    }
    if (job.kind === 'import' && job.sourcePath) {
      activeJobs.delete(jobId);
      persistJobs();
      void startImportJob({ sourcePath: job.sourcePath, duplicateAction: 'keep_both' });
      return { ok: true, job };
    }
    return { ok: false, error: 'Não é possível retomar esta tarefa automaticamente.' };
  }
  return { ok: false, error: 'Ação inválida.' };
}

// ---- Local Runtime Operations (Load, Unload, Test, Remove) ----
export async function unloadLocalModel(modelId: string): Promise<{ ok: boolean; error?: string }> {
  const lib = readLibrary();
  const model = lib.find((m) => m.id === modelId);
  if (!model) return { ok: false, error: 'Modelo não encontrado na biblioteca.' };
  if (!model.ollamaTag) return { ok: true };
  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model.ollamaTag, prompt: '', keep_alive: 0 }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, error: `Erro HTTP ${res.status} ao descarregar.` };
    model.status = 'ready';
    writeLibrary(lib);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Ollama indisponível para descarregar o modelo.' };
  }
}

export async function removeLocalModel(modelId: string): Promise<{
  ok: boolean;
  removedId?: string;
  removedTag?: string | null;
  ollamaConfirmedRemoved?: boolean;
  error?: string;
}> {
  const lib = readLibrary();
  const idx = lib.findIndex((m) => m.id === modelId || m.ollamaTag === modelId);
  if (idx === -1) return { ok: false, error: 'Modelo não encontrado na biblioteca.' };
  const model = lib[idx];
  let ollamaConfirmedRemoved = true;

  if (model.ollamaTag) {
    // Check if Ollama is running and actually holds this tag
    const runtime = await detectLocalRuntime();
    const tagPresentBefore = runtime.ollamaRunning && runtime.installedTags.includes(model.ollamaTag);

    if (runtime.ollamaRunning && tagPresentBefore) {
      // Unload first if currently loaded in memory
      await unloadLocalModel(model.id).catch(() => {});

      try {
        const delRes = await fetch(`${OLLAMA_ENDPOINT}/api/delete`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: model.ollamaTag }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!delRes.ok && delRes.status !== 404) {
          const errBody: any = await delRes.json().catch(() => ({}));
          return {
            ok: false,
            error: `Ollama recusou excluir "${model.ollamaTag}": ${errBody?.error || `HTTP ${delRes.status}`}.`,
          };
        }
      } catch (err: any) {
        return {
          ok: false,
          error: `Não foi possível remover "${model.ollamaTag}" do Ollama: ${err?.message || 'falha de comunicação'}.`,
        };
      }

      // Confirm deletion against live /api/tags (no ghost models!)
      const tagsAfter = await probeOllamaTagsFull();
      if (tagsAfter.some((t) => t.name === model.ollamaTag)) {
        return {
          ok: false,
          error: `A exclusão foi solicitada, mas "${model.ollamaTag}" ainda consta instalado no Ollama.`,
        };
      }
      ollamaConfirmedRemoved = true;
    } else if (!runtime.ollamaRunning && (model.sourceOrigin === 'ollama_detected' || model.sourceOrigin === 'download_ollama')) {
      return {
        ok: false,
        error: `Para remover "${model.ollamaTag}" completamente do disco, inicie o Ollama em 127.0.0.1:11434 e tente novamente.`,
      };
    }
  }

  // Delete ONLY inside TROPA managed directory and NEVER if shared by another entry
  const root = getModelsRootDir();
  const remaining = lib.filter((_, i) => i !== idx);
  const pathSharedByOther = remaining.some((other) => other.managedPath && other.managedPath === model.managedPath);
  if (!pathSharedByOther && model.managedPath && isConfinedToDir(model.managedPath, root) && model.managedPath !== root) {
    if (fs.existsSync(model.managedPath)) {
      fs.rmSync(model.managedPath, { recursive: true, force: true });
    }
  }

  // Clean up related stale/canceled/failed jobs (never deletes user chats/settings!)
  for (const [jid, job] of activeJobs.entries()) {
    const matchesModel =
      job.resultModelId === model.id ||
      (model.ollamaTag && job.ollamaTag === model.ollamaTag) ||
      job.modelName === model.name;
    if (matchesModel && job.status !== 'running') {
      if (job.stagingPath && isConfinedToDir(job.stagingPath, getStagingDir()) && fs.existsSync(job.stagingPath)) {
        fs.rmSync(job.stagingPath, { recursive: true, force: true });
      }
      activeJobs.delete(jid);
    }
  }
  persistJobs();

  writeLibrary(remaining);
  return {
    ok: true,
    removedId: model.id,
    removedTag: model.ollamaTag,
    ollamaConfirmedRemoved,
  };
}

export async function testLocalModel(modelId: string): Promise<LocalModelTestResult> {
  const testedAt = new Date().toISOString();
  const lib = readLibrary();
  const model = lib.find((m) => m.id === modelId);
  if (!model) {
    return {
      ok: false,
      modelId,
      kind: 'text',
      prompt: '',
      responseText: '',
      latencyMs: 0,
      error: 'Modelo não encontrado na biblioteca.',
      diagnosticText: `Modelo "${modelId}" ausente em library.json.`,
      testedAt,
    };
  }
  const kind: 'text' | 'vision' = model.supportsVision ? 'vision' : 'text';
  const prompt =
    kind === 'vision'
      ? 'Descreva em uma frase qual cor predomina nesta imagem de teste.'
      : 'Responda apenas: OK, estou funcionando localmente.';

  if (!model.ollamaTag) {
    const err =
      model.format === 'safetensors'
        ? 'Modelo Safetensors ainda não possui runtime Python/Transformers conectado diretamente. Converta para GGUF ou use um modelo GGUF/Ollama.'
        : 'Este modelo ainda não está registrado no Ollama. Verifique se o Ollama está aberto e clique em "Registrar no Ollama".';
    return {
      ok: false,
      modelId,
      kind,
      prompt,
      responseText: '',
      latencyMs: 0,
      error: err,
      diagnosticText: buildDiagnosticText('Teste de modelo local', [err], [], {
        model: model.name,
        format: model.format,
        runtime: model.runtime,
      }),
      testedAt,
    };
  }

  const start = Date.now();
  try {
    const body: any = {
      model: model.ollamaTag,
      stream: false,
      messages: [
        kind === 'vision'
          ? { role: 'user', content: prompt, images: [TEST_RED_PNG_BASE64] }
          : { role: 'user', content: prompt },
      ],
    };
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
    const data: any = await res.json().catch(() => ({}));
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const err = data?.error || `Erro HTTP ${res.status} no runtime local.`;
      model.lastTestedAt = testedAt;
      model.lastTestOk = false;
      model.lastError = err;
      writeLibrary(lib);
      return {
        ok: false,
        modelId,
        kind,
        prompt,
        responseText: '',
        latencyMs,
        error: err,
        diagnosticText: buildDiagnosticText('Falha no teste do modelo local', [err], [], {
          model: model.name,
          ollamaTag: model.ollamaTag,
          kind,
        }),
        testedAt,
      };
    }

    const responseText = String(data?.message?.content || '').trim();
    const ok = responseText.length > 0;
    model.lastTestedAt = testedAt;
    model.lastTestOk = ok;
    model.lastTestMessage = ok ? responseText.slice(0, 180) : 'Resposta vazia recebida.';
    model.lastError = ok ? undefined : model.lastTestMessage;
    model.status = ok ? 'loaded' : 'error';
    writeLibrary(lib);

    return {
      ok,
      modelId,
      kind,
      prompt,
      responseText,
      latencyMs,
      error: ok ? undefined : 'O modelo respondeu vazio.',
      diagnosticText: buildDiagnosticText(
        ok ? 'Teste aprovado' : 'Resposta vazia',
        ok ? [] : ['Resposta vazia'],
        [],
        { model: model.name, ollamaTag: model.ollamaTag, kind, latencyMs: `${latencyMs}ms` }
      ),
      testedAt,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const msg = err?.message || 'Erro de comunicação local com o Ollama (127.0.0.1:11434).';
    model.lastTestedAt = testedAt;
    model.lastTestOk = false;
    model.lastError = msg;
    writeLibrary(lib);
    return {
      ok: false,
      modelId,
      kind,
      prompt,
      responseText: '',
      latencyMs,
      error: msg,
      diagnosticText: buildDiagnosticText('Falha de comunicação local', [msg], [], {
        model: model.name,
        ollamaTag: model.ollamaTag,
        endpoint: OLLAMA_ENDPOINT,
      }),
      testedAt,
    };
  }
}

// ---- Local Chat & Vision Streaming (Zero External Calls!) ----
export function resolveLocalModelByIdOrTag(idOrTag: string): LocalModelEntry | undefined {
  const lib = readLibrary();
  return lib.find((m) => m.id === idOrTag || m.ollamaTag === idOrTag);
}

export async function syncOllamaModelsIntoLibrary(): Promise<LocalModelEntry[]> {
  const [runtime, hardware] = await Promise.all([detectLocalRuntime(), getHardwareInfo()]);
  let lib = readLibrary();
  if (!runtime.ollamaRunning) {
    return lib.map((m) => ({
      ...m,
      compatibility: evaluateModelCompatibility(
        {
          sizeBytes: m.sizeBytes,
          supportsVision: m.supportsVision,
          parameterSize: m.parameterSize,
          contextLength: m.contextLength,
        },
        hardware
      ),
    }));
  }

  const tagInfos = await probeOllamaTagsFull();
  const installedSet = new Set(tagInfos.map((t) => t.name));
  let changed = false;

  // 1) Remove ghost entries managed by Ollama that are no longer present in /api/tags
  const beforeLen = lib.length;
  lib = lib.filter((m) => {
    if ((m.sourceOrigin === 'ollama_detected' || m.sourceOrigin === 'download_ollama') && m.ollamaTag) {
      return installedSet.has(m.ollamaTag);
    }
    return true;
  });
  if (lib.length !== beforeLen) changed = true;

  // 2) Dynamically discover & enrich EVERY model installed in Ollama (zero fixed allowlist!)
  for (const info of tagInfos) {
    const tag = info.name;
    const cat = OFFICIAL_LOCAL_CATALOG.find((c) => c.ollamaTag === tag);
    const isLoaded = runtime.loadedModels.some((lm) => lm.name === tag);
    let existing = lib.find((m) => m.ollamaTag === tag);

    const needsMetadataRefresh =
      !existing ||
      existing.metadataSource !== 'ollama_show' ||
      existing.sizeBytes !== info.size;

    const showInfo = needsMetadataRefresh ? await inspectOllamaModelShow(tag) : null;

    if (!existing) {
      const sizeBytes = info.size || cat?.approxSizeBytes || 0;
      const supportsVision = showInfo ? showInfo.supportsVision : Boolean(cat?.supportsVision);
      const capabilities: LocalModelCapability[] = showInfo
        ? showInfo.capabilities
        : cat?.capabilities || ['text'];
      const compat = evaluateModelCompatibility(
        {
          sizeBytes,
          supportsVision,
          parameterSize: showInfo?.parameterSize || info.details?.parameter_size || null,
          contextLength: showInfo?.contextLength || null,
          approxRamGbHint: cat?.approxRamGb,
        },
        hardware
      );
      existing = {
        id: `ollama-${sanitizeId(tag)}`,
        name: cat?.name || tag,
        family: showInfo?.family || info.details?.family || cat?.developer || 'Ollama',
        families: showInfo?.families || info.details?.families || undefined,
        version: tag,
        quantization: showInfo?.quantization || info.details?.quantization_level || 'Gerenciada pelo Ollama',
        architecture: showInfo?.architecture || info.details?.family || 'ollama',
        parameterSize: showInfo?.parameterSize || info.details?.parameter_size || null,
        contextLength: showInfo?.contextLength || null,
        rawCapabilities: showInfo?.rawCapabilities || undefined,
        metadataSource: showInfo ? 'ollama_show' : 'catalog_fallback',
        format: 'ollama_managed',
        runtime: 'ollama',
        ollamaTag: tag,
        capabilities,
        supportsVision,
        visionEvidence: showInfo
          ? showInfo.visionEvidence
          : 'Aguardando verificação de metadados via /api/show.',
        sizeBytes,
        estimatedRamBytes: compat.estimatedRuntimeRamBytes,
        compatibility: compat,
        managedPath: path.join(getModelsRootDir(), `ollama-${sanitizeId(tag)}`),
        entryFileRelative: null,
        mmprojRelativePath: null,
        sha256: null,
        integrityStatus: 'structural_only',
        integrityNote: 'Detectado dinamicamente no Ollama local.',
        status: isLoaded ? 'loaded' : 'ready',
        sourceOrigin: 'ollama_detected',
        license: showInfo?.license || cat?.license,
        installedAt: info.modifiedAt || new Date().toISOString(),
      };
      lib.push(existing);
      changed = true;
    } else {
      if (showInfo) {
        existing.family = showInfo.family || existing.family;
        existing.families = showInfo.families;
        existing.architecture = showInfo.architecture || existing.architecture;
        existing.quantization = showInfo.quantization || existing.quantization;
        existing.parameterSize = showInfo.parameterSize || info.details?.parameter_size || existing.parameterSize || null;
        existing.contextLength = showInfo.contextLength ?? existing.contextLength ?? null;
        existing.rawCapabilities = showInfo.rawCapabilities;
        existing.capabilities = showInfo.capabilities;
        existing.supportsVision = showInfo.supportsVision;
        existing.visionEvidence = showInfo.visionEvidence;
        existing.metadataSource = 'ollama_show';
        if (showInfo.license) existing.license = showInfo.license;
        changed = true;
      }
      if (info.size > 0 && existing.sizeBytes !== info.size) {
        existing.sizeBytes = info.size;
        changed = true;
      }
      const nextStatus = isLoaded ? 'loaded' : 'ready';
      if (existing.status !== nextStatus) {
        existing.status = nextStatus;
        changed = true;
      }
    }
  }

  // 3) Update imported models status if their Ollama tag is loaded/missing
  for (const m of lib) {
    if (m.ollamaTag && m.sourceOrigin !== 'ollama_detected' && m.sourceOrigin !== 'download_ollama') {
      const isLoaded = runtime.loadedModels.some((lm) => lm.name === m.ollamaTag);
      const present = installedSet.has(m.ollamaTag);
      const nextStatus = isLoaded ? 'loaded' : present ? 'ready' : 'needs_runtime';
      if (m.status !== nextStatus) {
        m.status = nextStatus;
        changed = true;
      }
    }
  }

  if (changed) writeLibrary(lib);

  // Attach fresh live hardware compatibility evaluation to every returned entry
  return lib.map((m) => {
    const compat = evaluateModelCompatibility(
      {
        sizeBytes: m.sizeBytes,
        supportsVision: m.supportsVision,
        parameterSize: m.parameterSize,
        contextLength: m.contextLength,
      },
      hardware
    );
    return { ...m, estimatedRamBytes: compat.estimatedRuntimeRamBytes, compatibility: compat };
  });
}

export async function streamLocalOllamaChat(params: {
  modelTag: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }>;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<string> {
  const res = await fetch(`${OLLAMA_ENDPOINT}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: params.modelTag,
      messages: params.messages,
      stream: true,
    }),
    signal: params.signal,
  });
  if (!res.ok || !res.body) {
    const errBody = await res.json().catch(() => ({} as any));
    throw new Error(errBody?.error || `Erro HTTP ${res.status} ao comunicar com o Ollama local.`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      let evt: any;
      try {
        evt = JSON.parse(line);
      } catch {
        continue;
      }
      if (evt?.error) throw new Error(String(evt.error));
      const chunk = typeof evt?.message?.content === 'string' ? evt.message.content : '';
      if (chunk) {
        full += chunk;
        params.onDelta(chunk);
      }
    }
  }
  return full;
}

export function getLocalModelsOverviewPayload() {
  return async () => {
    const [hardware, runtime, library] = await Promise.all([
      getHardwareInfo(),
      detectLocalRuntime(),
      syncOllamaModelsIntoLibrary(),
    ]);
    const catalog = OFFICIAL_LOCAL_CATALOG.map((item) => ({
      ...item,
      compatibility: evaluateModelCompatibility(
        {
          sizeBytes: item.approxSizeBytes,
          supportsVision: item.supportsVision,
          approxRamGbHint: item.approxRamGb,
        },
        hardware
      ),
    }));
    return {
      modelsRootDir: getModelsRootDir(),
      hardware,
      runtime,
      library,
      catalog,
      jobs: getAllJobs(),
      recoverableStaging: getRecoverableStagingJobs(),
    };
  };
}
