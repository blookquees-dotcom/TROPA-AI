import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  FolderKanban,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Info,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { LuaCodeEditor, type LuaCodeEditorHandle } from './LuaCodeEditor';

type ModScriptLanguage = 'lua' | 'luau' | 'roblox_luau';
type ModTab = 'editor' | 'projects' | 'studio' | 'security' | 'ai';

interface ModSecurityLimits {
  timeoutMs: number;
  maxInstructions: number;
  maxMemoryMb: number;
  maxOutputLines: number;
  allowSandboxRun: boolean;
}

interface ModEditorPrefs {
  theme: 'obsidian' | 'midnight' | 'crimson';
  fontSize: number;
  tabSize: number;
  useSpaces: boolean;
  wordWrap: boolean;
  autoAnalyze: boolean;
  security: ModSecurityLimits;
}

interface ModProjectRecord {
  id: string;
  name: string;
  description: string;
  studioPlacePath?: string;
  createdAt: string;
  updatedAt: string;
}

interface ModScriptRecord {
  id: string;
  projectId: string;
  name: string;
  relativePath: string;
  language: ModScriptLanguage;
  updatedAt: string;
  createdAt: string;
  sizeBytes: number;
}

interface ModAnalysisHistoryEntry {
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

interface ModDiagnostic {
  category: 'syntax_error' | 'quality_warning' | 'unknown_api' | 'roblox_env_dep' | 'security_notice';
  severity: 'error' | 'warning' | 'info';
  line: number;
  column: number;
  message: string;
  symbol?: string;
}

interface ModAnalysisResult {
  detectedLanguage: ModScriptLanguage;
  languageReasons: string[];
  status: 'valid' | 'warnings' | 'errors' | 'inconclusive';
  parserUsed: string;
  parseSucceeded: boolean;
  summary: string;
  diagnostics: ModDiagnostic[];
  counts: {
    syntaxErrors: number;
    qualityWarnings: number;
    unknownApis: number;
    robloxEnvDeps: number;
    securityNotices: number;
  };
  robloxApisUsed: string[];
  unknownApis: string[];
  canRunInSandbox: boolean;
  sandboxReason: string;
  staticDisclaimer: string;
}

interface SandboxRunResult {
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

interface RobloxProcessInfo {
  pid: number;
  name: string;
  variant: 'web_installer' | 'microsoft_store' | 'studio';
  variantLabel: string;
  path: string;
  windowTitle: string;
  cpuSeconds: number | null;
  memoryMb: number;
  startedAt: string | null;
  sessionSeconds: number | null;
}

interface RobloxAccountInfo {
  username: string | null;
  userId: string | null;
  avatarUrl: string | null;
  experienceName: string | null;
  placeId: string | null;
  universeId: string | null;
  playingCount: number | null;
  connectionState: string;
  sessionSeconds: number | null;
  sourceNote: string;
}

interface RobloxStatusSnapshot {
  state: 'OFFLINE' | 'CONECTADO' | 'EM_JOGO' | 'ERRO';
  stateReason: string;
  monitoringActive?: boolean;
  technicalError?: string | null;
  platformSupported: boolean;
  checkedAt: string;
  activeVariant: 'web_installer' | 'microsoft_store' | 'studio' | null;
  processes: RobloxProcessInfo[];
  installedVariants?: {
    webInstaller: boolean;
    microsoftStore: boolean;
    studio: boolean;
  };
  studioInstalled: boolean;
  studioPath: string | null;
  studioRunning: boolean;
  performance: {
    cpuPercent: number | null;
    memoryMb: number | null;
    fps: number | null;
    fpsNote: string;
    sessionSeconds: number | null;
    stability: 'offline' | 'stable' | 'attention' | 'high_load';
    warnings: string[];
  };
  accountInfo: RobloxAccountInfo;
}

interface ModPanelProps {
  accentColor?: string;
  language?: 'pt-BR' | 'en-US';
  aiProvider?: string;
  aiModel?: string;
}

const DEFAULT_SCRIPT = `-- Bem-vindo ao módulo MOD do TROPA AI 5.3.0
local function saudar(nome)
  return "Olá, " .. tostring(nome) .. "! Sandbox Lua 5.3 ativo."
end

for i = 1, 3 do
  print(i, saudar("TROPA"))
end
`;

const LANG_BADGE: Record<ModScriptLanguage, { label: string; cls: string }> = {
  lua: { label: 'Lua 5.3', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  luau: { label: 'Luau', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  roblox_luau: { label: 'Roblox Luau', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
};

const QUICK_AI_PROMPTS = [
  'Analisar script',
  'Encontrar erro',
  'Explicar função',
  'Melhorar organização',
  'Verificar se é Luau',
  'Ajudar a testar no Studio',
];

function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--';
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(r).padStart(2, '0')}s`;
  return `${r}s`;
}

function makeClientRunId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  }
  return 'run-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function ModPanel({
  accentColor = '#ef4444',
  language = 'pt-BR',
  aiProvider = 'google',
  aiModel = '',
}: ModPanelProps) {
  const [subTab, setSubTab] = useState<ModTab>('editor');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);

  // Roblox live status
  const [roblox, setRoblox] = useState<RobloxStatusSnapshot | null>(null);
  const [loadingRoblox, setLoadingRoblox] = useState(false);
  const [manualUsername, setManualUsername] = useState('');
  const [manualPlaceId, setManualPlaceId] = useState('');
  const [lookupResult, setLookupResult] = useState<Partial<RobloxAccountInfo> | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  // CLOSE ALL modal
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [selectedPids, setSelectedPids] = useState<number[]>([]);
  const [closingPids, setClosingPids] = useState(false);

  // Workspace persistence
  const [dataDir, setDataDir] = useState('');
  const [projects, setProjects] = useState<ModProjectRecord[]>([]);
  const [scripts, setScripts] = useState<ModScriptRecord[]>([]);
  const [history, setHistory] = useState<ModAnalysisHistoryEntry[]>([]);
  const [prefs, setPrefs] = useState<ModEditorPrefs>({
    theme: 'obsidian',
    fontSize: 13,
    tabSize: 2,
    useSpaces: true,
    wordWrap: false,
    autoAnalyze: true,
    security: {
      timeoutMs: 2000,
      maxInstructions: 250000,
      maxMemoryMb: 64,
      maxOutputLines: 200,
      allowSandboxRun: true,
    },
  });

  // Editor state
  const [selectedProjectId, setSelectedProjectId] = useState<string>('proj-default');
  const [currentScriptId, setCurrentScriptId] = useState<string | null>(null);
  const [scriptName, setScriptName] = useState('novo-script.lua');
  const [code, setCode] = useState(DEFAULT_SCRIPT);
  const [analysis, setAnalysis] = useState<ModAnalysisResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [running, setRunning] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<SandboxRunResult | null>(null);
  const [diagFilter, setDiagFilter] = useState<'all' | ModDiagnostic['category']>('all');

  // Project creation / Studio
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [studioPlacePath, setStudioPlacePath] = useState('');
  const [studioBusy, setStudioBusy] = useState(false);

  // IA MOD chat
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const [aiReply, setAiReply] = useState('');
  const [aiError, setAiError] = useState('');
  const aiAbortRef = useRef<AbortController | null>(null);

  const editorRef = useRef<LuaCodeEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((kind: 'ok' | 'err' | 'info', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/mod/workspace');
      if (!res.ok) return;
      const data = await res.json();
      setDataDir(String(data.dataDir || ''));
      if (Array.isArray(data.projects)) {
        setProjects(data.projects);
        setSelectedProjectId((prev) =>
          data.projects.some((p: ModProjectRecord) => p.id === prev)
            ? prev
            : data.projects[0]?.id || 'proj-default'
        );
      }
      if (Array.isArray(data.scripts)) setScripts(data.scripts);
      if (Array.isArray(data.history)) setHistory(data.history);
      if (data.prefs) setPrefs(data.prefs);
    } catch {
      // Keep UI responsive
    }
  }, []);

  const refreshRobloxStatus = useCallback(
    async (manual = false) => {
      setLoadingRoblox(true);
      try {
        const res = await fetch(manual ? '/api/mod/roblox/status?force=1' : '/api/mod/roblox/status');
        if (!res.ok) throw new Error('Não foi possível consultar o status do Roblox.');
        const data: RobloxStatusSnapshot = await res.json();
        setRoblox(data);
        if (data.technicalError) {
          console.warn('[TROPA MOD] Diagnóstico da detecção Roblox:', data.technicalError);
        }
      } catch (err: any) {
        if (manual) {
          showToast('err', err?.message || 'Erro ao verificar Roblox.');
        }
      } finally {
        setLoadingRoblox(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadWorkspace();
    void refreshRobloxStatus(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshRobloxStatus(false);
      }
    }, 3000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshRobloxStatus(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      aiAbortRef.current?.abort();
    };
  }, [loadWorkspace, refreshRobloxStatus]);

  // Run automatic lightweight analysis after short pause when enabled
  useEffect(() => {
    if (!prefs.autoAnalyze) return;
    const t = window.setTimeout(() => {
      if (!code.trim()) return;
      void fetch('/api/mod/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, scriptName, scriptId: currentScriptId, recordHistory: false }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.analysis) setAnalysis(d.analysis);
        })
        .catch(() => {});
    }, 700);
    return () => window.clearTimeout(t);
  }, [code, prefs.autoAnalyze, scriptName, currentScriptId]);

  const mergedAccount = useMemo<RobloxAccountInfo | null>(() => {
    if (!roblox) return null;
    return {
      ...roblox.accountInfo,
      username: lookupResult?.username ?? roblox.accountInfo.username,
      userId: lookupResult?.userId ?? roblox.accountInfo.userId,
      avatarUrl: lookupResult?.avatarUrl ?? roblox.accountInfo.avatarUrl,
      experienceName: lookupResult?.experienceName ?? roblox.accountInfo.experienceName,
      placeId: lookupResult?.placeId ?? roblox.accountInfo.placeId,
      universeId: lookupResult?.universeId ?? roblox.accountInfo.universeId,
      playingCount: lookupResult?.playingCount ?? roblox.accountInfo.playingCount,
    };
  }, [roblox, lookupResult]);

  const handlePublicLookup = async (e: FormEvent) => {
    e.preventDefault();
    const username = manualUsername.trim();
    const placeId = manualPlaceId.trim();
    if (!username && !placeId) {
      showToast('info', 'Informe um usuário Roblox ou Place ID público.');
      return;
    }
    setLookupLoading(true);
    try {
      const res = await fetch('/api/mod/roblox/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username || undefined,
          placeId: placeId || undefined,
          userId: roblox?.accountInfo.userId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Falha na consulta pública.');
      setLookupResult(data.info || null);
      if (!data.info || Object.keys(data.info).length === 0) {
        showToast('info', 'Nenhum dado público retornado pela API oficial do Roblox.');
      } else {
        showToast('ok', 'Dados públicos atualizados.');
      }
    } catch (err: any) {
      showToast('err', err?.message || 'Erro na consulta pública Roblox.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleAnalyze = async () => {
    setAnalyzing(true);
    try {
      const res = await fetch('/api/mod/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          scriptName,
          scriptId: currentScriptId || undefined,
          recordHistory: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao analisar script.');
      setAnalysis(data.analysis);
      if (data.historyEntry) {
        setHistory((prev) => [data.historyEntry, ...prev].slice(0, 40));
      }
      showToast(
        data.analysis.status === 'errors' ? 'err' : 'ok',
        data.analysis.summary || 'Análise concluída.'
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Falha na análise.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSave = async () => {
    const cleanName = scriptName.trim() || 'novo-script.lua';
    setSaving(true);
    try {
      const res = await fetch('/api/mod/scripts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: currentScriptId || undefined,
          projectId: selectedProjectId,
          name: cleanName,
          content: code,
          language: analysis?.detectedLanguage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao salvar script.');
      setCurrentScriptId(data.script.id);
      setScriptName(data.script.name);
      await loadWorkspace();
      showToast('ok', `Salvo: ${data.script.name}`);
    } catch (err: any) {
      showToast('err', err?.message || 'Falha ao salvar script.');
    } finally {
      setSaving(false);
    }
  };

  const handleFormat = async () => {
    setFormatting(true);
    try {
      const res = await fetch('/api/mod/format', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao formatar.');
      setCode(data.formatted);
      showToast('ok', 'Código formatado.');
    } catch (err: any) {
      showToast('err', err?.message || 'Falha ao formatar.');
    } finally {
      setFormatting(false);
    }
  };

  const handleExecute = async () => {
    const runId = makeClientRunId();
    setRunning(true);
    setActiveRunId(runId);
    setRunResult(null);
    try {
      const res = await fetch('/api/mod/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, runId }),
      });
      const data: SandboxRunResult = await res.json();
      setRunResult(data);
      if (data.status === 'completed') {
        showToast('ok', `Executado no sandbox em ${data.durationMs} ms.`);
      } else if (data.status === 'blocked_roblox_api') {
        showToast('info', 'Script usa APIs Roblox/Luau — teste no Roblox Studio.');
      } else {
        showToast('err', data.error || 'Execução interrompida.');
      }
    } catch (err: any) {
      showToast('err', err?.message || 'Falha ao executar sandbox.');
    } finally {
      setRunning(false);
      setActiveRunId(null);
    }
  };

  const handleCancelRun = async () => {
    if (!activeRunId) return;
    try {
      await fetch(`/api/mod/execute/${encodeURIComponent(activeRunId)}/cancel`, { method: 'POST' });
      showToast('info', 'Cancelamento solicitado.');
    } catch {
      // Ignore
    }
  };

  const handleOpenScript = async (id: string) => {
    try {
      const res = await fetch(`/api/mod/scripts/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Script não encontrado.');
      setCurrentScriptId(data.script.id);
      setSelectedProjectId(data.script.projectId);
      setScriptName(data.script.name);
      setCode(data.content);
      setRunResult(null);
      setSubTab('editor');
      showToast('ok', `Aberto: ${data.script.name}`);
    } catch (err: any) {
      showToast('err', err?.message || 'Erro ao abrir script.');
    }
  };

