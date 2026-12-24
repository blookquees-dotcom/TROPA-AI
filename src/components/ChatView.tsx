import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  Send,
  Mic,
  MicOff,
  Trash2,
  Settings,
  Paperclip,
  FolderOpen,
  FileArchive,
  FileText,
  Download,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  OctagonX,
  X,
  Play,
  FolderPlus,
  RefreshCw,
  PanelRightOpen,
  Coins,
  Camera,
  Eye,
  Square,
  VolumeX,
  Volume2,
} from 'lucide-react';
import type {
  BackgroundTask,
  GeneratedArtifact,
  LocalModelEntry,
  TaskProgressStep,
  TaskScreenshot,
  TokenUsageBadge,
  TropaPersistentSettings,
  UnifiedExecutionResult,
  WorkspaceFileInfo,
  YouTubeSearchResult,
} from '../types';
import {
  isElectronRuntime,
  isSpeechRecognitionSupported,
  shouldUseRecorderFallback,
  startRecorderDictation,
  startVoiceRecognition,
  type SpeechHandle,
} from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';
import { streamAgentChat } from '../lib/streamingChat';
import { FormattedMessage } from './FormattedMessage';
import { TaskCenterPanel } from './TaskCenterPanel';

const TROPA_ICON = '/src/assets/images/tropa_app_icon_1797724086505.jpg';
const CHAT_STORAGE_KEY = 'tropa_ai_chat_history_v2';

export interface SimpleChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  attachments?: Array<{ name: string; relativePath: string }>;
  steps?: TaskProgressStep[];
  artifacts?: GeneratedArtifact[];
  screenshots?: TaskScreenshot[];
  youtubeResult?: YouTubeSearchResult | null;
  openedUrls?: string[];
  summary?: string;
  usage?: TokenUsageBadge;
  warning?: string;
  streaming?: boolean;
  metrics?: { ttftMs?: number; totalMs?: number; model?: string };
}

