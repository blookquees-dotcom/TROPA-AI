import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  HardDrive,
  FolderOpen,
  FileUp,
  FolderUp,
  Download,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Eye,
  Cpu,
  Code2,
  MessageSquare,
  Trash2,
  Play,
  Square,
  Pause,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  Sparkles,
  WifiOff,
  Lock,
  Layers,
  Cloud,
} from 'lucide-react';
import type {
  LocalCompatibilityReport,
  LocalHardwareInfo,
  LocalModelCapability,
  LocalModelCatalogItem,
  LocalModelEntry,
  LocalModelInspectionResult,
  LocalModelTestResult,
  LocalRuntimeStatus,
  LocalTransferJob,
  TropaPersistentSettings,
} from '../types';
import { DEFAULT_LOCAL_MODELS } from '../lib/settings';

interface FreeLocalModelsTabProps {
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onOpenOnlineModelsTab?: () => void;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

type FreeSubTab = 'overview' | 'installed' | 'import' | 'download' | 'manage';

const CAPABILITY_LABELS: Record<LocalModelCapability, string> = {
  text: 'Texto',
  vision: 'Visão',
  audio: 'Áudio',
  code: 'Código',
  multimodal: 'Multimodal',
  tools: 'Ferramentas',
  thinking: 'Pensamento',
  embedding: 'Embeddings',
};

function getCompatibilityStyle(level: LocalCompatibilityReport['level']) {
  if (level === 'green') {
    return {
      dot: 'bg-emerald-400',
      badge: 'border-emerald-700/70 bg-emerald-950/40 text-emerald-200',
      shortLabel: 'Adequado',
    };
  }
  if (level === 'yellow') {
    return {
      dot: 'bg-amber-400',
      badge: 'border-amber-700/70 bg-amber-950/40 text-amber-200',
      shortLabel: 'Com limitações',
    };
  }
  return {
    dot: 'bg-red-400',
    badge: 'border-red-700/80 bg-red-950/45 text-red-200',
    shortLabel: 'Risco alto',
  };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      resolve(s.replace(/^data:[^;]*;base64,/, ''));
    };
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function FreeLocalModelsTab({
  settings,
  onChangeSettings,
  onOpenOnlineModelsTab,
  onAuditLog,
}: FreeLocalModelsTabProps) {
  const [subTab, setSubTab] = useState<FreeSubTab>('overview');
  const [modelsRootDir, setModelsRootDir] = useState('');
  const [hardware, setHardware] = useState<LocalHardwareInfo | null>(null);
  const [runtime, setRuntime] = useState<LocalRuntimeStatus | null>(null);
  const [library, setLibrary] = useState<LocalModelEntry[]>([]);
  const [catalog, setCatalog] = useState<LocalModelCatalogItem[]>([]);
  const [jobs, setJobs] = useState<LocalTransferJob[]>([]);
  const [recoverable, setRecoverable] = useState<
    Array<{ stagingId: string; path: string; sizeBytes: number; job?: LocalTransferJob }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Import workflow state
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<LocalModelInspectionResult | null>(null);
  const [expectedSha256, setExpectedSha256] = useState('');
  const [duplicateAction, setDuplicateAction] = useState<'use_existing' | 'update' | 'keep_both' | null>(null);
  const [importing, setImporting] = useState(false);

  // Per-model operations state
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LocalModelTestResult | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<LocalModelEntry | null>(null);
  const [diagnosticText, setDiagnosticText] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [customOllamaTag, setCustomOllamaTag] = useState('');
  const [startingCustomPull, setStartingCustomPull] = useState(false);

  const webFileInputRef = useRef<HTMLInputElement | null>(null);
  const webFolderInputRef = useRef<HTMLInputElement | null>(null);

  const localDefaults = useMemo(
    () => ({ ...DEFAULT_LOCAL_MODELS, ...(settings.localModels || {}) }),
    [settings.localModels]
  );

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await fetch('/api/local-models/overview');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setModelsRootDir(String(data.modelsRootDir || ''));
        setHardware(data.hardware || null);
        setRuntime(data.runtime || null);
        setLibrary(Array.isArray(data.library) ? data.library : []);
        setCatalog(Array.isArray(data.catalog) ? data.catalog : []);
        setJobs(Array.isArray(data.jobs) ? data.jobs : []);
        setRecoverable(Array.isArray(data.recoverableStaging) ? data.recoverableStaging : []);
      }
    } catch (err: any) {
      if (!silent) {
        setFeedback({ ok: false, text: err?.message || 'Erro ao carregar biblioteca local.' });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Poll live transfer jobs when any job is running/verifying/registering
  const hasActiveJob = useMemo(
    () => jobs.some((j) => j.status === 'running' || j.status === 'verifying' || j.status === 'registering'),
    [jobs]
  );

  useEffect(() => {
    if (!hasActiveJob) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch('/api/local-models/jobs');
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.jobs)) {
          setJobs(data.jobs);
          const stillActive = data.jobs.some(
            (j: LocalTransferJob) =>
              j.status === 'running' || j.status === 'verifying' || j.status === 'registering'
          );
          if (!stillActive) {
            void loadOverview(true);
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 850);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, loadOverview]);

  const updateLocalDefaults = useCallback(
    (patch: Partial<typeof DEFAULT_LOCAL_MODELS>) => {
      const next = { ...localDefaults, ...patch };
      onChangeSettings({
        ...settings,
        localModels: next,
      });
    },
    [localDefaults, onChangeSettings, settings]
  );

  const activateLocalModel = useCallback(
    (model: LocalModelEntry) => {
      if (!model.ollamaTag && model.format === 'safetensors') {
        setFeedback({
          ok: false,
          text: `"${model.name}" é Safetensors. O Ollama não executa Safetensors diretamente sem conversão para GGUF.`,
        });
        return;
      }
      const nextDefaults = {
        ...localDefaults,
        activeMode: 'local' as const,
        defaultChatModelId: model.id,
        defaultVisionModelId: model.supportsVision ? model.id : localDefaults.defaultVisionModelId,
        defaultCodingModelId: model.capabilities.includes('code') ? model.id : localDefaults.defaultCodingModelId,
      };
      onChangeSettings({
        ...settings,
        selectedAiProvider: 'local',
        selectedAiModel: model.id,
        localModels: nextDefaults,
      });
      setFeedback({
        ok: true,
        text: `Modelo local "${model.name}" ativado — processamento 100% no computador.`,
      });
      onAuditLog?.('Modelo local ativado', `${model.name} (${model.format})`, 'success');
    },
    [localDefaults, onAuditLog, onChangeSettings, settings]
  );

  const switchBackToOnline = () => {
    onChangeSettings({
      ...settings,
      selectedAiProvider: 'google',
      selectedAiModel: 'gemini-helium',
      localModels: { ...localDefaults, activeMode: 'online' },
    });
    setFeedback({ ok: true, text: 'Alternado para modelos online.' });
  };

  const handleCopyDiagnostic = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  // ---- Native Electron or Browser Inspection ----
  const inspectPathOnServer = async (targetPath: string) => {
    setInspecting(true);
    setInspection(null);
    setDuplicateAction(null);
    setFeedback(null);
    setDiagnosticText(null);
    try {
      const res = await fetch('/api/local-models/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourcePath: targetPath,
          expectedSha256: expectedSha256.trim() || undefined,
        }),
      });
      const data = await res.json();
      setInspection(data);
      if (!data.ok) {
        setDiagnosticText(data.diagnosticText || null);
      }
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || 'Erro ao inspecionar arquivo/pasta.' });
    } finally {
      setInspecting(false);
    }
  };

  const handleSelectFile = async () => {
    setSubTab('import');
    if (window.tropaDesktop?.pickModelFile) {
      const res = await window.tropaDesktop.pickModelFile();
      if (res.canceled || !res.path) return;
      await inspectPathOnServer(res.path);
      return;
    }
    webFileInputRef.current?.click();
  };

  const handleSelectFolder = async () => {
    setSubTab('import');
    if (window.tropaDesktop?.pickModelFolder) {
      const res = await window.tropaDesktop.pickModelFolder();
      if (res.canceled || !res.path) return;
      await inspectPathOnServer(res.path);
      return;
    }
    webFolderInputRef.current?.click();
  };

  const handleWebUploadFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    const totalSize = picked.reduce((s, f) => s + f.size, 0);
    if (totalSize > 16 * 1024 * 1024) {
      setFeedback({
        ok: false,
        text: 'No modo navegador (preview), a validação direta suporta até 16 MB. Para modelos reais de vários GB, use o aplicativo Windows (TROPA AI Desktop) com seletor nativo sem limite de tamanho.',
      });
      return;
    }

    setInspecting(true);
    setInspection(null);
    setDuplicateAction(null);
    setFeedback(null);
    try {
      const payloadFiles = await Promise.all(
        picked.slice(0, 40).map(async (f) => ({
          relativePath: (f as any).webkitRelativePath || f.name,
          dataBase64: await fileToBase64(f),
        }))
      );
      const res = await fetch('/api/local-models/inspect-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: payloadFiles,
          expectedSha256: expectedSha256.trim() || undefined,
        }),
      });
      const data = await res.json();
      setInspection(data);
      if (!data.ok) setDiagnosticText(data.diagnosticText || null);
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || 'Erro ao validar arquivos selecionados.' });
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!inspection) return;
    if (inspection.duplicateOf && !duplicateAction) {
      setFeedback({
        ok: false,
        text: 'Este modelo já está instalado. Escolha usar o existente, atualizar ou manter ambas.',
      });
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/local-models/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourcePath: inspection.sourcePath,
          duplicateAction: duplicateAction || undefined,
          expectedSha256: expectedSha256.trim() || undefined,
          autoRegisterRuntime: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data?.error || 'Falha ao iniciar importação.' });
        setDiagnosticText(data?.inspection?.diagnosticText || null);
        return;
      }
      if (data.existingModel) {
        activateLocalModel(data.existingModel);
        setInspection(null);
        setSubTab('installed');
        return;
      }
      setFeedback({
        ok: true,
        text: `Importação de "${inspection.name}" iniciada em segundo plano. Você pode continuar usando o app normalmente.`,
      });
      setInspection(null);
      setDuplicateAction(null);
      onAuditLog?.('Importação iniciada', inspection.name, 'info');
      await loadOverview(true);
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadCatalogModel = async (item: LocalModelCatalogItem) => {
    setFeedback(null);
    try {
      const res = await fetch('/api/local-models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: item.id, ollamaTag: item.ollamaTag, displayName: item.name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data?.error || 'Não foi possível iniciar o download.' });
        setDiagnosticText(
          `=== TROPA AI 5.2 — Download local ===\nModelo: ${item.name} (${item.ollamaTag})\nErro: ${data?.error || 'Falha desconhecida'}\nOllama: ${runtime?.ollamaRunning ? 'Rodando' : 'Indisponível em 127.0.0.1:11434'}`
        );
        return;
      }
      setFeedback({
        ok: true,
        text: `BAIXANDO "${item.name}" (${item.ollamaTag}). Acompanhe o progresso abaixo.`,
      });
      onAuditLog?.('Download iniciado', `${item.name} (${item.ollamaTag})`, 'info');
      await loadOverview(true);
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || 'Erro ao iniciar download.' });
    }
  };

  const handleDownloadCustomTag = async () => {
    const tag = customOllamaTag.trim();
    if (!tag) {
      setFeedback({ ok: false, text: 'Informe uma tag Ollama válida (ex.: mistral:7b, deepseek-r1:8b, llava:7b).' });
      return;
    }
    setStartingCustomPull(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/local-models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ollamaTag: tag }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data?.error || `Falha ao baixar "${tag}".` });
        setDiagnosticText(
          `=== TROPA AI 5.2 — Download universal Ollama ===\nTag: ${tag}\nErro: ${data?.error || 'Falha desconhecida'}\nOllama: ${runtime?.ollamaRunning ? 'Rodando' : 'Indisponível em 127.0.0.1:11434'}`
        );
        return;
      }
      setCustomOllamaTag('');
      setFeedback({
        ok: true,
        text: `BAIXANDO "${tag}". A confirmação só aparecerá como INSTALADO após validação real no Ollama.`,
      });
      onAuditLog?.('Download universal iniciado', tag, 'info');
      await loadOverview(true);
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || `Erro ao iniciar download de "${tag}".` });
    } finally {
      setStartingCustomPull(false);
    }
  };

  const handleControlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    await fetch(`/api/local-models/jobs/${encodeURIComponent(jobId)}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    await loadOverview(true);
  };

  const handleTestModel = async (model: LocalModelEntry) => {
    setBusyModelId(model.id);
    setTestResult(null);
    setDiagnosticText(null);
    try {
      const res = await fetch(`/api/local-models/${encodeURIComponent(model.id)}/test`, {
        method: 'POST',
      });
      const data: LocalModelTestResult = await res.json();
      setTestResult(data);
      if (!data.ok) setDiagnosticText(data.diagnosticText || null);
      await loadOverview(true);
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || 'Erro ao executar teste.' });
    } finally {
      setBusyModelId(null);
    }
  };

  const handleUnloadModel = async (model: LocalModelEntry) => {
    setBusyModelId(model.id);
    try {
      const res = await fetch(`/api/local-models/${encodeURIComponent(model.id)}/unload`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      setFeedback({
        ok: res.ok && data.ok,
        text: res.ok && data.ok ? `"${model.name}" descarregado da memória.` : data?.error || 'Falha ao descarregar.',
      });
      await loadOverview(true);
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRegisterRuntime = async (model: LocalModelEntry) => {
    setBusyModelId(model.id);
    try {
      const res = await fetch(`/api/local-models/${encodeURIComponent(model.id)}/register-runtime`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      setFeedback({
        ok: res.ok && data.ok,
        text: res.ok && data.ok ? `"${model.name}" registrado no Ollama como ${data.ollamaTag}!` : data?.error || 'Falha ao registrar no Ollama.',
      });
      await loadOverview(true);
    } finally {
      setBusyModelId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemove) return;
    const target = confirmRemove;
    setConfirmRemove(null);
    setBusyModelId(target.id);
    try {
      const res = await fetch(`/api/local-models/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const matchesTarget = (val?: string) =>
          Boolean(val && (val === target.id || (target.ollamaTag && val === target.ollamaTag)));
        const nextLocalDefaults = {
          ...localDefaults,
          defaultChatModelId: matchesTarget(localDefaults.defaultChatModelId) ? '' : localDefaults.defaultChatModelId,
          defaultVisionModelId: matchesTarget(localDefaults.defaultVisionModelId) ? '' : localDefaults.defaultVisionModelId,
          defaultCodingModelId: matchesTarget(localDefaults.defaultCodingModelId) ? '' : localDefaults.defaultCodingModelId,
        };
        const activeWasDeleted =
          settings.selectedAiProvider === 'local' && matchesTarget(settings.selectedAiModel);
        if (activeWasDeleted) {
          onChangeSettings({
            ...settings,
            selectedAiProvider: 'google',
            selectedAiModel: 'gemini-helium',
            localModels: { ...nextLocalDefaults, activeMode: 'online' },
          });
        } else if (
          nextLocalDefaults.defaultChatModelId !== localDefaults.defaultChatModelId ||
          nextLocalDefaults.defaultVisionModelId !== localDefaults.defaultVisionModelId ||
          nextLocalDefaults.defaultCodingModelId !== localDefaults.defaultCodingModelId
        ) {
          onChangeSettings({
            ...settings,
            localModels: nextLocalDefaults,
          });
        }
        setFeedback({
          ok: true,
          text: `"${target.name}" removido do Ollama e da biblioteca do TROPA AI. Suas conversas e configurações gerais foram preservadas.`,
        });
        onAuditLog?.('Modelo local removido', target.name, 'warning');
      } else {
        setFeedback({ ok: false, text: data?.error || 'Erro ao remover modelo.' });
      }
      await loadOverview(true);
    } finally {
      setBusyModelId(null);
    }
  };

  const activeLocalModel = useMemo(
    () =>
      settings.selectedAiProvider === 'local'
        ? library.find((m) => m.id === settings.selectedAiModel || m.ollamaTag === settings.selectedAiModel)
        : undefined,
    [library, settings.selectedAiModel, settings.selectedAiProvider]
  );

  const SUB_TABS: Array<{ id: FreeSubTab; label: string; icon: typeof HardDrive; count?: number }> = [
    { id: 'overview', label: 'Modelos Grátis', icon: Sparkles },
    { id: 'installed', label: 'Modelos Instalados', icon: Layers, count: library.length },
    { id: 'import', label: 'Importar Modelo', icon: FileUp },
    { id: 'download', label: 'Baixar Modelo', icon: Download, count: catalog.length },
    { id: 'manage', label: 'Gerenciar Modelos', icon: Cpu },
  ];

  return (
    <div className="space-y-5">
      {/* Hidden browser fallbacks for web preview */}
      <input
        ref={webFileInputRef}
        type="file"
        accept=".gguf,.safetensors,.json,.bin,*"
        className="hidden"
        onChange={handleWebUploadFiles}
      />
      <input
        ref={webFolderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={handleWebUploadFiles}
      />

      {/* Active local privacy banner */}
      {settings.selectedAiProvider === 'local' ? (
        <div className="rounded-2xl border border-emerald-700/60 bg-emerald-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <strong>Modelo local ativo — processamento no computador.</strong>{' '}
              {activeLocalModel ? `(${activeLocalModel.name})` : `(${settings.selectedAiModel})`}
            </span>
          </div>
          <button
            type="button"
            onClick={switchBackToOnline}
            className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
          >
            Voltar para Online
          </button>
        </div>
      ) : null}

      {/* Top quick status strip + Refresh */}
      <div className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                runtime?.ollamaRunning ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
              }`}
            />
            <span className="text-zinc-300">
              Runtime Ollama:{' '}
              <strong className="text-white">
                {runtime?.ollamaRunning ? `Ativo (v${runtime.ollamaVersion || 'local'})` : 'Não detectado'}
              </strong>
            </span>
          </span>
          {hardware && (
            <span className="text-zinc-400">
              RAM livre: <strong className="text-zinc-200">{formatBytes(hardware.ramFreeBytes)}</strong> /{' '}
              {formatBytes(hardware.ramTotalBytes)}
            </span>
          )}
          {hardware?.diskFreeBytes ? (
            <span className="text-zinc-400">
              Disco livre: <strong className="text-zinc-200">{formatBytes(hardware.diskFreeBytes)}</strong>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {window.tropaDesktop?.openLocalModelsDir && (
            <button
              type="button"
              onClick={() => void window.tropaDesktop?.openLocalModelsDir?.()}
              className="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800/80 text-xs text-zinc-200 inline-flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5 text-red-400" />
              <span>Abrir pasta</span>
            </button>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadOverview(true)}
            className="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800/80 text-xs text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <nav
        aria-label="Seções de Modelos Grátis"
        className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#0A0A0C] border border-zinc-800/80"
      >
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
                active
                  ? 'bg-red-600 text-white shadow-[0_0_16px_rgba(220,38,38,0.3)]'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
              {typeof t.count === 'number' && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                    active ? 'bg-black/30 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Live Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
            feedback.ok
              ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
              : 'border-red-800/80 bg-red-950/35 text-red-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-zinc-400 hover:text-white text-[11px]"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Active / Recoverable Transfer Jobs Strip */}
      {jobs.some((j) => j.status === 'running' || j.status === 'verifying' || j.status === 'registering' || j.status === 'paused' || j.status === 'failed') && (
        <section className="rounded-2xl border border-red-900/60 bg-[#0E0E10] p-4 space-y-3">
          <h4 className="text-xs font-semibold text-white uppercase tracking-wide">
            Downloads e operações em andamento
          </h4>
          {jobs
            .filter((j) => j.status === 'running' || j.status === 'verifying' || j.status === 'registering' || j.status === 'paused' || j.status === 'failed')
            .slice(0, 4)
            .map((job) => (
              <div
                key={job.id}
                className={`space-y-1.5 border rounded-xl p-3 bg-[#060607] ${
                  job.status === 'failed' ? 'border-red-800/80' : 'border-zinc-800/80'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                        job.status === 'failed'
                          ? 'bg-red-950/70 text-red-300 border border-red-800/70'
                          : job.status === 'paused'
                            ? 'bg-amber-950/70 text-amber-300 border border-amber-800/70'
                            : 'bg-sky-950/70 text-sky-200 border border-sky-700/70'
                      }`}
                    >
                      {job.status === 'failed'
                        ? 'FALHOU'
                        : job.status === 'paused'
                          ? 'PAUSADO'
                          : job.status === 'verifying'
                            ? 'VALIDANDO'
                            : 'BAIXANDO'}
                    </span>
                    <span className="font-medium text-white">
                      {job.modelName}
                      {job.ollamaTag && job.ollamaTag !== job.modelName ? (
                        <code className="ml-1.5 text-[11px] font-mono text-zinc-400">({job.ollamaTag})</code>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-zinc-400 tabular-nums">{job.progressPct}%</span>
                    {job.status === 'running' && job.canPause && (
                      <button
                        type="button"
                        onClick={() => void handleControlJob(job.id, 'pause')}
                        className="p-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                        title="Pausar"
                      >
                        <Pause className="w-3 h-3" />
                      </button>
                    )}
                    {job.status === 'paused' && job.canResume && (
                      <button
                        type="button"
                        onClick={() => void handleControlJob(job.id, 'resume')}
                        className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[11px]"
                      >
                        Retomar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleControlJob(job.id, 'cancel')}
                      className="p-1 rounded bg-zinc-800 hover:bg-red-900/70 text-red-300"
                      title="Cancelar"
                    >
                      <Square className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-900 overflow-hidden">
                  <div
                    className="h-full bg-red-600 transition-all duration-300"
                    style={{ width: `${Math.max(2, job.progressPct)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>{job.message}</span>
                  <span className="tabular-nums">
                    {formatBytes(job.bytesDone)} / {formatBytes(job.bytesTotal)}
                    {job.speedBytesPerSec > 0 ? ` · ${formatBytes(job.speedBytesPerSec)}/s` : ''}
                  </span>
                </div>
              </div>
            ))}
        </section>
      )}

      {/* Recoverable Staging Leftovers */}
      {recoverable.length > 0 && (
        <div className="rounded-xl border border-amber-800/70 bg-amber-950/25 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Encontramos {recoverable.length} importação(ões) temporária(s) interrompida(s). Nenhum modelo incompleto foi registrado.
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              for (const r of recoverable) {
                await fetch(`/api/local-models/staging/${encodeURIComponent(r.stagingId)}/dismiss`, {
                  method: 'POST',
                });
              }
              await loadOverview(true);
            }}
            className="px-3 py-1.5 rounded-lg border border-amber-700/70 hover:bg-amber-900/40 text-amber-100"
          >
            Limpar temporários
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-red-500" />
          <span>Verificando biblioteca local, hardware e Ollama...</span>
        </div>
      ) : null}

      {/* ---- SUB-TAB 1: OVERVIEW (CLEAR SEPARATION: LOCAL vs FREE ONLINE vs PAID ONLINE) ---- */}
      {!loading && subTab === 'overview' && (
        <div className="space-y-5">
          {/* Primary action buttons */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => void handleSelectFile()}
              className="group rounded-2xl border border-red-700/60 bg-gradient-to-br from-red-950/40 to-[#0E0E10] hover:border-red-500 p-6 text-left transition-all flex items-center gap-4"
            >
              <div className="w-12 h-12 rounded-xl bg-red-600/20 border border-red-600/50 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <FileUp className="w-6 h-6 text-red-400" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-bold text-white">Selecionar arquivo do computador</p>
                <p className="text-xs text-zinc-400">
                  Importa arquivos .gguf ou .safetensors sem digitar caminhos manualmente.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleSelectFolder()}
              className="group rounded-2xl border border-zinc-800 hover:border-red-600/70 bg-[#0E0E10] p-6 text-left transition-all flex items-center gap-4"
            >
              <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center justify-center shrink-0 group-hover:border-red-500/60 transition-colors">
                <FolderUp className="w-6 h-6 text-zinc-200 group-hover:text-red-400" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-bold text-white">Selecionar pasta do modelo</p>
                <p className="text-xs text-zinc-400">
                  Preserva subpastas, config.json, shards Safetensors, tokenizer e projetores de visão.
                </p>
              </div>
            </button>
          </div>

          {/* Strict category separation */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-emerald-900/60 bg-[#0E0E10] p-5 space-y-2">
              <div className="flex items-center gap-2 text-emerald-400">
                <WifiOff className="w-4 h-4" />
                <h3 className="text-sm font-bold text-white">Modelos Locais</h3>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Processamento 100% no seu computador (offline após download). Sem envio de imagens ou mensagens para APIs externas.
              </p>
              <p className="text-lg font-bold text-white">{library.length} instalado(s)</p>
              <button
                type="button"
                onClick={() => setSubTab('download')}
                className="w-full mt-2 px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
              >
                Baixar modelos locais
              </button>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-2">
              <div className="flex items-center gap-2 text-sky-400">
                <Sparkles className="w-4 h-4" />
                <h3 className="text-sm font-bold text-white">Modelos Grátis Online</h3>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Possuem nível gratuito com <strong>cota limitada</strong> (ex.: Google Gemini Flash, Groq). Requerem internet e API key própria.
              </p>
              <p className="text-[11px] text-zinc-500">Não há garantia de uso gratuito ilimitado em serviços online.</p>
              {onOpenOnlineModelsTab && (
                <button
                  type="button"
                  onClick={onOpenOnlineModelsTab}
                  className="w-full mt-2 px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-zinc-200"
                >
                  Configurar APIs grátis
                </button>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-2">
              <div className="flex items-center gap-2 text-amber-400">
                <Cloud className="w-4 h-4" />
                <h3 className="text-sm font-bold text-white">Modelos Online (Pagos)</h3>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                OpenAI, Anthropic, xAI, DeepSeek, Mistral, Qwen e Gemini Pro. Separados totalmente dos modelos locais.
              </p>
              {onOpenOnlineModelsTab && (
                <button
                  type="button"
                  onClick={onOpenOnlineModelsTab}
                  className="w-full mt-2 px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-zinc-200"
                >
                  Abrir Modelos Online
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-[#0A0A0B] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
            <span>
              Pasta gerenciada pelo TROPA AI:{' '}
              <code className="text-zinc-200 font-mono text-[11px]">{modelsRootDir || '%LOCALAPPDATA%\\TROPA AI\\Models'}</code>
            </span>
            <span className="text-zinc-500">Arquivos originais nunca são apagados. Scripts/executáveis são bloqueados.</span>
          </div>
        </div>
      )}

      {/* ---- SUB-TAB 2: INSTALLED MODELS ---- */}
      {!loading && subTab === 'installed' && (
        <div className="space-y-4">
          {library.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 bg-[#0E0E10] p-10 text-center space-y-3">
              <HardDrive className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-medium text-zinc-200">Nenhum modelo local instalado ainda</p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Importe um arquivo GGUF/Safetensors do computador ou baixe um modelo oficial pelo catálogo.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void handleSelectFile()}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
                >
                  Importar arquivo
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('download')}
                  className="px-4 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
                >
                  Baixar modelo
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {library.map((m) => {
                const isActive =
                  settings.selectedAiProvider === 'local' &&
                  (settings.selectedAiModel === m.id || settings.selectedAiModel === m.ollamaTag);
                const busy = busyModelId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`rounded-2xl border p-4 sm:p-5 bg-[#0E0E10] space-y-3 ${
                      isActive ? 'border-emerald-600/80 shadow-[0_0_24px_rgba(16,185,129,0.12)]' : 'border-zinc-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm sm:text-base font-bold text-white break-all">
                            {m.ollamaTag || m.name}
                          </h4>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                            {m.format}
                          </span>
                          {m.supportsVision && (
                            <span
                              title={m.visionEvidence || 'Suporte a visão confirmado via /api/show'}
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-950/70 border border-red-700/70 text-red-200 inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" /> VISÃO
                            </span>
                          )}
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              m.status === 'ready' || m.status === 'loaded'
                                ? 'bg-emerald-950/60 text-emerald-300'
                                : m.status === 'needs_conversion'
                                  ? 'bg-amber-950/60 text-amber-300'
                                  : 'bg-zinc-900 text-zinc-400'
                            }`}
                          >
                            {m.status === 'loaded'
                              ? 'EM EXECUÇÃO'
                              : m.status === 'ready'
                                ? 'INSTALADO'
                                : m.status === 'needs_conversion'
                                  ? 'Requer conversão'
                                  : m.status === 'needs_runtime'
                                    ? 'Aguardando Ollama'
                                    : m.status}
                          </span>
                          {m.compatibility && (() => {
                            const cs = getCompatibilityStyle(m.compatibility.level);
                            return (
                              <span
                                title={`${m.compatibility.label} — ${m.compatibility.explanation}`}
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded border inline-flex items-center gap-1.5 ${cs.badge}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${cs.dot}`} />
                                <span>{cs.shortLabel}</span>
                              </span>
                            );
                          })()}
                        </div>
                        <p className="text-[11px] text-zinc-400 leading-relaxed">
                          Disco: <strong className="text-zinc-200">{formatBytes(m.sizeBytes)}</strong>
                          {m.parameterSize ? ` · Parâmetros: ${m.parameterSize}` : ''}
                          {' · '}Família: {m.family || 'desconhecida'}
                          {m.quantization && m.quantization !== 'Não identificada' ? ` · Quantização: ${m.quantization}` : ''}
                          {m.contextLength ? ` · Contexto: ${m.contextLength.toLocaleString('pt-BR')} tokens` : ''}
                          {' · '}Arquitetura: {m.architecture || 'não informada'}
                          {m.metadataSource === 'ollama_show' ? ' · Metadados: /api/show' : ''}
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {m.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className={`text-[10px] px-2 py-0.5 rounded-full border ${
                                cap === 'vision'
                                  ? 'bg-red-950/50 border-red-800/70 text-red-200 font-semibold'
                                  : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                              }`}
                            >
                              {CAPABILITY_LABELS[cap] || cap}
                            </span>
                          ))}
                        </div>
                        {m.compatibility && (
                          <div className="text-[11px] rounded-xl border border-zinc-800/80 bg-[#060607] px-3 py-2 text-zinc-300 space-y-0.5">
                            <p>
                              <strong className="text-white">{m.compatibility.label}:</strong>{' '}
                              {m.compatibility.explanation}
                            </p>
                            {m.compatibility.risks.length > 0 && (
                              <p className="text-[10px] text-amber-300/90">
                                {m.compatibility.risks.join(' · ')}
                              </p>
                            )}
                          </div>
                        )}
                        {m.visionEvidence && m.supportsVision && (
                          <p className="text-[10px] text-zinc-500">Evidência de visão: {m.visionEvidence}</p>
                        )}
                        {m.lastError && (
                          <p className="text-[11px] text-red-400 pt-0.5">Último aviso: {m.lastError}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy || isActive}
                          onClick={() => activateLocalModel(m)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                            isActive
                              ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700/60'
                              : 'bg-red-600 hover:bg-red-500 text-white'
                          } disabled:opacity-60`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isActive ? 'Ativo' : 'Ativar'}</span>
                        </button>

                        {m.format === 'gguf' && !m.ollamaTag && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRegisterRuntime(m)}
                            className="px-3 py-1.5 rounded-lg border border-amber-700/70 hover:bg-amber-950/40 text-xs text-amber-200"
                          >
                            Registrar no Ollama
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTestModel(m)}
                          className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                          <span>Testar</span>
                        </button>

                        {m.status === 'loaded' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUnloadModel(m)}
                            className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-300"
                          >
                            Descarregar
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRemove(m)}
                          className="p-1.5 rounded-lg border border-red-900/60 hover:bg-red-950/60 text-red-400"
                          title="Remover modelo"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Real Smoke Test Output */}
          {testResult && (
            <div
              className={`rounded-2xl border p-4 space-y-2 text-xs ${
                testResult.ok
                  ? 'border-emerald-800/70 bg-emerald-950/20 text-emerald-100'
                  : 'border-red-800/80 bg-red-950/30 text-red-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="inline-flex items-center gap-1.5">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-400" />
                  )}
                  Teste {testResult.kind === 'vision' ? 'de visão (imagem PNG)' : 'de texto'} —{' '}
                  {testResult.ok ? `Aprovado (${testResult.latencyMs} ms)` : 'Falhou'}
                </strong>
                <button
                  type="button"
                  onClick={() => void handleCopyDiagnostic(testResult.diagnosticText)}
                  className="px-2.5 py-1 rounded-lg bg-black/40 border border-zinc-700 text-[11px] inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedDiag ? 'Copiado!' : 'Copiar diagnóstico'}</span>
                </button>
              </div>
              <p className="text-zinc-300">
                <strong>Pergunta:</strong> {testResult.prompt}
              </p>
              {testResult.responseText ? (
                <p className="text-white bg-black/35 rounded-lg p-2.5 font-mono text-[11px]">
                  {testResult.responseText}
                </p>
              ) : null}
              {testResult.error ? <p className="text-red-300">{testResult.error}</p> : null}
            </div>
          )}
        </div>
      )}

      {/* ---- SUB-TAB 3: IMPORT MODEL (REAL VALIDATION, SECURITY, DUPLICATES, SAVE) ---- */}
      {!loading && subTab === 'import' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 sm:p-6 space-y-5">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">Importar modelo do computador</h3>
              <p className="text-xs text-zinc-400">
                Formatos aceitos com segurança: <strong>GGUF (.gguf)</strong> e <strong>Safetensors (.safetensors)</strong>. Scripts e executáveis (.bat, .exe, .ps1 etc.) nunca são executados.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={inspecting}
                onClick={() => void handleSelectFile()}
                className="px-5 py-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2.5 disabled:opacity-50"
              >
                <FileUp className="w-5 h-5" />
                <span>Selecionar arquivo do computador</span>
              </button>

              <button
                type="button"
                disabled={inspecting}
                onClick={() => void handleSelectFolder()}
                className="px-5 py-4 rounded-xl border border-zinc-700 hover:border-red-500/80 hover:bg-zinc-900 text-white text-sm font-bold inline-flex items-center justify-center gap-2.5 disabled:opacity-50"
              >
                <FolderUp className="w-5 h-5" />
                <span>Selecionar pasta do modelo</span>
              </button>
            </div>

            <label className="block text-xs text-zinc-400 space-y-1.5">
              <span>Checksum SHA-256 oficial (opcional — para confirmar autenticidade da origem)</span>
              <input
                type="text"
                value={expectedSha256}
                onChange={(e) => setExpectedSha256(e.target.value)}
                placeholder="Cole o SHA-256 publicado pelo desenvolvedor (opcional)"
                className="w-full bg-[#060607] border border-zinc-800 rounded-xl px-3.5 py-2 text-xs text-white font-mono focus:outline-none focus:border-red-600"
              />
            </label>

            {inspecting && (
              <div className="flex items-center gap-2 text-xs text-zinc-300 py-3">
                <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                <span>Analisando cabeçalho binário, estrutura, suporte a visão, memória e SHA-256...</span>
              </div>
            )}

            {/* Real Inspection Result Card */}
            {inspection && (
              <div className="rounded-2xl border border-zinc-700/80 bg-[#060607] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      {inspection.ok ? (
                        <ShieldCheck className="w-5 h-5 text-emerald-400" />
                      ) : (
                        <ShieldAlert className="w-5 h-5 text-red-400" />
                      )}
                      <h4 className="text-sm font-bold text-white">
                        {inspection.ok ? 'Validação concluída — pronto para importar' : 'Modelo inválido ou incompleto'}
                      </h4>
                    </div>
                    <p className="text-[11px] text-zinc-500 font-mono break-all">{inspection.sourcePath}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyDiagnostic(inspection.diagnosticText)}
                    className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedDiag ? 'Copiado!' : 'Copiar diagnóstico'}</span>
                  </button>
                </div>

                {/* Metadata Grid (never invents missing info!) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  {[
                    { label: 'Nome', value: inspection.name },
                    { label: 'Família', value: inspection.family },
                    { label: 'Versão / Formato', value: `${inspection.version} (${inspection.format})` },
                    { label: 'Quantização', value: inspection.quantization },
                    { label: 'Arquitetura', value: inspection.architecture },
                    { label: 'Tamanho total', value: formatBytes(inspection.totalSizeBytes) },
                    { label: 'Memória estimada', value: formatBytes(inspection.estimatedRamBytes) },
                    { label: 'Visão real', value: inspection.supportsVision ? 'Sim (verificado)' : 'Não confirmada' },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-zinc-800/80 bg-[#0C0C0E] p-2.5">
                      <span className="text-[10px] text-zinc-500 block">{item.label}</span>
                      <span className="text-white font-medium break-words">{item.value || 'Não identificado'}</span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5 text-xs">
                  <p className="text-zinc-300">
                    <strong>Visão:</strong> {inspection.visionEvidence}
                  </p>
                  <p className="text-zinc-300">
                    <strong>Runtime:</strong> {inspection.runtimeNote}
                  </p>
                  <p className={inspection.integrityStatus === 'verified_sha256' ? 'text-emerald-300' : 'text-amber-300'}>
                    <strong>Integridade:</strong> {inspection.integrityNote}
                  </p>
                  {inspection.sha256 && (
                    <p className="text-[10px] font-mono text-zinc-500 break-all">SHA-256: {inspection.sha256}</p>
                  )}
                  <p className="text-zinc-400">
                    <strong>Destino gerenciado:</strong>{' '}
                    <code className="text-zinc-200 font-mono text-[11px]">{modelsRootDir || '%LOCALAPPDATA%\\TROPA AI\\Models'}</code>
                  </p>
                </div>

                {inspection.dangerousFilesIgnored.length > 0 && (
                  <div className="rounded-xl border border-amber-700/70 bg-amber-950/30 p-3 text-xs text-amber-200">
                    <strong>Segurança:</strong> arquivos ignorados (nunca copiados nem executados):{' '}
                    {inspection.dangerousFilesIgnored.join(', ')}
                  </div>
                )}

                {inspection.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-amber-300 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}

                {inspection.errors.map((err, i) => (
                  <p key={i} className="text-xs text-red-400 flex items-start gap-1.5">
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </p>
                ))}

                {/* Duplicate Conflict Choice */}
                {inspection.duplicateOf && (
                  <div className="rounded-xl border border-amber-700/70 bg-amber-950/25 p-4 space-y-2.5 text-xs">
                    <p className="font-semibold text-amber-200">
                      Modelo duplicado detectado: “{inspection.duplicateOf.name}” ({formatBytes(inspection.duplicateOf.sizeBytes)})
                    </p>
                    <p className="text-amber-100/80">Nunca sobrescrevemos silenciosamente. Escolha o que fazer:</p>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'use_existing', label: 'Usar modelo existente' },
                          { id: 'update', label: 'Atualizar modelo' },
                          { id: 'keep_both', label: 'Manter as duas versões' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDuplicateAction(opt.id)}
                          className={`px-3 py-1.5 rounded-lg border text-xs ${
                            duplicateAction === opt.id
                              ? 'bg-red-600 border-red-500 text-white'
                              : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={() => {
                      setInspection(null);
                      setDuplicateAction(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={!inspection.ok || importing}
                    onClick={() => void handleConfirmImport()}
                    className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>Salvar e Importar</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---- SUB-TAB 4: UNIVERSAL OLLAMA DOWNLOAD + SUGGESTIONS ---- */}
      {!loading && subTab === 'download' && (
        <div className="space-y-4">
          {!runtime?.ollamaRunning && (
            <div className="rounded-2xl border border-amber-800/70 bg-amber-950/25 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
              <div className="space-y-0.5">
                <p className="font-semibold text-amber-200">Runtime local Ollama não está rodando</p>
                <p className="text-amber-100/80">
                  Para baixar e executar qualquer modelo local com 1 clique, instale ou inicie o Ollama oficial para Windows.
                </p>
              </div>
              <a
                href={runtime?.installUrl || 'https://ollama.com/download/windows'}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Instalar Ollama</span>
              </a>
            </div>
          )}

          {/* Universal Arbitrary Tag Download Box */}
          <div className="rounded-2xl border border-red-800/60 bg-gradient-to-br from-red-950/25 to-[#0E0E10] p-5 space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white">Baixar qualquer modelo compatível com Ollama</h3>
              <p className="text-xs text-zinc-400">
                O TROPA AI não limita você ao catálogo abaixo. Digite qualquer tag da biblioteca Ollama (ex.:{' '}
                <code className="text-zinc-200 font-mono">llama3.2:1b</code>,{' '}
                <code className="text-zinc-200 font-mono">mistral-nemo:12b</code>,{' '}
                <code className="text-zinc-200 font-mono">deepseek-r1:8b</code>,{' '}
                <code className="text-zinc-200 font-mono">llava:7b</code>,{' '}
                <code className="text-zinc-200 font-mono">codellama:7b</code>).
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customOllamaTag}
                onChange={(e) => setCustomOllamaTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleDownloadCustomTag();
                  }
                }}
                placeholder="Ex.: qwen2.5-coder:7b ou usuario/modelo:tag"
                className="flex-1 bg-[#060607] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-red-600"
              />
              <button
                type="button"
                disabled={startingCustomPull || !customOllamaTag.trim()}
                onClick={() => void handleDownloadCustomTag()}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
              >
                {startingCustomPull ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>BAIXAR MODELO</span>
              </button>
            </div>
            <p className="text-[11px] text-zinc-500">
              Modelos são sempre testáveis por sua conta e risco — o indicador de compatibilidade apenas orienta sobre RAM, VRAM e disco.
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-zinc-400 uppercase tracking-wide px-1">
              Sugestões rápidas (referência)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {catalog.map((item) => {
                const alreadyInstalled = library.some((m) => m.ollamaTag === item.ollamaTag);
                const activeJob = jobs.find(
                  (j) =>
                    (j.catalogId === item.id || j.ollamaTag === item.ollamaTag) &&
                    (j.status === 'running' || j.status === 'verifying')
                );
                const cs = item.compatibility ? getCompatibilityStyle(item.compatibility.level) : null;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-white">{item.name}</h4>
                          <p className="text-[11px] text-zinc-400">
                            {item.developer} · <code className="font-mono">{item.ollamaTag}</code>
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-zinc-200 tabular-nums">{item.sizeLabel}</span>
                      </div>

                      <p className="text-xs text-zinc-400 leading-relaxed">{item.description}</p>

                      <div className="flex flex-wrap gap-1.5">
                        <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">
                          {item.supportsVision ? 'Suporta imagens (VISÃO)' : 'Somente texto'}
                        </span>
                        {item.compatibility && cs && (
                          <span
                            title={item.compatibility.explanation}
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border inline-flex items-center gap-1.5 ${cs.badge}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${cs.dot}`} />
                            <span>{cs.shortLabel}</span>
                          </span>
                        )}
                        <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                          {item.license}
                        </span>
                      </div>
                      {item.compatibility && (
                        <p className="text-[11px] text-zinc-400">
                          {item.compatibility.explanation}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-800/80">
                      <a
                        href={item.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Origem oficial</span>
                      </a>

                      <button
                        type="button"
                        disabled={Boolean(activeJob)}
                        onClick={() =>
                          alreadyInstalled ? setSubTab('installed') : void handleDownloadCatalogModel(item)
                        }
                        className={`px-4 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                          alreadyInstalled
                            ? 'bg-emerald-950/60 border border-emerald-700/60 text-emerald-300'
                            : 'bg-red-600 hover:bg-red-500 text-white'
                        } disabled:opacity-50`}
                      >
                        {activeJob ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>BAIXANDO {activeJob.progressPct}%</span>
                          </>
                        ) : alreadyInstalled ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>INSTALADO</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5" />
                            <span>BAIXAR MODELO</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ---- SUB-TAB 5: MANAGE DEFAULTS, HARDWARE & DIAGNOSTICS ---- */}
      {!loading && subTab === 'manage' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">Modelos padrão por função</h3>
            <p className="text-xs text-zinc-400">
              Você pode reutilizar o mesmo modelo em mais de uma função. Imagens nunca serão enviadas para um modelo sem suporte real a visão.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <label className="space-y-1.5">
                <span className="text-zinc-300 inline-flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-red-400" /> Conversa padrão
                </span>
                <select
                  value={localDefaults.defaultChatModelId}
                  onChange={(e) => updateLocalDefaults({ defaultChatModelId: e.target.value })}
                  className="w-full bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
                >
                  <option value="">Usar modelo online</option>
                  {library
                    .filter((m) => m.ollamaTag)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-zinc-300 inline-flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-red-400" /> Visão da tela (somente multimodais)
                </span>
                <select
                  value={localDefaults.defaultVisionModelId}
                  onChange={(e) => updateLocalDefaults({ defaultVisionModelId: e.target.value })}
                  className="w-full bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
                >
                  <option value="">Usar visão online</option>
                  {library
                    .filter((m) => m.supportsVision && m.ollamaTag)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-zinc-300 inline-flex items-center gap-1.5">
                  <Code2 className="w-3.5 h-3.5 text-red-400" /> Programação
                </span>
                <select
                  value={localDefaults.defaultCodingModelId}
                  onChange={(e) => updateLocalDefaults({ defaultCodingModelId: e.target.value })}
                  className="w-full bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
                >
                  <option value="">Usar modelo online</option>
                  {library
                    .filter((m) => m.ollamaTag)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} {m.capabilities.includes('code') ? '(Código)' : ''}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </section>

          {hardware && (
            <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Recursos do computador</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-[#060607] border border-zinc-800 p-3">
                  <span className="text-zinc-500 block">RAM livre / total</span>
                  <span className="text-white font-semibold">
                    {formatBytes(hardware.ramFreeBytes)} / {formatBytes(hardware.ramTotalBytes)}
                  </span>
                </div>
                <div className="rounded-xl bg-[#060607] border border-zinc-800 p-3">
                  <span className="text-zinc-500 block">Espaço em disco</span>
                  <span className="text-white font-semibold">
                    {hardware.diskFreeBytes ? formatBytes(hardware.diskFreeBytes) : 'Não informado'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#060607] border border-zinc-800 p-3">
                  <span className="text-zinc-500 block">GPU / VRAM</span>
                  <span className="text-white font-semibold break-words">
                    {hardware.gpuName || 'Somente CPU'}
                    {hardware.gpuVramTotalBytes
                      ? ` (${hardware.gpuVramFreeBytes ? `${formatBytes(hardware.gpuVramFreeBytes)} / ` : ''}${formatBytes(hardware.gpuVramTotalBytes)})`
                      : ''}
                  </span>
                </div>
                <div className="rounded-xl bg-[#060607] border border-zinc-800 p-3">
                  <span className="text-zinc-500 block">CPU</span>
                  <span className="text-white font-semibold break-words">
                    {hardware.cpuModel ? `${hardware.cpuModel} · ` : ''}
                    {hardware.cpuCores} núcleos ({hardware.arch})
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-zinc-500">
                Downloads e atualizações exigem internet; após instalado, modelos locais funcionam offline sem servidores externos.
              </p>
            </section>
          )}

          {diagnosticText && (
            <section className="rounded-2xl border border-red-900/70 bg-[#0E0E10] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-red-300">Diagnóstico do último erro</h4>
                <button
                  type="button"
                  onClick={() => void handleCopyDiagnostic(diagnosticText)}
                  className="px-3 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedDiag ? 'Copiado!' : 'Copiar diagnóstico'}</span>
                </button>
              </div>
              <pre className="text-[11px] font-mono text-zinc-300 bg-[#060607] rounded-xl p-3 overflow-x-auto whitespace-pre-wrap">
                {diagnosticText}
              </pre>
            </section>
          )}
        </div>
      )}

      {/* Removal Confirmation Modal (never deletes user originals!) */}
      {confirmRemove && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-800/70 bg-[#0E0E10] p-6 space-y-4">
            <h3 className="text-base font-bold text-white">Remover modelo local?</h3>
            <p className="text-xs text-zinc-300 leading-relaxed">
              O modelo <strong>{confirmRemove.name}</strong> será descarregado da memória e os arquivos armazenados na pasta gerenciada do TROPA AI serão apagados.
            </p>
            <p className="text-xs text-emerald-300">
              Os arquivos originais em outras pastas do seu computador NÃO serão alterados ou apagados.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRemove(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRemove()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white"
              >
                Confirmar remoção
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