  const handleDeleteScript = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/mod/scripts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Falha ao excluir script.');
      if (currentScriptId === id) {
        setCurrentScriptId(null);
        setScriptName('novo-script.lua');
      }
      await loadWorkspace();
      showToast('ok', `Excluído: ${name}`);
    } catch (err: any) {
      showToast('err', err?.message || 'Erro ao excluir.');
    }
  };

  const handleUploadLocalFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCurrentScriptId(null);
      setScriptName(file.name);
      setCode(String(reader.result || ''));
      setRunResult(null);
      showToast('ok', `Importado: ${file.name}`);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleDownloadScript = () => {
    const ext = analysis?.detectedLanguage === 'lua' ? '.lua' : '.luau';
    const finalName = /\.(lua|luau)$/i.test(scriptName) ? scriptName : `${scriptName}${ext}`;
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    try {
      const res = await fetch('/api/mod/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newProjectName.trim(),
          description: newProjectDesc.trim(),
          studioPlacePath: studioPlacePath.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao criar projeto.');
      setNewProjectName('');
      setNewProjectDesc('');
      await loadWorkspace();
      setSelectedProjectId(data.project.id);
      showToast('ok', `Projeto criado: ${data.project.name}`);
    } catch (err: any) {
      showToast('err', err?.message || 'Erro ao criar projeto.');
    }
  };

  const handleSavePrefs = async (next: ModEditorPrefs) => {
    setPrefs(next);
    try {
      const res = await fetch('/api/mod/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error('Falha ao salvar preferências.');
      const d = await res.json();
      if (d?.prefs) setPrefs(d.prefs);
      showToast('ok', 'Preferências e limites salvos.');
    } catch (err: any) {
      showToast('err', err?.message || 'Erro ao salvar.');
    }
  };

  const handleOpenCloseAllModal = async () => {
    await refreshRobloxStatus();
    const pids = roblox?.processes.map((p) => p.pid) || [];
    setSelectedPids(pids);
    setCloseModalOpen(true);
  };

  const handleConfirmCloseSelected = async () => {
    if (selectedPids.length === 0) {
      showToast('info', 'Selecione pelo menos um processo Roblox.');
      return;
    }
    setClosingPids(true);
    try {
      const res = await fetch('/api/mod/roblox/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pids: selectedPids, confirmed: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao encerrar processos.');
      if (data.snapshot) setRoblox(data.snapshot);
      setRunResult(null);
      setCloseModalOpen(false);
      showToast(
        data.closedPids?.length > 0 ? 'ok' : 'info',
        `${data.closedPids?.length || 0} processo(s) encerrado(s) com segurança.`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Falha ao encerrar processos.');
    } finally {
      setClosingPids(false);
    }
  };

  const handleOpenStudio = async (placePath?: string) => {
    setStudioBusy(true);
    try {
      const res = await fetch('/api/mod/studio/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placePath: placePath || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.error || 'Roblox Studio indisponível.');
      showToast('ok', `Abrindo Roblox Studio${placePath ? ' com projeto' : ''}.`);
    } catch (err: any) {
      showToast('err', err?.message || 'Erro ao abrir Roblox Studio.');
    } finally {
      setStudioBusy(false);
    }
  };

  const askModAi = async (promptLabel: string) => {
    const trimmed = promptLabel.trim();
    if (!trimmed) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setSubTab('ai');
    setAiStreaming(true);
    setAiReply('');
    setAiError('');

    const diagSummary = analysis
      ? [
          `Linguagem detectada: ${analysis.detectedLanguage}`,
          `Resumo da análise: ${analysis.summary}`,
          analysis.diagnostics.length > 0
            ? `Diagnósticos:\n${analysis.diagnostics
                .slice(0, 15)
                .map((d) => `- L${d.line}:C${d.column} [${d.category}] ${d.message}`)
                .join('\n')}`
            : 'Sem diagnósticos.',
        ].join('\n')
      : 'Ainda não analisado.';

    const message = [
      `[MOD ROBLOX - ${scriptName}]`,
      `Pedido: ${trimmed}`,
      diagSummary,
      `Código atual:\n\`\`\`lua\n${code.slice(0, 12000)}\n\`\`\``,
      'Responda de forma objetiva em português. NÃO tente injetar ou burlar segurança de jogos; foque em Lua/Luau legítimo e testes no Roblox Studio.',
    ].join('\n\n');

    try {
      const res = await fetch('/api/agent/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          aiProvider,
          aiModel: aiModel || undefined,
          language,
          history: [],
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `Erro HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let acc = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            const payload = JSON.parse(line.slice(6));
            if (payload.type === 'delta' && typeof payload.text === 'string') {
              acc += payload.text;
              setAiReply(acc);
            } else if (payload.type === 'done' && typeof payload.fullText === 'string') {
              setAiReply(payload.fullText);
            } else if (payload.type === 'error') {
              setAiError(String(payload.error || 'Erro no provedor de IA.'));
            }
          } catch {
            // Skip malformed SSE frame
          }
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setAiError(err?.message || 'Não foi possível consultar a IA agora.');
      }
    } finally {
      setAiStreaming(false);
    }
  };

  const filteredDiagnostics = useMemo(() => {
    if (!analysis) return [];
    if (diagFilter === 'all') return analysis.diagnostics;
    return analysis.diagnostics.filter((d) => d.category === diagFilter);
  }, [analysis, diagFilter]);

  const isInitialChecking = !roblox && loadingRoblox;
  const effectiveState = roblox?.state || 'OFFLINE';

  const stateBadgeLabel = isInitialChecking
    ? 'VERIFICANDO'
    : effectiveState === 'EM_JOGO'
      ? 'EM JOGO'
      : effectiveState === 'CONECTADO'
        ? 'CONECTADO'
        : effectiveState === 'ERRO'
          ? 'ERRO'
          : 'OFFLINE';

  const stateDotCls = isInitialChecking
    ? 'bg-sky-400 animate-pulse'
    : effectiveState === 'EM_JOGO'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-pulse'
      : effectiveState === 'CONECTADO'
        ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]'
        : effectiveState === 'ERRO'
          ? 'bg-rose-400'
          : 'bg-zinc-400';

  const stateBadgeCls = isInitialChecking
    ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
    : effectiveState === 'EM_JOGO'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      : effectiveState === 'CONECTADO'
        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        : effectiveState === 'ERRO'
          ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
          : 'bg-zinc-800/80 text-zinc-300 border-zinc-700';

  const stabilityBadge =
    roblox?.performance.stability === 'high_load'
      ? { label: 'Alto consumo', cls: 'text-rose-300' }
      : roblox?.performance.stability === 'attention'
        ? { label: 'Atenção', cls: 'text-amber-300' }
        : roblox?.performance.stability === 'stable'
          ? { label: 'Estável', cls: 'text-emerald-300' }
          : { label: 'Offline', cls: 'text-zinc-500' };

  const activeLang = analysis?.detectedLanguage || 'lua';

  return (
    <div className="mt-2 flex flex-col gap-2 text-xs text-zinc-100 h-[505px] max-h-[calc(100vh-110px)] overflow-hidden">
      {/* Top Status Strip + CLOSE ALL */}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 rounded-xl border border-zinc-800 bg-[#070709] px-2.5 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold tracking-wider inline-flex items-center gap-1.5 ${stateBadgeCls}`}>
            <span className={`w-2 h-2 rounded-full shrink-0 ${stateDotCls}`} />
            {stateBadgeLabel}
          </span>
          {roblox?.activeVariant && effectiveState !== 'OFFLINE' && (
            <span className="text-[10px] text-zinc-300 font-medium">
              {roblox.activeVariant === 'microsoft_store'
                ? 'Microsoft Store'
                : roblox.activeVariant === 'studio'
                  ? 'Roblox Studio'
                  : 'Site Oficial'}
            </span>
          )}
          <span
            className={`text-[10px] truncate ${
              effectiveState === 'ERRO'
                ? 'text-rose-300'
                : effectiveState === 'CONECTADO'
                  ? 'text-amber-200/90'
                  : effectiveState === 'EM_JOGO'
                    ? 'text-emerald-200/95 font-medium'
                    : 'text-zinc-500'
            }`}
            title={roblox?.technicalError || roblox?.stateReason || ''}
          >
            {effectiveState === 'CONECTADO'
              ? 'Aguardando entrada no jogo'
              : effectiveState === 'EM_JOGO'
                ? `${mergedAccount?.experienceName || 'Experiência ativa'} · Monitoramento ativo`
                : roblox?.stateReason || 'Verificando processos oficiais...'}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {effectiveState === 'EM_JOGO' && (
            <button
              type="button"
              onClick={() => setSubTab('studio')}
              className="px-2 py-1 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-700/60 text-emerald-200 inline-flex items-center gap-1 text-[10px] font-semibold"
              title="Testar scripts em projetos próprios no Roblox Studio (sem injeção em terceiros)"
            >
              <Wrench className="w-3 h-3" />
              Testar no Studio
            </button>
          )}
          <button
            type="button"
            onClick={() => void refreshRobloxStatus(true)}
            disabled={loadingRoblox}
            className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 inline-flex items-center gap-1 text-[10px]"
            title="Atualizar status do Roblox"
          >
            <RefreshCw className={`w-3 h-3 ${loadingRoblox ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => void handleOpenCloseAllModal()}
            className="px-2 py-1 rounded-lg bg-red-950/80 hover:bg-red-900 border border-red-700/70 text-red-200 inline-flex items-center gap-1 text-[10px] font-bold"
            title="Fechar somente processos oficiais do Roblox selecionados"
          >
            <Power className="w-3 h-3" />
            CLOSE ALL
          </button>
        </div>
      </div>

      {/* Compact Account / Experience + Performance Bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 shrink-0">
        <div className="rounded-xl border border-zinc-800/90 bg-[#070709] px-2.5 py-2 flex items-center gap-2 min-w-0">
          {mergedAccount?.avatarUrl ? (
            <img
              src={mergedAccount.avatarUrl}
              alt={mergedAccount.username || 'Avatar Roblox'}
              className="w-8 h-8 rounded-full border border-zinc-700 shrink-0 object-cover"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center shrink-0">
              <Gamepad2 className="w-4 h-4 text-zinc-500" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white truncate">
              <span className="truncate">
                {mergedAccount?.username ||
                  (mergedAccount?.userId ? `ID ${mergedAccount.userId}` : 'Conta não identificada')}
              </span>
              {effectiveState === 'EM_JOGO' && mergedAccount?.placeId && (
                <span className="text-[9px] text-emerald-300/90 font-mono">Place #{mergedAccount.placeId}</span>
              )}
            </div>
            <p className="text-[10px] text-zinc-400 truncate">
              {effectiveState === 'EM_JOGO' && mergedAccount?.experienceName
                ? `${mergedAccount.experienceName}${mergedAccount.playingCount !== null ? ` · ${mergedAccount.playingCount.toLocaleString('pt-BR')} jogando` : ''}`
                : effectiveState === 'CONECTADO'
                  ? 'Aguardando entrada no jogo · Processo conectado'
                  : mergedAccount?.sourceNote || 'Nenhum processo Roblox detectado.'}
            </p>
          </div>
          <form onSubmit={handlePublicLookup} className="hidden lg:flex items-center gap-1 shrink-0">
            <input
              type="text"
              value={manualUsername}
              onChange={(e) => setManualUsername(e.target.value)}
              placeholder="User"
              className="w-20 rounded-md bg-black border border-zinc-800 px-1.5 py-1 text-[10px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
            />
            <input
              type="text"
              value={manualPlaceId}
              onChange={(e) => setManualPlaceId(e.target.value)}
              placeholder="Place ID"
              className="w-20 rounded-md bg-black border border-zinc-800 px-1.5 py-1 text-[10px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
            />
            <button
              type="submit"
              disabled={lookupLoading}
              className="p-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200"
              title="Consultar dados públicos oficiais do Roblox"
            >
              {lookupLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
            </button>
          </form>
        </div>

        {/* Performance Monitor */}
        <div className="rounded-xl border border-zinc-800/90 bg-[#070709] px-2.5 py-2 flex items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1" title="Uso de CPU dos processos Roblox">
              <Cpu className="w-3.5 h-3.5 text-zinc-500" />
              <span className="text-zinc-400">CPU:</span>
              <span className={`font-mono ${roblox?.performance.cpuPercent !== null && roblox?.performance.cpuPercent !== undefined ? 'text-white' : 'text-zinc-500'}`}>
                {roblox?.performance.cpuPercent !== null && roblox?.performance.cpuPercent !== undefined
                  ? `${roblox.performance.cpuPercent}%`
                  : 'Indisp.'}
              </span>
            </div>
            <div className="flex items-center gap-1" title="Memória RAM dos processos Roblox">
              <HardDrive className="w-3.5 h-3.5 text-zinc-500" />
              <span className="text-zinc-400">RAM:</span>
              <span className={`font-mono ${roblox?.performance.memoryMb !== null && roblox?.performance.memoryMb !== undefined ? 'text-white' : 'text-zinc-500'}`}>
                {roblox?.performance.memoryMb !== null && roblox?.performance.memoryMb !== undefined
                  ? `${roblox.performance.memoryMb} MB`
                  : 'Indisp.'}
              </span>
            </div>
            <div className="flex items-center gap-1" title={roblox?.performance.fpsNote || 'FPS indisponível externamente'}>
              <Activity className="w-3.5 h-3.5 text-zinc-500" />
              <span className="text-zinc-400">FPS:</span>
              <span className="font-mono text-zinc-500">
                {roblox?.performance.fps !== null && roblox?.performance.fps !== undefined
                  ? `${roblox.performance.fps}`
                  : 'Indisp.'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-zinc-500 font-mono">
              {formatDuration(roblox?.performance.sessionSeconds)}
            </span>
            <span className={`font-semibold ${stabilityBadge.cls}`}>{stabilityBadge.label}</span>
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-1.5 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'editor', label: 'Editor', icon: Code2 },
              { id: 'projects', label: 'Projetos', icon: FolderKanban },
              { id: 'studio', label: 'Studio', icon: Wrench },
              { id: 'security', label: 'Segurança', icon: Shield },
              { id: 'ai', label: 'IA MOD', icon: Bot },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                subTab === id
                  ? 'bg-zinc-800 text-white border border-zinc-600'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900 border border-transparent'
              }`}
            >
              <Icon className="w-3 h-3" />
              {label}
            </button>
          ))}
        </div>
        {toast && (
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] truncate max-w-[260px] border ${
              toast.kind === 'ok'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : toast.kind === 'err'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
            }`}
          >
            {toast.text}
          </span>
        )}
      </div>

      {/* Sub-tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {subTab === 'editor' && (
          <div className="flex-1 min-h-0 flex flex-col gap-2">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="rounded-lg bg-[#070709] border border-zinc-800 px-2 py-1 text-[10px] text-zinc-200 max-w-[140px]"
                title="Projeto"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={scriptName}
                onChange={(e) => setScriptName(e.target.value)}
                className="rounded-lg bg-[#070709] border border-zinc-800 px-2 py-1 text-[10px] text-white w-36 focus:outline-none focus:border-zinc-600"
                placeholder="script.lua"
                title="Nome do script"
              />
              <span className={`px-1.5 py-0.5 rounded-md border text-[9px] font-semibold ${LANG_BADGE[activeLang].cls}`}>
                {LANG_BADGE[activeLang].label}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".lua,.luau,.txt"
                className="hidden"
                onChange={handleUploadLocalFile}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-1.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300"
                title="Abrir arquivo .lua/.luau do computador"
              >
                <Upload className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={handleDownloadScript}
                className="px-1.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300"
                title="Baixar script"
              >
                <Download className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => editorRef.current?.openFind()}
                className="px-1.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300"
                title="Buscar no código (Ctrl+F)"
              >
                <Search className="w-3 h-3" />
              </button>

              <div className="flex items-center gap-1 ml-auto">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 inline-flex items-center gap-1 text-[10px] font-semibold"
                >
                  {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  SALVAR
                </button>
                <button
                  type="button"
                  onClick={() => void handleAnalyze()}
                  disabled={analyzing}
                  className="px-2 py-1 rounded-lg bg-sky-950/80 hover:bg-sky-900 border border-sky-700/70 text-sky-200 inline-flex items-center gap-1 text-[10px] font-semibold"
                >
                  {analyzing ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                  ANALISAR
                </button>
                <button
                  type="button"
                  onClick={() => void handleFormat()}
                  disabled={formatting}
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 inline-flex items-center gap-1 text-[10px] font-semibold"
                >
                  <Wand2 className="w-3 h-3" />
                  FORMATAR
                </button>
                {running ? (
                  <button
                    type="button"
                    onClick={() => void handleCancelRun()}
                    className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-black inline-flex items-center gap-1 text-[10px] font-bold"
                  >
                    <Square className="w-3 h-3" />
                    CANCELAR
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleExecute()}
                    className="px-2 py-1 rounded-lg text-white inline-flex items-center gap-1 text-[10px] font-bold hover:opacity-90"
                    style={{ backgroundColor: accentColor }}
                    title="Executa Lua puro em sandbox isolado (APIs Roblox exigem Studio)"
                  >
                    <Play className="w-3 h-3" />
                    EXECUTAR
                  </button>
                )}
              </div>
            </div>

            {/* Editor + Diagnostics Split */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-2">
              <div className="min-h-0 flex flex-col">
                <LuaCodeEditor
                  ref={editorRef}
                  value={code}
                  onChange={setCode}
                  theme={prefs.theme}
                  fontSize={prefs.fontSize}
                  tabSize={prefs.tabSize}
                  useSpaces={prefs.useSpaces}
                  wordWrap={prefs.wordWrap}
                />
              </div>

              {/* Right Diagnostics & Sandbox Output Column */}
              <div className="min-h-0 flex flex-col gap-2 overflow-hidden">
                {/* Analysis panel */}
                <div className="flex-1 min-h-0 rounded-xl border border-zinc-800 bg-[#070709] flex flex-col overflow-hidden">
                  <div className="px-2.5 py-1.5 border-b border-zinc-800 flex items-center justify-between gap-1 shrink-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                      Diagnóstico AST
                    </span>
                    {analysis && (
                      <div className="flex items-center gap-1 text-[9px] font-mono">
                        <span className="text-rose-400">{analysis.counts.syntaxErrors}E</span>
                        <span className="text-amber-300">{analysis.counts.qualityWarnings}A</span>
                        <span className="text-sky-300">{analysis.counts.unknownApis}?</span>
                        <span className="text-violet-300">{analysis.counts.robloxEnvDeps}R</span>
                        <span className="text-orange-300">{analysis.counts.securityNotices}S</span>
                      </div>
                    )}
                  </div>

                  {/* Category filter */}
                  {analysis && analysis.diagnostics.length > 0 && (
                    <div className="px-2 py-1 border-b border-zinc-800/70 flex items-center gap-1 overflow-x-auto shrink-0">
                      {(
                        [
                          ['all', 'Todos'],
                          ['syntax_error', 'Erros'],
                          ['quality_warning', 'Avisos'],
                          ['unknown_api', 'Inconcl.'],
                          ['roblox_env_dep', 'Roblox'],
                          ['security_notice', 'Segurança'],
                        ] as const
                      ).map(([cat, label]) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setDiagFilter(cat)}
                          className={`px-1.5 py-0.5 rounded text-[9px] shrink-0 ${
                            diagFilter === cat ? 'bg-zinc-700 text-white' : 'text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                    {!analysis ? (
                      <p className="text-[10px] text-zinc-500">Clique em ANALISAR para inspecionar sintaxe, APIs e segurança.</p>
                    ) : (
                      <>
                        <p className="text-[10px] text-zinc-300 leading-snug">{analysis.summary}</p>
                        {filteredDiagnostics.length === 0 ? (
                          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-1.5 text-[10px] text-emerald-300">
                            Nenhum item nesta categoria.
                          </div>
                        ) : (
                          filteredDiagnostics.map((d, idx) => (
                            <button
                              key={`${d.category}-${d.line}-${idx}`}
                              type="button"
                              onClick={() => editorRef.current?.jumpTo(d.line, d.column)}
                              className="w-full text-left rounded-lg border border-zinc-800 hover:border-zinc-600 bg-zinc-950 px-2 py-1.5 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-1 text-[9px] mb-0.5">
                                <span
                                  className={
                                    d.category === 'syntax_error'
                                      ? 'text-rose-400 font-bold'
                                      : d.category === 'security_notice'
                                        ? 'text-orange-300 font-bold'
                                        : d.category === 'unknown_api'
                                          ? 'text-sky-300 font-semibold'
                                          : d.category === 'roblox_env_dep'
                                            ? 'text-violet-300 font-semibold'
                                            : 'text-amber-300 font-semibold'
                                  }
                                >
                                  {d.category === 'syntax_error'
                                    ? 'Erro sintático'
                                    : d.category === 'security_notice'
                                      ? 'Alerta segurança'
                                      : d.category === 'unknown_api'
                                        ? 'API desconhecida'
                                        : d.category === 'roblox_env_dep'
                                          ? 'API Roblox'
                                          : 'Qualidade'}
                                </span>
                                <span className="font-mono text-zinc-500">L{d.line}:C{d.column}</span>
                              </div>
                              <p className="text-[10px] text-zinc-300 leading-snug">{d.message}</p>
                            </button>
                          ))
                        )}
                        <p className="text-[9px] text-zinc-500 pt-1 border-t border-zinc-800/80 leading-snug flex items-start gap-1">
                          <Info className="w-3 h-3 shrink-0 mt-0.5 text-zinc-600" />
                          <span>{analysis.staticDisclaimer}</span>
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {/* Sandbox Console */}
                <div className="h-32 rounded-xl border border-zinc-800 bg-[#050507] flex flex-col overflow-hidden shrink-0">
                  <div className="px-2.5 py-1 border-b border-zinc-800 flex items-center justify-between text-[10px]">
                    <span className="font-bold uppercase tracking-wider text-zinc-400">Console Sandbox</span>
                    {runResult && (
                      <span
                        className={`font-mono text-[9px] ${
                          runResult.status === 'completed'
                            ? 'text-emerald-400'
                            : runResult.status === 'blocked_roblox_api'
                              ? 'text-violet-300'
                              : 'text-rose-400'
                        }`}
                      >
                        {runResult.status} · {runResult.durationMs}ms
                      </span>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-2 font-mono text-[10px] space-y-0.5">
                    {running && (
                      <p className="text-amber-300 flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" /> Executando em sandbox Lua 5.3 isolado...
                      </p>
                    )}
                    {!running && !runResult && (
                      <p className="text-zinc-600">
                        Executa apenas Lua puro em sandbox isolado (sem io/os/rede). APIs Roblox exigem Studio.
                      </p>
                    )}
                    {runResult?.stdout.map((line, i) => (
                      <div key={i} className="text-emerald-200 whitespace-pre-wrap break-all">
                        {line}
                      </div>
                    ))}
                    {runResult?.truncated && (
                      <div className="text-amber-300">[saída truncada pelo limite configurado]</div>
                    )}
                    {runResult?.error && (
                      <div className="text-rose-300 whitespace-pre-wrap">{runResult.error}</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {subTab === 'projects' && (
          <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2.5 pr-1">
            <div className="space-y-2.5">
              <form onSubmit={handleCreateProject} className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2">
                <p className="text-[11px] font-bold text-white flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-red-400" />
                  Novo Projeto MOD
                </p>
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Nome do projeto (ex.: Meu Jogo Obby)"
                  className="w-full rounded-lg bg-black border border-zinc-800 px-2.5 py-1.5 text-[11px] text-white"
                />
                <input
                  type="text"
                  value={newProjectDesc}
                  onChange={(e) => setNewProjectDesc(e.target.value)}
                  placeholder="Descrição opcional"
                  className="w-full rounded-lg bg-black border border-zinc-800 px-2.5 py-1.5 text-[11px] text-white"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg text-white text-[11px] font-semibold"
                  style={{ backgroundColor: accentColor }}
                >
                  Criar Projeto
                </button>
              </form>

              <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-1.5">
                <p className="text-[11px] font-bold text-white">Armazenamento Isolado</p>
                <p className="text-[10px] font-mono text-zinc-400 break-all">
                  {dataDir || '%LOCALAPPDATA%\\TROPA AI\\data\\mod'}
                </p>
                <p className="text-[10px] text-zinc-500">
                  Scripts, projetos, histórico e preferências do MOD ficam separados dos chats e configurações gerais da Tropa.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2">
                <p className="text-[11px] font-bold text-white">Scripts Salvos ({scripts.length})</p>
                {scripts.length === 0 ? (
                  <p className="text-[10px] text-zinc-500">Nenhum script salvo ainda. Use SALVAR no editor.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {scripts.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenScript(s.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-[11px] font-semibold text-white truncate">{s.name}</p>
                          <p className="text-[9px] text-zinc-500">
                            {LANG_BADGE[s.language].label} · {s.sizeBytes} B
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteScript(s.id, s.name)}
                          className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-950/50"
                          title="Excluir script"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2">
                <p className="text-[11px] font-bold text-white">Histórico de Análises ({history.length})</p>
                {history.length === 0 ? (
                  <p className="text-[10px] text-zinc-500">Execute ANALISAR no editor para registrar histórico.</p>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {history.slice(0, 15).map((h) => (
                      <div key={h.id} className="rounded-lg bg-zinc-950 border border-zinc-800/80 px-2 py-1 text-[10px]">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-200 truncate">{h.scriptName}</span>
                          <span className="text-[9px] font-mono text-zinc-500">{h.status}</span>
                        </div>
                        <p className="text-[9px] text-zinc-400 truncate">{h.summary}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {subTab === 'studio' && (
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
            <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-white">Integração Roblox Studio</p>
                  <p className="text-[10px] text-zinc-400">
                    {roblox?.platformSupported
                      ? roblox.studioInstalled
                        ? `Detectado em: ${roblox.studioPath}`
                        : 'Roblox Studio não encontrado neste PC Windows.'
                      : 'Abertura nativa do Studio disponível somente no aplicativo Windows.'}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                    roblox?.studioRunning
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : roblox?.studioInstalled
                        ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                        : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                  }`}
                >
                  {roblox?.studioRunning ? 'ABERTO' : roblox?.studioInstalled ? 'INSTALADO' : 'INDISPONÍVEL'}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={studioPlacePath}
                  onChange={(e) => setStudioPlacePath(e.target.value)}
                  placeholder="Caminho opcional do projeto (.rbxl ou .rbxlx)"
                  className="flex-1 rounded-lg bg-black border border-zinc-800 px-2.5 py-1.5 text-[11px] text-white"
                />
                <button
                  type="button"
                  disabled={studioBusy}
                  onClick={() => void handleOpenStudio(studioPlacePath)}
                  className="px-3 py-1.5 rounded-lg text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  style={{ backgroundColor: accentColor }}
                >
                  {studioBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5" />}
                  Abrir no Studio
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2">
              <p className="text-[11px] font-bold text-white">Preparar script para o Studio</p>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Scripts que usam APIs exclusivas do Roblox (`game`, `workspace`, `Instance`, `Players`, `TweenService`, etc.)
                são validados pelo analisador AST e podem ser salvos/baixados como <span className="font-mono text-zinc-200">.luau</span> para uso
                legítimo dentro do Roblox Studio. O TROPA AI não realiza injeção de código nem altera clientes de jogos de terceiros.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[10px] font-semibold inline-flex items-center gap-1"
                >
                  <Save className="w-3 h-3" /> Salvar .luau local
                </button>
                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[10px] font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3 h-3" /> Exportar arquivo
                </button>
              </div>
            </div>
          </div>
        )}

        {subTab === 'security' && (
          <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2.5 pr-1">
            <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2.5">
              <p className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                Limites do Sandbox Lua 5.3
              </p>
              <label className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Permitir execução em sandbox isolado</span>
                <input
                  type="checkbox"
                  checked={prefs.security.allowSandboxRun}
                  onChange={(e) =>
                    void handleSavePrefs({
                      ...prefs,
                      security: { ...prefs.security, allowSandboxRun: e.target.checked },
                    })
                  }
                />
              </label>
              <label className="block space-y-1 text-[10px] text-zinc-400">
                <span>Tempo máximo (ms): <strong className="text-white">{prefs.security.timeoutMs}</strong></span>
                <input
                  type="range"
                  min={250}
                  max={10000}
                  step={250}
                  value={prefs.security.timeoutMs}
                  onChange={(e) =>
                    setPrefs({ ...prefs, security: { ...prefs.security, timeoutMs: Number(e.target.value) } })
                  }
                  className="w-full"
                />
              </label>
              <label className="block space-y-1 text-[10px] text-zinc-400">
                <span>Limite de instruções VM: <strong className="text-white">{prefs.security.maxInstructions.toLocaleString('pt-BR')}</strong></span>
                <input
                  type="range"
                  min={10000}
                  max={2000000}
                  step={10000}
                  value={prefs.security.maxInstructions}
                  onChange={(e) =>
                    setPrefs({ ...prefs, security: { ...prefs.security, maxInstructions: Number(e.target.value) } })
                  }
                  className="w-full"
                />
              </label>
              <label className="block space-y-1 text-[10px] text-zinc-400">
                <span>Limite de memória Worker (MB): <strong className="text-white">{prefs.security.maxMemoryMb}</strong></span>
                <input
                  type="range"
                  min={32}
                  max={256}
                  step={16}
                  value={prefs.security.maxMemoryMb}
                  onChange={(e) =>
                    setPrefs({ ...prefs, security: { ...prefs.security, maxMemoryMb: Number(e.target.value) } })
                  }
                  className="w-full"
                />
              </label>
              <button
                type="button"
                onClick={() => void handleSavePrefs(prefs)}
                className="px-3 py-1.5 rounded-lg text-white text-[11px] font-semibold"
                style={{ backgroundColor: accentColor }}
              >
                Salvar limites
              </button>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-[#070709] p-3 space-y-2.5">
              <p className="text-[11px] font-bold text-white">Preferências do Editor</p>
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                <label className="space-y-1 text-zinc-400">
                  <span>Tema</span>
                  <select
                    value={prefs.theme}
                    onChange={(e) =>
                      void handleSavePrefs({ ...prefs, theme: e.target.value as ModEditorPrefs['theme'] })
                    }
                    className="w-full rounded-lg bg-black border border-zinc-800 px-2 py-1 text-white"
                  >
                    <option value="obsidian">Obsidian</option>
                    <option value="midnight">Midnight</option>
                    <option value="crimson">Crimson</option>
                  </select>
                </label>
                <label className="space-y-1 text-zinc-400">
                  <span>Fonte (px)</span>
                  <input
                    type="number"
                    min={11}
                    max={22}
                    value={prefs.fontSize}
                    onChange={(e) =>
                      void handleSavePrefs({ ...prefs, fontSize: Number(e.target.value) || 13 })
                    }
                    className="w-full rounded-lg bg-black border border-zinc-800 px-2 py-1 text-white"
                  />
                </label>
              </div>
              <label className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Quebra automática de linha</span>
                <input
                  type="checkbox"
                  checked={prefs.wordWrap}
                  onChange={(e) => void handleSavePrefs({ ...prefs, wordWrap: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Análise AST automática ao digitar</span>
                <input
                  type="checkbox"
                  checked={prefs.autoAnalyze}
                  onChange={(e) => void handleSavePrefs({ ...prefs, autoAnalyze: e.target.checked })}
                />
              </label>
              <p className="text-[10px] text-zinc-500 border-t border-zinc-800 pt-2 leading-snug">
                Aviso honesto: o sandbox bloqueia <span className="font-mono">io</span>, <span className="font-mono">os</span>,{' '}
                <span className="font-mono">package</span>, <span className="font-mono">require</span>, <span className="font-mono">debug</span> e{' '}
                <span className="font-mono">loadstring</span>, e usa hook de instruções + timeout + limite de memória. A análise estática não substitui revisão manual.
              </p>
            </div>
          </div>
        )}

        {subTab === 'ai' && (
          <div className="flex-1 min-h-0 flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5 shrink-0">
              {QUICK_AI_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={aiStreaming}
                  onClick={() => void askModAi(q)}
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[10px] inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-amber-300" />
                  {q}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 rounded-xl border border-zinc-800 bg-[#070709] p-3 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-zinc-200">
              {aiError ? (
                <p className="text-rose-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{aiError}</span>
                </p>
              ) : aiReply ? (
                aiReply
              ) : aiStreaming ? (
                <p className="text-zinc-400 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Consultando TROPA AI com o código do editor...
                </p>
              ) : (
                <p className="text-zinc-500">
                  Escolha um atalho acima ou faça uma pergunta sobre o script <strong className="text-zinc-300">{scriptName}</strong>.
                  A IA nunca modifica arquivos automaticamente sem sua aprovação.
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askModAi(aiPrompt);
                setAiPrompt('');
              }}
              className="flex items-center gap-1.5 shrink-0"
            >
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Pergunte sobre seu script Lua/Luau..."
                className="flex-1 rounded-lg bg-black border border-zinc-800 px-2.5 py-1.5 text-[11px] text-white"
              />
              {aiStreaming ? (
                <button
                  type="button"
                  onClick={() => aiAbortRef.current?.abort()}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-200 text-[11px]"
                >
                  Parar
                </button>
              ) : (
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg text-white text-[11px] inline-flex items-center gap-1"
                  style={{ backgroundColor: accentColor }}
                >
                  <Send className="w-3 h-3" /> Enviar
                </button>
              )}
            </form>
          </div>
        )}
      </div>

      {/* CLOSE ALL Explicit Confirmation Modal */}
      {closeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-700/70 bg-[#0B0B0E] p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Power className="w-4 h-4 text-red-400" />
                Confirmar CLOSE ALL (Roblox)
              </h3>
              <button
                type="button"
                onClick={() => setCloseModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-zinc-300 leading-snug">
              Somente processos oficiais do Roblox listados e marcados abaixo serão encerrados. Outros aplicativos do Windows nunca são afetados.
            </p>
            {!roblox || roblox.processes.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-[11px] text-zinc-400">
                Nenhum processo oficial do Roblox está em execução no momento.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {roblox.processes.map((proc) => {
                  const checked = selectedPids.includes(proc.pid);
                  return (
                    <label
                      key={proc.pid}
                      className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedPids((prev) =>
                            e.target.checked ? [...prev, proc.pid] : prev.filter((p) => p !== proc.pid)
                          );
                        }}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold text-white truncate">
                          {proc.variantLabel} · PID {proc.pid}
                        </p>
                        <p className="text-[9px] text-zinc-500 truncate">
                          {proc.name} · {proc.memoryMb} MB {proc.windowTitle ? `· ${proc.windowTitle}` : ''}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCloseModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={closingPids || selectedPids.length === 0}
                onClick={() => void handleConfirmCloseSelected()}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {closingPids && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Encerrar selecionados
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