function loadMessages(): SimpleChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-60) : [];
  } catch {
    return [];
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.replace(/^data:[^;]+;base64,/, ''));
    };
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`));
    reader.readAsDataURL(file);
  });
}

interface ChatViewProps {
  settings: TropaPersistentSettings;
  activeTaskLabel: string | null;
  activeSteps: TaskProgressStep[];
  isExecutingTask: boolean;
  tasks: BackgroundTask[];
  onStopTask: (taskId: string) => void;
  onStopAllTasks: () => void;
  onStartLiveCall: () => void;
  onOpenSettings?: () => void;
  onStopExecution?: () => void;
  accountId?: string;
  onRunUnifiedRequest: (params: {
    message: string;
    attachedPaths: string[];
    conversationId?: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
    onStepsUpdate: (steps: TaskProgressStep[]) => void;
  }) => Promise<UnifiedExecutionResult>;
}

function needsAgentTools(text: string): boolean {
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /\b(abr[aei]|abrir|fech[ae]|fechar|toc[ae]|toque|coloc[ae]|coloque|youtube|spotify|roblox|notepad|bloco de notas|calculadora|chrome|edge|vscode|vs code|discord|whatsapp|pasta|arquivo|zip|cri[ae]|criar|escrev[ae]|escrever|execut[ae]|executar|rod[ae]|rodar|comand[oa]|terminal|powershell|print|screenshot|captur[ae]|pesquis[ae]|busc[ae]|alarme|despertador|lembrete|volume|paus[ae]|mut[ae]|deslig[ae]|reinici[ae]|e-?mail|gmail|http|www\.|\.pdf|\.docx|\.xlsx|\.csv|\.py|\.ts|\.js)\b/.test(
    norm
  );
}

export function ChatView({
  settings,
  activeTaskLabel,
  activeSteps,
  isExecutingTask,
  tasks,
  onStopTask,
  onStopAllTasks,
  onStartLiveCall,
  onOpenSettings,
  onStopExecution,
  accountId,
  onRunUnifiedRequest,
}: ChatViewProps) {
  const [messages, setMessages] = useState<SimpleChatMessage[]>(loadMessages);
  const [input, setInput] = useState('');
  const [inFlightCount, setInFlightCount] = useState(0);
  const [taskCenterOpen, setTaskCenterOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ name: string; relativePath: string; size: number }>
  >([]);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileInfo[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceStatus, setWorkspaceStatus] = useState<string | null>(null);
  const [friendlyError, setFriendlyError] = useState<{
    message: string;
    needsSettings?: boolean;
  } | null>(null);
  const [localRuntimeStatus, setLocalRuntimeStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [activeLocalMeta, setActiveLocalMeta] = useState<LocalModelEntry | null>(null);
  const [modelCaps, setModelCaps] = useState<{
    supportsVision: boolean;
    visionEvidence: string;
    displayName: string;
    provider: string;
    model: string;
  } | null>(null);
  const [capturingScreen, setCapturingScreen] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const activeVoiceSessionRef = useRef<{ cancel: () => void } | null>(null);

  // Dynamically probe REAL model capabilities whenever provider or model changes (never guess by name!)
  useEffect(() => {
    let cancelled = false;
    setModelCaps(null);
    const provider = settings.selectedAiProvider || 'google';
    const model = settings.selectedAiModel || '';
    const loadCaps = async () => {
      try {
        const res = await fetch(
          `/api/agent/model-capabilities?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data?.ok) {
          setModelCaps({
            supportsVision: Boolean(data.supportsVision),
            visionEvidence: String(data.visionEvidence || ''),
            displayName: String(data.displayName || model),
            provider: String(data.provider || provider),
            model: String(data.model || model),
          });
        }
      } catch {
        if (!cancelled) {
          setModelCaps(null);
        }
      }
    };
    void loadCaps();
    return () => {
      cancelled = true;
    };
  }, [settings.selectedAiProvider, settings.selectedAiModel]);

  useEffect(() => {
    if (settings.selectedAiProvider !== 'local') {
      setActiveLocalMeta(null);
      return;
    }
    let cancelled = false;
    const probe = async () => {
      try {
        const res = await fetch('/api/local-models/overview');
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          const online = Boolean(res.ok && data?.runtime?.ollamaRunning);
          setLocalRuntimeStatus(online ? 'online' : 'offline');
          const lib: LocalModelEntry[] = Array.isArray(data?.library) ? data.library : [];
          const match = lib.find(
            (m) => m.id === settings.selectedAiModel || m.ollamaTag === settings.selectedAiModel
          );
          setActiveLocalMeta(match || null);
        }
      } catch {
        if (!cancelled) {
          setLocalRuntimeStatus('offline');
          setActiveLocalMeta(null);
        }
      }
    };
    setLocalRuntimeStatus('checking');
    void probe();
    const timer = window.setInterval(probe, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings.selectedAiProvider, settings.selectedAiModel]);

  const speechRef = useRef<SpeechHandle | null>(null);
  const inputBaseRef = useRef<string>('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      speechRef.current?.cancel?.();
      speechRef.current = null;
      streamAbortRef.current?.abort();
      activeVoiceSessionRef.current?.cancel();
      universalVoice.stop();
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-60)));
    } catch {
      // Ignore quota errors
    }
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const loadWorkspaceFiles = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const res = await fetch('/api/workspace/files');
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.files)) {
        setWorkspaceFiles(data.files);
      }
    } catch {
      // Ignore
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    if (workspaceOpen) {
      void loadWorkspaceFiles();
    }
  }, [workspaceOpen, loadWorkspaceFiles]);

  const uploadBrowserFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).slice(0, 6);
    if (arr.length === 0) return;
    setUploading(true);
    setFriendlyError(null);
    try {
      for (const file of arr) {
        if (file.size > 15 * 1024 * 1024) {
          setFriendlyError({ message: `"${file.name}" excede o limite de 15 MB.` });
          continue;
        }
        const isImageFile = /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
        if (
          settings.selectedAiProvider === 'local' &&
          isImageFile &&
          activeLocalMeta &&
          !activeLocalMeta.supportsVision
        ) {
          setFriendlyError({
            message: `O modelo local "${activeLocalMeta.ollamaTag || activeLocalMeta.name}" é somente texto/código e não suporta imagens (${file.name}). Ative um modelo com badge VISÃO em Modelos Grátis.`,
            needsSettings: true,
          });
          continue;
        }
        const dataBase64 = await fileToBase64(file);
        const res = await fetch('/api/workspace/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, dataBase64 }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFriendlyError({ message: data?.error || `Falha ao enviar "${file.name}".` });
          continue;
        }
        if (data.info?.relativePath) {
          setPendingAttachments((prev) => [
            ...prev,
            {
              name: data.info.name,
              relativePath: data.info.relativePath,
              size: data.info.size,
            },
          ]);
        }
      }
      if (workspaceOpen) void loadWorkspaceFiles();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAttachClick = async () => {
    const desktop = (window as any).tropaDesktop;
    if (desktop?.isDesktopApp && typeof desktop.pickFiles === 'function') {
      const picked = await desktop.pickFiles();
      if (picked?.canceled || !Array.isArray(picked?.files) || picked.files.length === 0) return;
      setUploading(true);
      try {
        for (const f of picked.files) {
          const isImageFile = /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(f.name || ''));
          if (
            settings.selectedAiProvider === 'local' &&
            isImageFile &&
            activeLocalMeta &&
            !activeLocalMeta.supportsVision
          ) {
            setFriendlyError({
              message: `O modelo local "${activeLocalMeta.ollamaTag || activeLocalMeta.name}" é somente texto/código e não suporta imagens (${f.name}). Ative um modelo com badge VISÃO em Modelos Grátis.`,
              needsSettings: true,
            });
            continue;
          }
          const res = await fetch('/api/workspace/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: f.name, dataBase64: f.dataBase64 }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.info?.relativePath) {
            setPendingAttachments((prev) => [
              ...prev,
              {
                name: data.info.name,
                relativePath: data.info.relativePath,
                size: data.info.size,
              },
            ]);
          }
        }
        if (workspaceOpen) void loadWorkspaceFiles();
      } finally {
        setUploading(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) {
      void uploadBrowserFiles(e.target.files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      void uploadBrowserFiles(e.dataTransfer.files);
    }
  };

  const handleOpenExternal = async (url: string, options?: { newTab?: boolean; tabKey?: string }) => {
    const isYouTube = /youtube\.com|youtu\.be/i.test(url);
    const tabKey = options?.tabKey || (isYouTube ? 'youtube' : undefined);
    const desktop = (window as any).tropaDesktop;
    if (desktop?.openExternalUrl) {
      await desktop.openExternalUrl(url, { newTab: options?.newTab ?? false, tabKey });
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.target = options?.newTab ? '_blank' : isYouTube ? 'tropa_youtube' : 'tropa_web';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  const handleSaveArtifactToFolder = async (artifact: GeneratedArtifact) => {
    const desktop = (window as any).tropaDesktop;
    if (desktop?.saveWorkspaceFile) {
      const res = await desktop.saveWorkspaceFile({
        relativePath: artifact.relativePath,
        filename: artifact.name,
      });
      if (res?.ok) {
        setWorkspaceStatus(`Salvo em: ${res.savedPath}`);
      } else if (!res?.canceled && res?.error) {
        setFriendlyError({ message: res.error });
      }
      return;
    }
    const a = document.createElement('a');
    a.href = artifact.downloadUrl;
    a.download = artifact.name;
    a.click();
  };

  const handleZipWorkspaceItem = async (relPath: string) => {
    setWorkspaceStatus(null);
    const res = await fetch('/api/workspace/zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourcePaths: [relPath] }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.artifact) {
      setWorkspaceStatus(`ZIP criado: ${data.artifact.name}`);
      void loadWorkspaceFiles();
    } else {
      setFriendlyError({ message: data?.error || 'Erro ao compactar item.' });
    }
  };

  const handleDeleteWorkspaceItem = async (relPath: string) => {
    setWorkspaceStatus(null);
    const res = await fetch('/api/workspace/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, permanent: false }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setWorkspaceStatus(`Movido para a lixeira recuperável: ${relPath}`);
      void loadWorkspaceFiles();
    } else {
      setFriendlyError({ message: data?.error || 'Erro ao mover item para a lixeira.' });
    }
  };

  const handleCreateQuickFolder = async () => {
    const folderName = `nova-pasta-${Date.now().toString().slice(-4)}`;
    const res = await fetch('/api/workspace/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folderName }),
    });
    if (res.ok) {
      setWorkspaceStatus(`Pasta criada: ${folderName}`);
      void loadWorkspaceFiles();
    }
  };

  const handleStopSpeaking = () => {
    activeVoiceSessionRef.current?.cancel();
    activeVoiceSessionRef.current = null;
    universalVoice.stop();
    setIsSpeaking(false);
  };

  const handleCancelStreaming = () => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    handleStopSpeaking();
    if (streamingMsgId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamingMsgId
            ? { ...m, streaming: false, text: m.text || 'Geração cancelada.' }
            : m
        )
      );
      setStreamingMsgId(null);
    }
  };

  const handleCaptureScreenWithEye = async () => {
    if (!modelCaps?.supportsVision) {
      setFriendlyError({
        message: 'O modelo selecionado não possui capacidade de visão confirmada. Troque para um modelo com suporte a visão.',
      });
      return;
    }
    if (capturingScreen) return;
    setFriendlyError(null);
    setCapturingScreen(true);
    try {
      let dataBase64 = '';
      const fileName = `tela-${Date.now()}.png`;

      if (window.tropaDesktop?.isDesktopApp && window.tropaDesktop?.captureScreenshot) {
        const cap = await window.tropaDesktop.captureScreenshot({
          target: 'screen',
          label: 'visao-olho',
        });
        if (!cap?.ok || !cap?.dataUrl) {
          throw new Error(cap?.error || 'Não foi possível capturar a tela no Windows.');
        }
        const match = cap.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
        dataBase64 = match?.[2] || cap.dataUrl;
      } else if (navigator.mediaDevices?.getDisplayMedia) {
        // Explicit browser permission dialog — never captures silently
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: 'always' } as MediaTrackConstraints,
          audio: false,
        });
        try {
          const video = document.createElement('video');
          video.srcObject = stream;
          video.muted = true;
          await video.play();
          await new Promise((r) => window.setTimeout(r, 120));
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 1280 / (video.videoWidth || 1280));
          canvas.width = Math.max(1, Math.round((video.videoWidth || 1280) * scale));
          canvas.height = Math.max(1, Math.round((video.videoHeight || 720) * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Falha ao processar o quadro da tela.');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/png');
          dataBase64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        } finally {
          stream.getTracks().forEach((t) => t.stop());
        }
      } else {
        throw new Error('Captura de tela não suportada neste navegador.');
      }

      const upRes = await fetch('/api/workspace/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: fileName,
          dataBase64,
        }),
      });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upData?.info?.relativePath) {
        throw new Error(upData?.error || 'Falha ao enviar captura para análise.');
      }
      const att = {
        name: String(upData.info.name || fileName),
        relativePath: String(upData.info.relativePath),
        size: Number(upData.info.size || Math.round((dataBase64.length * 3) / 4)),
      };
      sendMessage(
        input.trim() || 'O que está aparecendo na minha tela agora? Explique de forma direta.',
        [att]
      );
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Permissão de captura de tela cancelada pelo usuário.'
          : err?.message || 'Erro ao capturar tela.';
      setFriendlyError({ message: msg });
    } finally {
      setCapturingScreen(false);
    }
  };

  const sendMessage = (
    text: string,
    extraAttachments?: Array<{ name: string; relativePath: string; size: number }>
  ) => {
    const clean = text.trim();
    const combinedAttachments = extraAttachments
      ? [...pendingAttachments, ...extraAttachments]
      : [...pendingAttachments];
    if (!clean && combinedAttachments.length === 0) return;

    const currentAttachments = combinedAttachments;
    setFriendlyError(null);
    setInput('');
    setPendingAttachments([]);

    const userMsg: SimpleChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      text: clean || `Analise o(s) arquivo(s): ${currentAttachments.map((a) => a.name).join(', ')}`,
      createdAt: new Date().toISOString(),
      attachments: currentAttachments.map((a) => ({ name: a.name, relativePath: a.relativePath })),
    };

    const nextHistory = [...messages.slice(-10), userMsg];
    setMessages((prev) => [...prev, userMsg]);
    setInFlightCount((c) => c + 1);

    const hasImageAttachment = currentAttachments.some((a) =>
      /\.(png|jpe?g|webp|gif)$/i.test(a.name)
    );
    const hasNonImageAttachment = currentAttachments.some(
      (a) => !/\.(png|jpe?g|webp|gif)$/i.test(a.name)
    );
    const canFastStream =
      !hasNonImageAttachment &&
      !needsAgentTools(clean) &&
      (settings.selectedAiProvider === 'local' || !hasImageAttachment);

    if (canFastStream) {
      // Low-latency SSE streaming + simultaneous sentence-by-sentence TTS
      const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const controller = new AbortController();
      streamAbortRef.current?.abort();
      streamAbortRef.current = controller;
      setStreamingMsgId(assistantId);

      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          createdAt: new Date().toISOString(),
          streaming: true,
        },
      ]);

      const voiceSession = settings.autoSpeakResponses
        ? universalVoice.createStreamingSession(
            {
              provider: settings.selectedVoiceProvider,
              voiceId: settings.selectedVoiceId,
              language: settings.language,
            },
            {
              onStart: () => setIsSpeaking(true),
              onEnd: () => {
                setIsSpeaking(false);
                if (activeVoiceSessionRef.current === voiceSession) {
                  activeVoiceSessionRef.current = null;
                }
              },
              onError: (msg) => {
                setIsSpeaking(false);
                setFriendlyError({
                  message: `Resposta exibida, mas não foi possível reproduzir em voz: ${msg}`,
                  needsSettings: true,
                });
              },
            }
          )
        : null;
      if (voiceSession) {
        activeVoiceSessionRef.current = voiceSession;
      }

      void (async () => {
        let accText = '';
        let ttftMs: number | undefined;
        let warningMsg: string | undefined;
        try {
          const finalReply = await streamAgentChat(
            {
              message: clean || 'Descreva a imagem anexada.',
              aiProvider: settings.selectedAiProvider,
              aiModel: settings.selectedAiModel,
              history: nextHistory.slice(0, -1).map((m) => ({ role: m.role, text: m.text })),
              language: settings.language || 'pt-BR',
              attachedPaths: currentAttachments.map((a) => a.relativePath),
              signal: controller.signal,
            },
            {
              onFirstToken: (ms) => {
                ttftMs = ms;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? { ...m, metrics: { ...(m.metrics || {}), ttftMs: ms } }
                      : m
                  )
                );
              },
              onDelta: (delta) => {
                accText += delta;
                const snapshot = accText;
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantId ? { ...m, text: snapshot } : m))
                );
              },
              onSentence: (sentence) => {
                voiceSession?.enqueue(sentence);
              },
              onMeta: (meta) => {
                if (meta.warning) warningMsg = meta.warning;
              },
              onDone: (full, meta) => {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          text: full,
                          streaming: false,
                          warning: meta?.warning || warningMsg,
                          metrics: {
                            ttftMs: meta?.ttftMs ?? ttftMs,
                            totalMs: meta?.totalMs,
                            model: meta?.model || settings.selectedAiModel,
                          },
                        }
                      : m
                  )
                );
              },
            }
          );
          if (finalReply && voiceSession) {
            void voiceSession.finish();
          }
        } catch (err: any) {
          voiceSession?.cancel();
          if (err?.name === 'AbortError') return;
          setMessages((prev) => prev.filter((m) => m.id !== assistantId || m.text.length > 0));
          setFriendlyError({
            message: err?.message || 'Não foi possível receber resposta em streaming.',
            needsSettings: settings.selectedAiProvider !== 'local',
          });
        } finally {
          if (streamAbortRef.current === controller) {
            streamAbortRef.current = null;
          }
          setStreamingMsgId((cur) => (cur === assistantId ? null : cur));
          setInFlightCount((c) => Math.max(0, c - 1));
        }
      })();
      return;
    }

    // Non-blocking background execution for tools/actions: composer remains free for new chat messages
    void (async () => {
      try {
        const result = await onRunUnifiedRequest({
          message: clean || 'Analise e resuma os arquivos anexados.',
          attachedPaths: currentAttachments.map((a) => a.relativePath),
          conversationId: 'main-chat',
          history: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          onStepsUpdate: () => {
            // Live steps tracked in background TaskCenterPanel + compact strip
          },
        });

        const assistantMsg: SimpleChatMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          role: 'assistant',
          text: result.assistantMessage || 'Concluído.',
          createdAt: new Date().toISOString(),
          steps: result.steps.length > 0 ? result.steps : undefined,
          artifacts: result.artifacts.length > 0 ? result.artifacts : undefined,
          screenshots: result.screenshots.length > 0 ? result.screenshots : undefined,
          youtubeResult: result.youtubeResult,
          openedUrls: result.openedUrls.length > 0 ? result.openedUrls : undefined,
          summary: result.summary || undefined,
          usage: result.usage,
          warning: result.warning,
        };
        setMessages((prev) => [...prev, assistantMsg]);

        if (result.artifacts.length > 0 && workspaceOpen) {
          void loadWorkspaceFiles();
        }

        if (settings.autoSpeakResponses && result.spokenSummary) {
          void universalVoice.speakWithProvider(
            {
              provider: settings.selectedVoiceProvider,
              voiceId: settings.selectedVoiceId,
              text: result.spokenSummary,
              language: settings.language,
            },
            {
              onStart: () => setIsSpeaking(true),
              onEnd: () => setIsSpeaking(false),
              onError: (msg) => {
                setIsSpeaking(false);
                setFriendlyError({
                  message: `Resposta exibida, mas não foi possível reproduzir em voz: ${msg}`,
                  needsSettings: true,
                });
              },
            }
          );
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        const code = String(err?.code || '');
        const status = Number(err?.status || 0);
        const needsSettings =
          code === 'API_KEY_MISSING' ||
          code === 'API_KEY_INVALID' ||
          code === 'MODEL_INVALID' ||
          code === 'PAID_NOT_AUTHORIZED' ||
          code === 'DAILY_BUDGET_LIMIT' ||
          code === 'MONTHLY_BUDGET_LIMIT' ||
          code === 'BUDGET_LIMIT_REACHED' ||
          status === 401 ||
          status === 403;
        setFriendlyError({
          message: err?.message || 'Não foi possível enviar sua mensagem.',
          needsSettings,
        });
      } finally {
        setInFlightCount((c) => Math.max(0, c - 1));
      }
    })();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const mergeTranscript = (base: string, spoken: string) => {
    const cleanBase = base.trim();
    const cleanSpoken = spoken.trim();
    if (!cleanSpoken) return cleanBase;
    return cleanBase ? `${cleanBase} ${cleanSpoken}` : cleanSpoken;
  };

  const startFallbackRecorder = async () => {
    const handle = await startRecorderDictation({
      deviceId: settings.selectedMicDeviceId || undefined,
      language: settings.language || 'pt-BR',
      onStart: () => {
        setFriendlyError(null);
        setTranscribing(false);
        setListening(true);
      },
      onTranscribing: () => {
        setListening(false);
        setTranscribing(true);
      },
      onTranscript: (text) => {
        setInput(mergeTranscript(inputBaseRef.current, text));
        textareaRef.current?.focus();
      },
      onEnd: () => {
        setListening(false);
        setTranscribing(false);
        speechRef.current = null;
      },
      onError: (msg, opts) => {
        setFriendlyError({ message: msg, needsSettings: opts?.needsSettings });
        setListening(false);
        setTranscribing(false);
        speechRef.current = null;
      },
    });
    if (handle) {
      speechRef.current = handle;
    }
  };

  const handleToggleMic = () => {
    if (transcribing) return;
    if (listening) {
      speechRef.current?.stop();
      return;
    }

    setFriendlyError(null);
    inputBaseRef.current = input;

    // Electron lacks Google's proprietary Web Speech API endpoint, so go straight to MediaRecorder -> /api/voice/transcribe.
    if (isElectronRuntime() || !isSpeechRecognitionSupported()) {
      void startFallbackRecorder();
      return;
    }

    const handle = startVoiceRecognition({
      language: settings.language || 'pt-BR',
      onTranscript: (text) => {
        setInput(mergeTranscript(inputBaseRef.current, text));
      },
      onEnd: () => {
        setListening(false);
        speechRef.current = null;
        textareaRef.current?.focus();
      },
      onError: (msg, code) => {
        speechRef.current = null;
        if (shouldUseRecorderFallback(code)) {
          void startFallbackRecorder();
          return;
        }
        setFriendlyError({ message: msg });
        setListening(false);
      },
    });
    if (handle) {
      speechRef.current = handle;
      setListening(true);
    }
  };

  const handleClear = () => {
    handleCancelStreaming();
    setMessages([]);
    setFriendlyError(null);
    setPendingAttachments([]);
    try {
      window.localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Ignore
    }
    if (accountId) {
      void fetch(`/api/devices/messages?accountId=${encodeURIComponent(accountId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const renderStepIcon = (status: TaskProgressStep['status']) => {
    switch (status) {
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case 'running':
        return <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin shrink-0" />;
      case 'failed':
      case 'aborted':
        return <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
      default:
        return <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />;
    }
  };

  return (
    <div
      className={`h-full flex flex-col max-w-4xl mx-auto px-4 sm:px-6 relative ${
        isDragging ? 'ring-2 ring-red-600/80 ring-inset rounded-2xl' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Top compact toolbar: Workspace drawer, Task Center toggle & Clear */}
      <div className="pt-3 pb-1 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWorkspaceOpen((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              workspaceOpen
                ? 'border-red-600/80 bg-red-950/30 text-red-200'
                : 'border-zinc-800 bg-[#0D0D0F] text-zinc-300 hover:text-white hover:border-zinc-700'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Workspace</span>
          </button>

          <button
            type="button"
            onClick={() => setTaskCenterOpen(true)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              tasks.some((t) => t.status === 'running')
                ? 'border-red-600 bg-red-950/40 text-red-100'
                : 'border-zinc-800 bg-[#0D0D0F] text-zinc-300 hover:text-white hover:border-zinc-700'
            }`}
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>Central de Trabalho</span>
            {tasks.filter((t) => t.status === 'running').length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-bold">
                {tasks.filter((t) => t.status === 'running').length}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {capturingScreen && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1.5 animate-pulse">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Capturando tela
            </span>
          )}
          {isSpeaking && (
            <button
              type="button"
              onClick={handleStopSpeaking}
              className="px-2.5 py-1 rounded-lg border border-red-700/70 bg-red-950/50 hover:bg-red-900/60 text-red-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Parar voz</span>
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="text-xs text-zinc-500 hover:text-red-400 inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar conversa</span>
            </button>
          )}
        </div>
      </div>

      {settings.selectedAiProvider === 'local' ? (
        <div
          className={`mt-1.5 rounded-xl border px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
            localRuntimeStatus === 'offline'
              ? 'border-amber-700/70 bg-amber-950/30 text-amber-100'
              : 'border-emerald-800/70 bg-emerald-950/25 text-emerald-100'
          }`}
        >
          <span className="inline-flex flex-wrap items-center gap-2 font-semibold">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                localRuntimeStatus === 'online'
                  ? 'bg-emerald-400'
                  : localRuntimeStatus === 'offline'
                    ? 'bg-amber-400'
                    : 'bg-zinc-400 animate-pulse'
              }`}
            />
            <span>MODELO LOCAL ATIVO</span>
            <span className="font-normal text-[11px] opacity-85">
              · {localRuntimeStatus === 'online'
                ? 'Ollama conectado · processamento local'
                : localRuntimeStatus === 'offline'
                  ? 'Ollama desconectado (inicie o runtime local)'
                  : 'Verificando conexão local...'}
            </span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-black/30 border border-emerald-700/40">
              Texto · Docs
              {activeLocalMeta?.supportsVision ? ' · VISÃO' : ' · Sem visão'}
              {activeLocalMeta?.capabilities?.includes('tools') ? ' · Ferramentas' : ''}
            </span>
          </span>
          <span className="text-[10px] font-mono opacity-90 truncate max-w-[240px]">
            {activeLocalMeta?.ollamaTag || activeLocalMeta?.name || settings.selectedAiModel || 'Sem modelo selecionado'}
          </span>
        </div>
      ) : (
        <div className="mt-1.5 rounded-xl border border-sky-900/60 bg-sky-950/20 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100 shrink-0">
          <span className="inline-flex items-center gap-2 font-semibold">
            <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
            <span>MODELO ONLINE ATIVO</span>
            <span className="font-normal text-[11px] text-sky-200/80">
              · {String(settings.selectedAiProvider || 'cloud').toUpperCase()} · processamento em nuvem
            </span>
          </span>
          <span className="text-[10px] text-sky-300/90 font-mono truncate max-w-[200px]">
            {settings.selectedAiModel || 'Padrão'}
          </span>
        </div>
      )}

      {/* Compact Running Background Tasks Strip */}
      {tasks.some((t) => t.status === 'running') && (
        <div className="mt-1.5 rounded-xl border border-red-900/70 bg-red-950/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-red-100 min-w-0">
            <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin shrink-0" />
            <span className="truncate font-medium">
              {tasks.find((t) => t.status === 'running')?.title || 'Tarefa em segundo plano...'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const running = tasks.find((t) => t.status === 'running');
                if (running) setSelectedTaskId(running.id);
                setTaskCenterOpen(true);
              }}
              className="px-2.5 py-1 rounded-lg border border-red-700/70 bg-black/50 hover:bg-zinc-900 text-[11px] text-white"
            >
              Ver painel
            </button>
            <button
              type="button"
              onClick={() => {
                const running = tasks.find((t) => t.status === 'running');
                if (running) onStopTask(running.id);
              }}
              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <OctagonX className="w-3 h-3" /> STOP
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Isolated Workspace Drawer */}
      {workspaceOpen && (
        <div className="my-2 rounded-2xl border border-zinc-800/90 bg-[#0B0B0D] p-4 space-y-3 shrink-0 max-h-64 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-white">Arquivos no Workspace Isolado</h2>
              <p className="text-[11px] text-zinc-500">
                Arquivos enviados nunca são executados automaticamente. Exclusões vão para a lixeira recuperável.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCreateQuickFolder()}
                className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 inline-flex items-center gap-1"
              >
                <FolderPlus className="w-3 h-3" />
                <span>Nova pasta</span>
              </button>
              <button
                type="button"
                onClick={() => void loadWorkspaceFiles()}
                className="p-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-300"
                title="Atualizar lista"
              >
                <RefreshCw className={`w-3 h-3 ${loadingWorkspace ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {workspaceStatus && (
            <p className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-900/50 rounded-lg px-2.5 py-1.5">
              {workspaceStatus}
            </p>
          )}

          {workspaceFiles.length === 0 ? (
            <p className="text-xs text-zinc-500 py-2">Nenhum arquivo criado ou enviado ainda.</p>
          ) : (
            <div className="divide-y divide-zinc-800/70">
              {workspaceFiles.map((f) => (
                <div
                  key={f.relativePath}
                  className="py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    {f.isDirectory ? (
                      <FolderOpen className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    ) : f.kind === 'zip' ? (
                      <FileArchive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    )}
                    <span className="truncate text-zinc-200 font-mono text-[11px]">
                      {f.relativePath}
                    </span>
                    {!f.isDirectory && (
                      <span className="text-[10px] text-zinc-500 shrink-0">
                        {formatBytes(f.size)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!f.isDirectory && f.downloadUrl && (
                      <a
                        href={f.downloadUrl}
                        download={f.name}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white"
                        title="Baixar"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {f.kind !== 'zip' && (
                      <button
                        type="button"
                        onClick={() => void handleZipWorkspaceItem(f.relativePath)}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-amber-300"
                        title="Gerar ZIP"
                      >
                        <FileArchive className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteWorkspaceItem(f.relativePath)}
                      className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-red-400"
                      title="Mover para lixeira"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Message area */}
      <div className="flex-1 overflow-y-auto py-4 space-y-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-5 py-10">
            <div className="w-20 h-20 rounded-2xl overflow-hidden border border-red-900/60 bg-black shadow-[0_0_40px_rgba(220,38,38,0.22)]">
              <img
                src={TROPA_ICON}
                alt="TROPA AI"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Senhor, o que posso fazer por você?
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Converse, envie arquivos, crie projetos com ZIP, pesquise e abra vídeos no YouTube ou controle aplicativos — por texto aqui ou por voz no Live Call.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartLiveCall}
              className="px-6 py-2.5 rounded-full bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors"
            >
              Iniciar Live Call
            </button>
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`rounded-2xl px-4 py-3 text-sm leading-relaxed break-words space-y-3 ${
                    msg.role === 'user'
                      ? 'max-w-[82%] bg-red-700 text-white whitespace-pre-wrap'
                      : 'w-full max-w-[94%] bg-[#111113] border border-zinc-800/90 text-zinc-100'
                  }`}
                >
                  {msg.role === 'assistant' ? (
                    <>
                      {msg.streaming && !msg.text ? (
                        <div className="inline-flex items-center gap-2 text-xs text-zinc-400 py-0.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                          <span>Pensando...</span>
                        </div>
                      ) : (
                        <FormattedMessage text={msg.text} />
                      )}

                      {/* Execution Steps Summary */}
                      {msg.steps && msg.steps.length > 0 && (
                        <div className="rounded-xl border border-zinc-800 bg-[#08080A] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                            <span>Etapas executadas</span>
                            {msg.summary && <span className="text-zinc-300 normal-case font-normal">{msg.summary}</span>}
                          </div>
                          <ul className="space-y-1.5">
                            {msg.steps.map((step) => (
                              <li key={step.id} className="flex items-start gap-2 text-xs">
                                {renderStepIcon(step.status)}
                                <div className="min-w-0">
                                  <span className="text-zinc-200 font-medium">{step.title}</span>
                                  {step.detail && (
                                    <p className="text-[11px] text-zinc-400 break-words">{step.detail}</p>
                                  )}
                                  {step.error && (
                                    <p className="text-[11px] text-red-300 break-words">{step.error}</p>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* YouTube Match Card */}
                      {msg.youtubeResult && (
                        <div className="rounded-xl border border-red-900/60 bg-[#120809] p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-red-400">
                              YouTube · {msg.youtubeResult.query}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleOpenExternal(msg.youtubeResult!.searchUrl)}
                              className="text-[11px] text-zinc-300 hover:text-white inline-flex items-center gap-1"
                            >
                              <span>Abrir busca</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>

                          {msg.youtubeResult.bestMatch ? (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-[#09090B] border border-zinc-800/80 p-2.5">
                              <div className="flex items-center gap-3 min-w-0">
                                {msg.youtubeResult.bestMatch.thumbnailUrl && (
                                  <img
                                    src={msg.youtubeResult.bestMatch.thumbnailUrl}
                                    alt={msg.youtubeResult.bestMatch.title}
                                    referrerPolicy="no-referrer"
                                    className="w-16 h-10 object-cover rounded shrink-0 bg-zinc-900"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white truncate">
                                    {msg.youtubeResult.bestMatch.title}
                                  </p>
                                  <p className="text-[11px] text-zinc-400 truncate">
                                    {msg.youtubeResult.bestMatch.channel} · {msg.youtubeResult.bestMatch.duration} · {msg.youtubeResult.bestMatch.matchScore}% compatibilidade
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleOpenExternal(msg.youtubeResult!.bestMatch!.url)}
                                className="shrink-0 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-center"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                                <span>Reproduzir</span>
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-zinc-300">
                              {msg.youtubeResult.note || 'Clique em "Abrir busca" acima para ver os resultados no YouTube.'}
                            </p>
                          )}

                          {msg.youtubeResult.candidates.length > 1 && (
                            <details className="text-[11px]">
                              <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200 select-none">
                                Ver outras {msg.youtubeResult.candidates.length - 1} opções encontradas
                              </summary>
                              <div className="pt-2 space-y-1">
                                {msg.youtubeResult.candidates.slice(1).map((c) => (
                                  <div
                                    key={c.videoId}
                                    className="flex items-center justify-between gap-2 py-1 border-b border-zinc-800/50 last:border-0"
                                  >
                                    <span className="truncate text-zinc-300">
                                      {c.title} ({c.channel}) · {c.duration}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleOpenExternal(c.url)}
                                      className="text-red-400 hover:text-red-300 shrink-0"
                                    >
                                      Abrir
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>
                      )}

                      {/* Generated File & ZIP Download Cards */}
                      {msg.artifacts && msg.artifacts.length > 0 && (
                        <div className="space-y-2">
                          {msg.artifacts.map((art) => (
                            <div
                              key={art.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-700/80 bg-[#09090B] px-3.5 py-2.5"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {art.kind === 'zip' ? (
                                  <FileArchive className="w-5 h-5 text-amber-400 shrink-0" />
                                ) : (
                                  <FileText className="w-5 h-5 text-red-400 shrink-0" />
                                )}
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white truncate">{art.name}</p>
                                  <p className="text-[11px] text-zinc-400">{formatBytes(art.size)}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <a
                                  href={art.downloadUrl}
                                  download={art.name}
                                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>{art.kind === 'zip' ? 'Baixar ZIP' : 'Baixar'}</span>
                                </a>
                                {(window as any).tropaDesktop?.saveWorkspaceFile && (
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveArtifactToFolder(art)}
                                    className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs inline-flex items-center gap-1"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                    <span>Salvar em pasta...</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Screenshots attached to final delivery */}
                      {msg.screenshots && msg.screenshots.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {msg.screenshots.map((shot) => {
                            const src = shot.url || shot.dataUrl || '';
                            if (!src) return null;
                            return (
                              <button
                                key={shot.id}
                                type="button"
                                onClick={() => setTaskCenterOpen(true)}
                                className="rounded-lg overflow-hidden border border-zinc-800 hover:border-red-600 bg-black w-40 text-left"
                              >
                                <img src={src} alt={shot.label} className="w-full h-24 object-cover" />
                                <p className="px-2 py-1 text-[10px] text-zinc-300 truncate inline-flex items-center gap-1">
                                  <Camera className="w-3 h-3 text-red-400 shrink-0" />
                                  <span className="truncate">{shot.label}</span>
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Direct URL links */}
                      {msg.openedUrls && msg.openedUrls.length > 0 && !msg.youtubeResult && (
                        <div className="flex flex-wrap gap-2">
                          {msg.openedUrls.map((url) => (
                            <button
                              key={url}
                              type="button"
                              onClick={() => void handleOpenExternal(url)}
                              className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:border-red-600/80 text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                            >
                              <ExternalLink className="w-3 h-3 text-red-400" />
                              <span className="max-w-[260px] truncate">{url}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Cost / Token / TTFT latency badge + listen/stop voice control */}
                      {(msg.usage || msg.metrics || msg.warning || (!msg.streaming && msg.text)) && (
                        <div className="pt-1 border-t border-zinc-800/70 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-500">
                          <div className="flex flex-wrap items-center gap-2">
                            {msg.usage && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Coins className="w-3 h-3 text-amber-400/80" />
                                {msg.usage.modelUsed} · {msg.usage.totalTokens.toLocaleString('pt-BR')} tok ·{' '}
                                ${msg.usage.estimatedCostUsd < 0.001 ? msg.usage.estimatedCostUsd.toFixed(5) : msg.usage.estimatedCostUsd.toFixed(4)}
                                {msg.usage.fallbackFrom ? ` (fallback de ${msg.usage.fallbackFrom})` : ''}
                              </span>
                            )}
                            {msg.metrics && (
                              <span className="inline-flex items-center gap-1 font-mono text-zinc-400">
                                {msg.metrics.model ? `${msg.metrics.model} · ` : ''}
                                {typeof msg.metrics.ttftMs === 'number' ? `1º token: ${msg.metrics.ttftMs} ms` : ''}
                                {typeof msg.metrics.totalMs === 'number' ? ` · total: ${msg.metrics.totalMs} ms` : ''}
                              </span>
                            )}
                            {msg.warning && (
                              <span className="text-amber-300">{msg.warning}</span>
                            )}
                          </div>
                          {!msg.streaming && msg.text && (
                            <button
                              type="button"
                              onClick={() => {
                                if (isSpeaking) {
                                  handleStopSpeaking();
                                  return;
                                }
                                void universalVoice.speakWithProvider(
                                  {
                                    provider: settings.selectedVoiceProvider,
                                    voiceId: settings.selectedVoiceId,
                                    text: msg.text.replace(/```[\s\S]*?```/g, ' ').slice(0, 900),
                                    language: settings.language,
                                  },
                                  {
                                    onStart: () => setIsSpeaking(true),
                                    onEnd: () => setIsSpeaking(false),
                                    onError: () => setIsSpeaking(false),
                                  }
                                );
                              }}
                              className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                              title={isSpeaking ? 'Parar leitura em voz' : 'Ouvir resposta'}
                            >
                              {isSpeaking ? <VolumeX className="w-3 h-3 text-red-400" /> : <Volume2 className="w-3 h-3" />}
                              <span>{isSpeaking ? 'Parar' : 'Ouvir'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-1.5">
                      <div>{msg.text}</div>
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {msg.attachments.map((att) => (
                            <span
                              key={att.relativePath}
                              className="text-[11px] bg-black/25 rounded-md px-2 py-0.5 inline-flex items-center gap-1"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span>{att.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {/* Live Task Progress Card (non-blocking) */}
            {(inFlightCount > 0 || isExecutingTask) && (
              <div className="flex justify-start">
                <div className="w-full max-w-[94%] rounded-2xl px-4 py-3 bg-[#111113] border border-red-900/60 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-zinc-200 min-w-0">
                      <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin shrink-0" />
                      <span className="truncate">
                        {activeTaskLabel || 'Processando em segundo plano (você pode continuar conversando)...'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTaskCenterOpen(true)}
                        className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-[11px]"
                      >
                        Painel
                      </button>
                      {onStopExecution && (
                        <button
                          type="button"
                          onClick={onStopExecution}
                          className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <OctagonX className="w-3 h-3" />
                          <span>STOP</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {activeSteps.length > 0 && (
                    <ul className="space-y-1 border-t border-zinc-800/80 pt-2">
                      {activeSteps.map((st) => (
                        <li key={st.id} className="flex items-center gap-2 text-xs text-zinc-300">
                          {renderStepIcon(st.status)}
                          <span className="truncate">{st.title}</span>
                          <span className="text-[10px] text-zinc-500 ml-auto shrink-0">{st.toolLabel}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>

      {friendlyError && (
        <div
          role="alert"
          className="mb-3 text-xs text-red-200 bg-red-950/40 border border-red-900/70 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <span>{friendlyError.message}</span>
          {friendlyError.needsSettings && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-red-600/30 hover:bg-red-600/50 border border-red-700/70 text-red-100 font-medium inline-flex items-center gap-1.5 self-start sm:self-center transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Abrir Configurações</span>
            </button>
          )}
        </div>
      )}

      {/* Pending attachment chips */}
      {pendingAttachments.length > 0 && (
        <div className="pb-2 flex flex-wrap gap-2">
          {pendingAttachments.map((att) => (
            <span
              key={att.relativePath}
              className="inline-flex items-center gap-1.5 text-xs bg-[#17171A] border border-zinc-700 text-zinc-200 rounded-lg px-2.5 py-1"
            >
              <Paperclip className="w-3 h-3 text-red-400" />
              <span className="max-w-[180px] truncate">{att.name}</span>
              <span className="text-[10px] text-zinc-500">{formatBytes(att.size)}</span>
              <button
                type="button"
                onClick={() =>
                  setPendingAttachments((prev) =>
                    prev.filter((item) => item.relativePath !== att.relativePath)
                  )
                }
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.js,.ts,.tsx,.py,.html,.css,.ps1,.zip,.docx,.xlsx"
      />

      {/* Composer */}
      <form onSubmit={handleSubmit} className="pb-5 pt-1">
        <div className="flex items-end gap-1.5 bg-[#0E0E10] border border-zinc-800 focus-within:border-red-600/80 rounded-2xl p-2.5 transition-colors">
          <button
            type="button"
            disabled={uploading}
            onClick={() => void handleAttachClick()}
            className="p-2.5 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800/80 disabled:opacity-50 transition-colors shrink-0"
            aria-label="Anexar arquivo"
            title={
              settings.selectedAiProvider === 'local'
                ? activeLocalMeta?.supportsVision
                  ? 'Anexar imagem, documento de texto ou código (modelo local com VISÃO)'
                  : 'Anexar documento de texto ou código (modelo local atual não suporta imagens)'
                : 'Anexar arquivo (PDF, imagem, código, doc, ZIP)'
            }
          >
            {uploading ? (
              <Loader2 className="w-5 h-5 animate-spin text-red-400" />
            ) : (
              <Paperclip className="w-5 h-5" />
            )}
          </button>

          {/* Conditional Vision Eye button: ONLY rendered when real model metadata confirms vision support */}
          {modelCaps?.supportsVision && (
            <button
              type="button"
              disabled={capturingScreen}
              onClick={() => void handleCaptureScreenWithEye()}
              className={`p-2.5 rounded-xl transition-colors shrink-0 disabled:opacity-60 ${
                capturingScreen
                  ? 'bg-emerald-600 text-white animate-pulse'
                  : 'text-emerald-400 hover:text-emerald-200 hover:bg-emerald-950/60 border border-emerald-700/40'
              }`}
              aria-label="Olhar minha tela (modelo com visão)"
              title={`Capturar e analisar tela com ${modelCaps.displayName} (${modelCaps.visionEvidence})`}
            >
              {capturingScreen ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Eye className="w-5 h-5" />
              )}
            </button>
          )}

          <button
            type="button"
            disabled={transcribing}
            onClick={handleToggleMic}
            className={`p-2.5 rounded-xl transition-colors shrink-0 disabled:opacity-60 ${
              listening
                ? 'bg-red-600 text-white animate-pulse'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
            }`}
            aria-label={
              transcribing
                ? 'Transcrevendo áudio...'
                : listening
                  ? 'Parar e transcrever'
                  : 'Falar para virar texto'
            }
            title={
              transcribing
                ? 'Transcrevendo áudio...'
                : listening
                  ? 'Parar e transcrever'
                  : 'Falar para virar texto'
            }
          >
            {transcribing ? (
              <Loader2 className="w-5 h-5 animate-spin text-red-400" />
            ) : listening ? (
              <MicOff className="w-5 h-5" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>

          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            rows={1}
            placeholder={
              listening
                ? 'Gravando... clique no microfone para parar e transcrever.'
                : transcribing
                  ? 'Transcrevendo sua fala...'
                  : 'Converse ou peça uma tarefa (arquivos, ZIP, YouTube, Spotify, Roblox, apps)...'
            }
            className="flex-1 bg-transparent resize-none text-sm text-white placeholder:text-zinc-500 py-2.5 px-1 focus:outline-none max-h-36"
          />

          {streamingMsgId ? (
            <button
              type="button"
              onClick={handleCancelStreaming}
              className="p-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-red-300 border border-red-700/60 transition-colors shrink-0"
              aria-label="Cancelar resposta"
              title="Cancelar resposta em andamento"
            >
              <Square className="w-5 h-5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() && pendingAttachments.length === 0}
              className="p-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white transition-colors shrink-0"
              aria-label="Enviar"
              title="Enviar (mesmo durante tarefas em segundo plano)"
            >
              <Send className="w-5 h-5" />
            </button>
          )}
        </div>
      </form>

      <TaskCenterPanel
        open={taskCenterOpen}
        tasks={tasks}
        selectedTaskId={selectedTaskId}
        onSelectTask={setSelectedTaskId}
        onClose={() => setTaskCenterOpen(false)}
        onStopTask={onStopTask}
        onStopAll={onStopAllTasks}
      />
    </div>
  );
}
