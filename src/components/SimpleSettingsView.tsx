import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  SlidersHorizontal,
  Palette,
  Cpu,
  Volume2,
  ShieldCheck,
  ShieldAlert,
  Plug,
  Terminal,
  FolderOpen,
  FolderPlus,
  Info,
  Eye,
  EyeOff,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Trash2,
  Mic,
  LogOut,
  RefreshCw,
  RotateCcw,
  Download,
  FileArchive,
  FileText,
  Upload,
  Check,
  Loader2,
  Lock,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AiModelOption,
  AiProviderId,
  AudioFrame,
  AuthorizedFolderEntry,
  BrowserTabInfo,
  DesktopCommandResult,
  DesktopWindowInfo,
  PermissionCapability,
  PermissionResolution,
  PermissionStore,
  ProviderId,
  ProviderStatusInfo,
  ThinkingDepth,
  TropaPersistentSettings,
  VoiceOption,
  VoiceProviderId,
  WorkspaceFileInfo,
} from '../types';
import { universalVoice } from '../lib/universalVoice';
import { GOOGLE_LOGIN_ENABLED, resendVerificationEmail } from '../lib/auth';
import { PERMISSION_CATALOG, queryNativeMicrophoneStatus } from '../lib/permissions';
import { ORB_COLOR_PRESETS } from '../lib/settings';
import { RedAiOrb } from './RedAiOrb';
import { McpConnectionsPanel } from './McpConnectionsPanel';
import { PrivateCallHistoryPanel } from './PrivateCallHistoryPanel';

declare global {
  interface Window {
    tropaDesktop?: {
      isDesktopApp: boolean;
      getPrefs: () => Promise<{
        minimizeToTray: boolean;
        startMinimized: boolean;
        autoStartWindows: boolean;
      }>;
      setPrefs: (partial: Record<string, boolean>) => Promise<{
        minimizeToTray: boolean;
        startMinimized: boolean;
        autoStartWindows: boolean;
      }>;
      getPermissions?: () => Promise<PermissionStore | null>;
      savePermissions?: (store: PermissionStore) => Promise<boolean>;
      getMicAccessStatus?: () => Promise<string>;
      openWindowsPrivacyMic?: () => Promise<boolean>;
      setTrayStatus?: (tooltip: string) => Promise<boolean>;
      getGoogleOAuthStatus?: () => Promise<{
        configured: boolean;
        clientIdMasked: string;
        hasClientSecret: boolean;
        source: 'env' | 'packaged' | 'file' | 'none';
        encryptionAvailable: boolean;
      }>;
      importGoogleOAuthJson?: () => Promise<{
        canceled: boolean;
        ok?: boolean;
        code?: string;
        error?: string;
        status?: {
          configured: boolean;
          clientIdMasked: string;
          hasClientSecret: boolean;
          source: 'env' | 'packaged' | 'file' | 'none';
          encryptionAvailable: boolean;
        };
      }>;
      clearGoogleOAuthConfig?: () => Promise<{
        configured: boolean;
        clientIdMasked: string;
        hasClientSecret: boolean;
        source: 'env' | 'packaged' | 'file' | 'none';
        encryptionAvailable: boolean;
      }>;
      googleOAuthSignIn?: (scopes?: string[]) => Promise<{
        ok: boolean;
        idToken?: string;
        accessToken?: string;
        code?: string;
        error?: string;
      }>;
      cancelGoogleOAuth?: () => Promise<boolean>;
      getAuthorizedFolders?: () => Promise<AuthorizedFolderEntry[]>;
      pickFolder?: (addAuthorized?: boolean) => Promise<{
        canceled: boolean;
        path?: string;
        authorizedFolders?: AuthorizedFolderEntry[];
      }>;
      removeAuthorizedFolder?: (folderPath: string) => Promise<AuthorizedFolderEntry[]>;
      pickFiles?: () => Promise<{
        canceled: boolean;
        files: Array<{ name: string; size: number; dataBase64: string }>;
      }>;
      saveWorkspaceFile?: (payload: {
        relativePath: string;
        filename?: string;
      }) => Promise<{ canceled: boolean; ok?: boolean; savedPath?: string; error?: string }>;
      openExternalUrl?: (
        url: string,
        options?: { newTab?: boolean; tabKey?: string }
      ) => Promise<{ ok: boolean; url?: string; reused?: boolean; tabId?: string; error?: string }>;
      listTabs?: () => Promise<{ ok: boolean; tabs: BrowserTabInfo[] }>;
      switchTab?: (tabId: string) => Promise<{ ok: boolean; error?: string }>;
      closeTab?: (tabId: string) => Promise<{ ok: boolean; error?: string }>;
      readActiveTab?: (tabId?: string) => Promise<{
        ok: boolean;
        title?: string;
        url?: string;
        text?: string;
        error?: string;
      }>;
      openLocalPath?: (targetPath: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      trashItem?: (targetPath: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      launchApp?: (appName: string) => Promise<{ ok: boolean; unsupported?: boolean; error?: string }>;
      closeApp?: (appName: string) => Promise<{
        ok: boolean;
        unsupported?: boolean;
        closed?: string[];
        error?: string;
      }>;
      mediaControl?: (action: string) => Promise<{
        ok: boolean;
        unsupported?: boolean;
        action?: string;
        error?: string;
      }>;
      mediaStatus?: () => Promise<{
        ok: boolean;
        unsupported?: boolean;
        players?: Array<{ name: string; title: string }>;
        tabs?: BrowserTabInfo[];
      }>;
      systemPower?: (payload: {
        action: 'shutdown' | 'restart' | 'abort_power' | 'lock';
        confirmedByUser: boolean;
        delaySeconds?: number;
      }) => Promise<{ ok: boolean; unsupported?: boolean; message?: string; error?: string }>;
      listWindows?: () => Promise<{
        ok: boolean;
        unsupported?: boolean;
        windows: DesktopWindowInfo[];
        error?: string;
      }>;
      focusWindow?: (titleContains: string) => Promise<{
        ok: boolean;
        unsupported?: boolean;
        title?: string;
        error?: string;
      }>;
      runCommand?: (payload: {
        command: string;
        cwd?: string;
        approvedByUser: boolean;
      }) => Promise<DesktopCommandResult>;
      stopCommand?: () => Promise<boolean>;
      restoreWindow: () => Promise<boolean>;
      quitApp: () => Promise<boolean>;
      onOpenLiveCall: (cb: () => void) => () => void;
    };
  }
}

interface SimpleSettingsViewProps {
  user: User | null;
  hasGmailToken: boolean;
  settings: TropaPersistentSettings;
  permissions: PermissionStore;
  authorizedFolders: AuthorizedFolderEntry[];
  developerMode: boolean;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onAuthorizedFoldersChange: (next: AuthorizedFolderEntry[]) => void;
  onRevokePermission: (capability: PermissionCapability) => void;
  onRequestPermission: (
    capability: PermissionCapability,
    reason: string
  ) => Promise<PermissionResolution>;
  onToggleDeveloperMode: (enabled: boolean) => void;
  onConnectGmail: () => void;
  onLogout: () => void;
  onOpenDevConsole: () => void;
  onAuditLog: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

type SettingsTabId =
  | 'general'
  | 'appearance'
  | 'ai_models'
  | 'voice'
  | 'privacy'
  | 'mcp'
  | 'windows'
  | 'workspace'
  | 'about';

const SETTINGS_TAB_STORAGE_KEY = 'tropa_ai_settings_tab_v42';
const APP_VERSION = '4.2.0';

const SETTINGS_TABS: Array<{
  id: SettingsTabId;
  label: string;
  description: string;
  icon: typeof SlidersHorizontal;
}> = [
  {
    id: 'general',
    label: 'General',
    description: 'Idioma, inicialização, comportamento e conta.',
    icon: SlidersHorizontal,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'Cor da esfera, brilho, animações e nome exibido.',
    icon: Palette,
  },
  {
    id: 'ai_models',
    label: 'AI Models',
    description: 'Provedores, chaves de API e modelos de Chat e Live Call.',
    icon: Cpu,
  },
  {
    id: 'voice',
    label: 'Voice',
    description: 'Vozes, velocidade, microfone, wake word e Live Call.',
    icon: Volume2,
  },
  {
    id: 'privacy',
    label: 'Privacy & Security',
    description: 'Histórico privado criptografado, retenção e permissões.',
    icon: ShieldCheck,
  },
  {
    id: 'mcp',
    label: 'MCP Connections',
    description: 'Servidores MCP externos, testes e autorização por ferramenta.',
    icon: Plug,
  },
  {
    id: 'windows',
    label: 'Windows Automation',
    description: 'Permissões de apps, arquivos, PowerShell e bandeja.',
    icon: Terminal,
  },
  {
    id: 'workspace',
    label: 'Workspace',
    description: 'Diretórios autorizados, uploads, projetos, ZIP e armazenamento.',
    icon: FolderOpen,
  },
  {
    id: 'about',
    label: 'About & Updates',
    description: 'Versão do aplicativo, atualizações e diagnóstico do sistema.',
    icon: Info,
  },
];

const VOICE_PROVIDERS: Array<{ id: VoiceProviderId; label: string; keyUrl: string }> = [
  { id: 'elevenlabs', label: 'ElevenLabs', keyUrl: 'https://elevenlabs.io/app/settings/api-keys' },
  { id: 'cartesia', label: 'Cartesia', keyUrl: 'https://play.cartesia.ai/keys' },
  { id: 'google', label: 'Google AI / Gemini', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openai_tts', label: 'OpenAI TTS', keyUrl: 'https://platform.openai.com/api-keys' },
];

const AI_PROVIDERS: Array<{ id: AiProviderId; label: string; keyUrl: string }> = [
  { id: 'google', label: 'Google Gemini', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'groq', label: 'Groq (Ultra-rápido)', keyUrl: 'https://console.groq.com/keys' },
  { id: 'openai', label: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'xai', label: 'xAI Grok', keyUrl: 'https://console.x.ai/' },
  { id: 'openrouter', label: 'OpenRouter', keyUrl: 'https://openrouter.ai/keys' },
];

const PRIVACY_CAPABILITIES = new Set<PermissionCapability>([
  'microphone',
  'screen_capture',
  'network_access',
]);

const WINDOWS_CAPABILITIES = new Set<PermissionCapability>([
  'file_access',
  'browser_automation',
  'mouse_keyboard',
  'app_launching',
  'powershell',
]);

const PREVIEW_AUDIO_FRAME: AudioFrame = { level: 0.16, bass: 0.14, mid: 0.18, treble: 0.12, bins: null };

function loadInitialTab(): SettingsTabId {
  try {
    const raw = window.localStorage.getItem(SETTINGS_TAB_STORAGE_KEY);
    if (SETTINGS_TABS.some((t) => t.id === raw)) {
      return raw as SettingsTabId;
    }
  } catch {
    // Ignore storage error
  }
  return 'general';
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

export function SimpleSettingsView({
  user,
  hasGmailToken,
  settings,
  permissions,
  authorizedFolders,
  developerMode,
  onChangeSettings,
  onAuthorizedFoldersChange,
  onRevokePermission,
  onRequestPermission,
  onToggleDeveloperMode,
  onConnectGmail,
  onLogout,
  onOpenDevConsole,
  onAuditLog,
}: SimpleSettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(loadInitialTab);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const [aiTab, setAiTab] = useState<AiProviderId>(settings.selectedAiProvider);
  const [voiceTab, setVoiceTab] = useState<VoiceProviderId>(settings.selectedVoiceProvider);

  const [metas, setMetas] = useState<Record<string, ProviderStatusInfo>>({});
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [showAiKey, setShowAiKey] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<AiModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [liveCallModels, setLiveCallModels] = useState<AiModelOption[]>([]);
  const [loadingLiveCallModels, setLoadingLiveCallModels] = useState(false);
  const orbPreviewFrameRef = useRef<AudioFrame>(PREVIEW_AUDIO_FRAME);

  const [voiceKeyInput, setVoiceKeyInput] = useState('');
  const [showVoiceKey, setShowVoiceKey] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number | null>(null);

  // Desktop Electron background preferences
  const [desktopPrefs, setDesktopPrefs] = useState({
    minimizeToTray: true,
    startMinimized: false,
    autoStartWindows: false,
  });

  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [nativeMicStatus, setNativeMicStatus] = useState<string>('unknown');
  const [desktopOAuthStatus, setDesktopOAuthStatus] = useState<{
    configured: boolean;
    clientIdMasked: string;
    hasClientSecret: boolean;
    source: 'env' | 'packaged' | 'file' | 'none';
    encryptionAvailable: boolean;
  } | null>(null);
  const [oauthFeedback, setOauthFeedback] = useState<string | null>(null);

  // Workspace tab state
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileInfo[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceUploading, setWorkspaceUploading] = useState(false);
  const [workspaceFeedback, setWorkspaceFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // About & Updates tab state
  const [healthInfo, setHealthInfo] = useState<{
    status: string;
    version: string;
    checkedAt: string;
    ok: boolean;
  } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const markAutoSaved = useCallback((errorMsg?: string) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (errorMsg) {
      setSaveState('error');
      setSaveError(errorMsg);
      return;
    }
    setSaveError(null);
    setSaveState('saved');
    saveTimerRef.current = window.setTimeout(() => {
      setSaveState('idle');
    }, 2200);
  }, []);

  const updateSettings = useCallback(
    (next: TropaPersistentSettings) => {
      setSaveState('saving');
      setSaveError(null);
      try {
        onChangeSettings(next);
        markAutoSaved();
      } catch (err: any) {
        markAutoSaved(err?.message || 'Erro ao salvar preferências.');
      }
    },
    [onChangeSettings, markAutoSaved]
  );

  const handleSelectTab = (tabId: SettingsTabId) => {
    setActiveTab(tabId);
    try {
      window.localStorage.setItem(SETTINGS_TAB_STORAGE_KEY, tabId);
    } catch {
      // Ignore storage error
    }
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const loadMetas = useCallback(async () => {
    try {
      const res = await fetch('/api/providers');
      const data = await res.json();
      if (data?.providers) setMetas(data.providers);
    } catch {
      // Ignore transient error
    }
  }, []);

  const fetchModels = useCallback(async (provider: AiProviderId) => {
    setLoadingModels(true);
    try {
      const res = await fetch(`/api/providers/${provider}/models`);
      const data = await res.json();
      setModels(res.ok && Array.isArray(data.models) ? data.models : []);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  const fetchVoices = useCallback(async (provider: VoiceProviderId) => {
    setLoadingVoices(true);
    try {
      const res = await fetch(`/api/providers/${provider}/voices`);
      const data = await res.json();
      setVoices(res.ok && Array.isArray(data.voices) ? data.voices : []);
    } finally {
      setLoadingVoices(false);
    }
  }, []);

  const fetchLiveCallModels = useCallback(async (provider: AiProviderId) => {
    setLoadingLiveCallModels(true);
    try {
      const res = await fetch(`/api/providers/${provider}/models`);
      const data = await res.json();
      setLiveCallModels(res.ok && Array.isArray(data.models) ? data.models : []);
    } finally {
      setLoadingLiveCallModels(false);
    }
  }, []);

  const loadWorkspaceFiles = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const res = await fetch('/api/workspace/files');
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.files)) {
        setWorkspaceFiles(data.files);
      } else {
        setWorkspaceFeedback({ ok: false, text: data?.error || 'Não foi possível listar o workspace.' });
      }
    } catch {
      setWorkspaceFeedback({ ok: false, text: 'Falha ao consultar arquivos do workspace.' });
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const checkServerHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const res = await fetch('/api/health');
      const data = await res.json().catch(() => ({}));
      setHealthInfo({
        status: data?.status || (res.ok ? 'ok' : 'error'),
        version: data?.version || APP_VERSION,
        checkedAt: new Date().toLocaleTimeString('pt-BR'),
        ok: res.ok,
      });
    } catch {
      setHealthInfo({
        status: 'offline',
        version: APP_VERSION,
        checkedAt: new Date().toLocaleTimeString('pt-BR'),
        ok: false,
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    void loadMetas();
    void queryNativeMicrophoneStatus().then(setNativeMicStatus).catch(() => {});
    if (window.tropaDesktop?.isDesktopApp) {
      void window.tropaDesktop.getPrefs().then(setDesktopPrefs).catch(() => {});
      void window.tropaDesktop.getGoogleOAuthStatus?.().then(setDesktopOAuthStatus).catch(() => {});
    }
  }, [loadMetas]);

  useEffect(() => {
    setAiKeyInput('');
    setAiFeedback(null);
    void fetchModels(aiTab);
  }, [aiTab, fetchModels]);

  useEffect(() => {
    void fetchLiveCallModels(settings.liveCallAiProvider || settings.selectedAiProvider);
  }, [settings.liveCallAiProvider, settings.selectedAiProvider, fetchLiveCallModels]);

  useEffect(() => {
    setVoiceKeyInput('');
    setVoiceFeedback(null);
    void fetchVoices(voiceTab);
  }, [voiceTab, fetchVoices]);

  useEffect(() => {
    if (activeTab === 'workspace') {
      void loadWorkspaceFiles();
    } else if (activeTab === 'about' && !healthInfo) {
      void checkServerHealth();
    }
  }, [activeTab, loadWorkspaceFiles, checkServerHealth, healthInfo]);

  const handleSaveKey = async (provider: ProviderId, key: string, target: 'ai' | 'voice') => {
    if (key.trim().length < 8) return;
    setBusy(true);
    setSaveState('saving');
    try {
      const res = await fetch(`/api/providers/${provider}/key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: key.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao salvar chave.');
      await loadMetas();
      if (target === 'ai') {
        setAiKeyInput('');
        setAiFeedback({ ok: true, text: 'Chave salva. Clique em "Testar conexão" para validar.' });
      } else {
        setVoiceKeyInput('');
        setVoiceFeedback({ ok: true, text: 'Chave salva. Clique em "Testar conexão" para validar.' });
      }
      markAutoSaved();
      onAuditLog(`Chave salva (${provider})`, 'Armazenada com criptografia no servidor.', 'security');
    } catch (err: any) {
      const msg = err?.message || 'Erro ao salvar.';
      if (target === 'ai') setAiFeedback({ ok: false, text: msg });
      else setVoiceFeedback({ ok: false, text: msg });
      markAutoSaved(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKey = async (provider: ProviderId, target: 'ai' | 'voice') => {
    setBusy(true);
    setSaveState('saving');
    try {
      await fetch(`/api/providers/${provider}/key`, { method: 'DELETE' });
      await loadMetas();
      if (target === 'ai') {
        setModels([]);
        setAiFeedback({ ok: true, text: 'Chave removida.' });
      } else {
        setVoices([]);
        setVoiceFeedback({ ok: true, text: 'Chave removida.' });
      }
      markAutoSaved();
    } catch {
      markAutoSaved('Erro ao remover chave.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (provider: ProviderId, target: 'ai' | 'voice') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/providers/${provider}/verify`, { method: 'POST' });
      const data = await res.json();
      await loadMetas();
      const feedback = { ok: Boolean(res.ok && data.ok), text: data?.message || 'Falha na verificação.' };
      if (target === 'ai') {
        setAiFeedback(feedback);
        if (feedback.ok) await fetchModels(provider as AiProviderId);
      } else {
        setVoiceFeedback(feedback);
        if (feedback.ok) await fetchVoices(provider as VoiceProviderId);
      }
      onAuditLog(`Verificação ${provider}`, feedback.text, feedback.ok ? 'success' : 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewVoice = async (voice: VoiceOption) => {
    setPreviewingId(voice.id);
    setVoiceFeedback(null);
    await universalVoice.speakWithProvider(
      {
        provider: voice.provider,
        voiceId: voice.id,
        text:
          settings.language === 'en-US'
            ? 'Hello, I am Tropa. How can I help you today?'
            : 'Olá, eu sou o Tropa. Como posso ajudar você hoje?',
        language: settings.language || 'pt-BR',
      },
      {
        onEnd: () => setPreviewingId(null),
        onError: (msg) => {
          setPreviewingId(null);
          setVoiceFeedback({ ok: false, text: msg });
        },
      }
    );
  };

  const handleUpdateDesktopPref = async (key: keyof typeof desktopPrefs, value: boolean) => {
    const next = { ...desktopPrefs, [key]: value };
    setDesktopPrefs(next);
    setSaveState('saving');
    try {
      if (window.tropaDesktop?.isDesktopApp) {
        await window.tropaDesktop.setPrefs({ [key]: value });
      }
      markAutoSaved();
    } catch {
      markAutoSaved('Não foi possível salvar a preferência do Windows.');
    }
  };

  const handleListMics = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      const all = await navigator.mediaDevices.enumerateDevices();
      setMics(all.filter((d) => d.kind === 'audioinput'));
    } catch {
      setVoiceFeedback({ ok: false, text: 'Permissão de microfone negada.' });
    }
  };

  const stopMicTest = () => {
    if (micRafRef.current !== null) cancelAnimationFrame(micRafRef.current);
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setTestingMic(false);
    setMicLevel(0);
  };

  const toggleMicTest = async () => {
    if (testingMic) {
      stopMicTest();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: settings.selectedMicDeviceId ? { deviceId: settings.selectedMicDeviceId } : true,
      });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      setTestingMic(true);
      const loop = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(100, Math.round((avg / 120) * 100)));
        micRafRef.current = requestAnimationFrame(loop);
      };
      loop();
    } catch {
      setVoiceFeedback({ ok: false, text: 'Não foi possível acessar o microfone.' });
    }
  };

  const handleWorkspaceUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 6);
    if (files.length === 0) return;
    setWorkspaceUploading(true);
    setWorkspaceFeedback(null);
    try {
      let okCount = 0;
      for (const file of files) {
        if (file.size > 15 * 1024 * 1024) {
          setWorkspaceFeedback({ ok: false, text: `"${file.name}" excede o limite de 15 MB.` });
          continue;
        }
        const dataBase64 = await fileToBase64(file);
        const res = await fetch('/api/workspace/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, dataBase64 }),
        });
        if (res.ok) okCount++;
      }
      if (okCount > 0) {
        setWorkspaceFeedback({ ok: true, text: `${okCount} arquivo(s) enviado(s) com segurança.` });
        await loadWorkspaceFiles();
      }
    } catch {
      setWorkspaceFeedback({ ok: false, text: 'Falha ao enviar arquivo(s) para o workspace.' });
    } finally {
      setWorkspaceUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleCreateWorkspaceFolder = async () => {
    setWorkspaceFeedback(null);
    const folderName = `projeto-${Date.now().toString().slice(-4)}`;
    try {
      const res = await fetch('/api/workspace/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: folderName }),
      });
      if (res.ok) {
        setWorkspaceFeedback({ ok: true, text: `Pasta criada: ${folderName}` });
        await loadWorkspaceFiles();
      } else {
        setWorkspaceFeedback({ ok: false, text: 'Não foi possível criar a pasta.' });
      }
    } catch {
      setWorkspaceFeedback({ ok: false, text: 'Falha ao criar pasta.' });
    }
  };

  const handleZipItem = async (relPath: string) => {
    setWorkspaceFeedback(null);
    try {
      const res = await fetch('/api/workspace/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourcePaths: [relPath] }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.artifact) {
        setWorkspaceFeedback({ ok: true, text: `ZIP criado: ${data.artifact.name}` });
        await loadWorkspaceFiles();
      } else {
        setWorkspaceFeedback({ ok: false, text: data?.error || 'Erro ao compactar item.' });
      }
    } catch {
      setWorkspaceFeedback({ ok: false, text: 'Falha ao compactar item.' });
    }
  };

  const handleTrashWorkspaceItem = async (relPath: string) => {
    setWorkspaceFeedback(null);
    try {
      const res = await fetch('/api/workspace/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: relPath, permanent: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setWorkspaceFeedback({ ok: true, text: `Movido para a lixeira recuperável: ${relPath}` });
        await loadWorkspaceFiles();
      } else {
        setWorkspaceFeedback({ ok: false, text: data?.error || 'Erro ao mover item para a lixeira.' });
      }
    } catch {
      setWorkspaceFeedback({ ok: false, text: 'Falha ao remover item.' });
    }
  };

  useEffect(() => () => stopMicTest(), []);

  const activeTabMeta = SETTINGS_TABS.find((t) => t.id === activeTab)!;
  const activeAiInfo = AI_PROVIDERS.find((p) => p.id === aiTab)!;
  const activeAiMeta = metas[aiTab];
  const activeVoiceInfo = VOICE_PROVIDERS.find((p) => p.id === voiceTab)!;
  const activeVoiceMeta = metas[voiceTab];

  const privacyPermissions = PERMISSION_CATALOG.filter((m) => PRIVACY_CAPABILITIES.has(m.capability));
  const windowsPermissions = PERMISSION_CATALOG.filter((m) => WINDOWS_CAPABILITIES.has(m.capability));

  const totalWorkspaceBytes = workspaceFiles.reduce((acc, f) => acc + (f.isDirectory ? 0 : f.size || 0), 0);
  const totalWorkspaceDirs = workspaceFiles.filter((f) => f.isDirectory).length;
  const totalWorkspaceRegular = workspaceFiles.length - totalWorkspaceDirs;

  const renderPermissionRows = (list: typeof PERMISSION_CATALOG) => (
    <div className="divide-y divide-zinc-800/80 border border-zinc-800/80 rounded-xl overflow-hidden bg-[#060607]">
      {list.map((meta) => {
        const entry = permissions[meta.capability];
        const decision = entry?.decision || 'ask';
        return (
          <div
            key={meta.capability}
            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                {meta.risk === 'high' ? (
                  <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}
                <p className="text-sm font-medium text-white truncate">{meta.title}</p>
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                    decision === 'always_allow'
                      ? 'bg-emerald-950/60 text-emerald-300'
                      : decision === 'deny'
                        ? 'bg-red-950/60 text-red-300'
                        : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {decision === 'always_allow'
                    ? 'Sempre permitido'
                    : decision === 'deny'
                      ? 'Negado'
                      : 'Perguntar'}
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">{meta.description}</p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {decision !== 'ask' ? (
                <button
                  type="button"
                  onClick={() => onRevokePermission(meta.capability)}
                  className="px-3 py-1.5 rounded-lg border border-red-900/70 hover:bg-red-950/50 text-xs text-red-300 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Revogar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void onRequestPermission(meta.capability, meta.description)}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white"
                >
                  Definir
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Sidebar Navigation (desktop) / Horizontal Tab Bar (mobile & tablet) */}
        <aside className="w-full lg:w-64 shrink-0 lg:sticky lg:top-6 space-y-3">
          <div className="px-1 space-y-0.5">
            <h1 className="font-display text-xl font-bold text-white tracking-tight">Configurações</h1>
            <p className="text-xs text-zinc-500">TROPA AI {APP_VERSION}</p>
          </div>

          <nav
            aria-label="Categorias de configurações"
            className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible pb-2 lg:pb-0 -mx-1 px-1"
          >
            {SETTINGS_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handleSelectTab(tab.id)}
                  className={`group flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs sm:text-[13px] font-medium whitespace-nowrap transition-all border shrink-0 lg:shrink ${
                    isActive
                      ? 'bg-red-600/15 border-red-600/70 text-white shadow-[0_0_24px_rgba(220,38,38,0.12)]'
                      : 'bg-transparent border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-[#111114] hover:border-zinc-800/80'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive ? 'text-red-400' : 'text-zinc-500 group-hover:text-zinc-300'
                    }`}
                  />
                  <span className="truncate">{tab.label}</span>
                  {isActive && (
                    <span className="hidden lg:block ml-auto w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Tab Content Panel */}
        <div className="flex-1 w-full min-w-0 space-y-5">
          {/* Tab Header + Auto-save Status */}
          <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
            <div className="space-y-0.5 min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
                {activeTabMeta.label}
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400">{activeTabMeta.description}</p>
            </div>

            <div className="min-h-[24px] flex items-center shrink-0">
              {saveState === 'saving' && (
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                  <span>Salvando...</span>
                </span>
              )}
              {saveState === 'saved' && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  <span>Salvo automaticamente</span>
                </span>
              )}
              {saveState === 'error' && (
                <span className="inline-flex items-center gap-1.5 text-xs text-red-400">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{saveError || 'Erro ao salvar'}</span>
                </span>
              )}
            </div>
          </header>

          {/* Animated Panel Wrapper (key triggers smooth transition without app reload) */}
          <div key={activeTab} className="tropa-tab-panel space-y-5">
            {/* 1. GENERAL */}
            {activeTab === 'general' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-white">Idioma e Comportamento Geral</h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <span className="block text-zinc-400">Idioma principal da interface e respostas</span>
                      <select
                        value={settings.language}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            language: e.target.value as 'pt-BR' | 'en-US',
                          })
                        }
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                      >
                        <option value="pt-BR">Português (Brasil)</option>
                        <option value="en-US">English (US)</option>
                      </select>
                    </label>

                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <span className="block text-zinc-400">Profundidade de raciocínio padrão</span>
                      <select
                        value={settings.thinkingLevel}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            thinkingLevel: e.target.value as ThinkingDepth,
                          })
                        }
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                      >
                        <option value="low">Rápido (menor latência)</option>
                        <option value="medium">Equilibrado</option>
                        <option value="high">Profundo (tarefas complexas)</option>
                      </select>
                    </label>
                  </div>

                  <div className="space-y-3 pt-2 border-t border-zinc-800/70 text-xs text-zinc-300">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Ler respostas do Chat automaticamente com a voz selecionada</span>
                      <input
                        type="checkbox"
                        checked={settings.autoSpeakResponses}
                        onChange={(e) =>
                          updateSettings({ ...settings, autoSpeakResponses: e.target.checked })
                        }
                        className="accent-red-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Modo econômico (reduz partículas para PCs com 8 GB RAM)</span>
                      <input
                        type="checkbox"
                        checked={settings.lowRamMode}
                        onChange={(e) =>
                          updateSettings({ ...settings, lowRamMode: e.target.checked })
                        }
                        className="accent-red-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Manter janela flutuante do Live Call sempre visível</span>
                      <input
                        type="checkbox"
                        checked={settings.avatar.stayOnTop}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            avatar: { ...settings.avatar, stayOnTop: e.target.checked },
                          })
                        }
                        className="accent-red-600"
                      />
                    </label>
                  </div>
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-white">Inicialização</h3>
                  <div className="space-y-3 text-xs text-zinc-300">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Iniciar minimizado na bandeja</span>
                      <input
                        type="checkbox"
                        checked={desktopPrefs.startMinimized}
                        onChange={(e) => void handleUpdateDesktopPref('startMinimized', e.target.checked)}
                        className="accent-red-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Iniciar automaticamente com o Windows (com sua permissão)</span>
                      <input
                        type="checkbox"
                        checked={desktopPrefs.autoStartWindows}
                        onChange={(e) => void handleUpdateDesktopPref('autoStartWindows', e.target.checked)}
                        className="accent-red-600"
                      />
                    </label>
                  </div>
                  {!window.tropaDesktop?.isDesktopApp && (
                    <p className="text-[11px] text-zinc-500">
                      Estas opções de inicialização atuam diretamente no aplicativo instalado para Windows (TROPA AI .EXE).
                    </p>
                  )}
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-white">Conta e Autenticação</h3>
                  <div className="text-sm space-y-0.5">
                    <p className="text-white font-medium">{user?.displayName || 'Usuário'}</p>
                    <p className="text-xs text-zinc-400">{user?.email}</p>
                    <p className={`text-xs pt-1 ${user?.emailVerified ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {user?.emailVerified ? 'E-mail verificado' : 'Verificação pendente'}
                    </p>
                  </div>

                  {verifyFeedback && <p className="text-xs text-zinc-300">{verifyFeedback}</p>}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {!user?.emailVerified && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await resendVerificationEmail();
                            setVerifyFeedback('E-mail de verificação enviado.');
                          } catch {
                            setVerifyFeedback('Não foi possível reenviar agora.');
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
                      >
                        Reenviar verificação
                      </button>
                    )}
                    {GOOGLE_LOGIN_ENABLED && !hasGmailToken && (
                      <button
                        type="button"
                        onClick={onConnectGmail}
                        className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
                      >
                        Conectar Gmail (opcional)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onLogout}
                      className="px-4 py-2 rounded-xl bg-red-600/20 border border-red-900 text-red-300 hover:bg-red-950/60 text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sair</span>
                    </button>
                  </div>

                  {!GOOGLE_LOGIN_ENABLED && (
                    <p className="text-[11px] text-zinc-500">
                      Login com Google permanece desativado nesta versão. O login por e-mail e senha funciona normalmente.
                    </p>
                  )}

                  {GOOGLE_LOGIN_ENABLED && window.tropaDesktop?.isDesktopApp && (
                    <details className="pt-3 border-t border-zinc-800/80 text-xs">
                      <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200 select-none">
                        Opções avançadas — Google OAuth Desktop
                      </summary>
                      <div className="pt-3 space-y-2.5">
                        <p className="text-[11px] text-zinc-500 leading-relaxed">
                          {desktopOAuthStatus?.configured
                            ? desktopOAuthStatus.source === 'packaged'
                              ? `Usando credencial OAuth Desktop incluída no instalador (${desktopOAuthStatus.clientIdMasked}).`
                              : desktopOAuthStatus.source === 'env'
                                ? `Usando variável de ambiente (${desktopOAuthStatus.clientIdMasked}).`
                                : `Usando override local criptografado (${desktopOAuthStatus.clientIdMasked}).`
                            : 'Nenhuma credencial OAuth Desktop padrão detectada neste build.'}
                        </p>
                        {oauthFeedback && <p className="text-[11px] text-zinc-300">{oauthFeedback}</p>}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              setOauthFeedback(null);
                              const res = await window.tropaDesktop?.importGoogleOAuthJson?.();
                              if (!res || res.canceled) return;
                              if (!res.ok) {
                                setOauthFeedback(res.error || 'Falha ao importar JSON OAuth.');
                                return;
                              }
                              if (res.status) setDesktopOAuthStatus(res.status);
                              setOauthFeedback('Override local de credencial OAuth Desktop salvo.');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200"
                          >
                            Importar JSON OAuth (avançado)
                          </button>
                          {desktopOAuthStatus?.configured && desktopOAuthStatus.source === 'file' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const next = await window.tropaDesktop?.clearGoogleOAuthConfig?.();
                                if (next) setDesktopOAuthStatus(next);
                                setOauthFeedback('Override local removido.');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-red-900/70 hover:bg-red-950/50 text-[11px] text-red-300"
                            >
                              Remover override
                            </button>
                          )}
                        </div>
                      </div>
                    </details>
                  )}
                </section>
              </>
            )}

            {/* 2. APPEARANCE */}
            {activeTab === 'appearance' && (
              <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Esfera Animada do Live Call</h3>
                    <p className="text-xs text-zinc-400">
                      Alterações são aplicadas instantaneamente preservando a reação real ao áudio.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({
                        ...settings,
                        orb: { presetId: 'red', colorHex: '#ef4444', glowIntensity: 1, animationSpeed: 1 },
                      })
                    }
                    className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar vermelho padrão</span>
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-6 rounded-xl border border-zinc-800/80 bg-[#050505] p-5">
                  <div className="shrink-0 flex items-center justify-center rounded-xl bg-black border border-zinc-900 p-3">
                    <RedAiOrb
                      state="speaking"
                      audioFrameRef={orbPreviewFrameRef}
                      size="compact"
                      lowRamMode={settings.lowRamMode}
                      colorHex={settings.orb?.colorHex || '#ef4444'}
                      glowIntensity={settings.orb?.glowIntensity ?? 1}
                      animationSpeed={settings.orb?.animationSpeed ?? 1}
                    />
                  </div>

                  <div className="flex-1 w-full space-y-4">
                    <div className="space-y-2">
                      <span className="block text-xs text-zinc-400">Cores predefinidas</span>
                      <div className="flex flex-wrap gap-2">
                        {ORB_COLOR_PRESETS.map((preset) => {
                          const active =
                            (settings.orb?.colorHex || '#ef4444').toLowerCase() ===
                            preset.hex.toLowerCase();
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() =>
                                updateSettings({
                                  ...settings,
                                  orb: {
                                    ...(settings.orb || { glowIntensity: 1, animationSpeed: 1 }),
                                    presetId: preset.id,
                                    colorHex: preset.hex,
                                  },
                                })
                              }
                              className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors ${
                                active
                                  ? 'border-white bg-zinc-800 text-white'
                                  : 'border-zinc-800 bg-[#0E0E10] text-zinc-300 hover:border-zinc-600'
                              }`}
                            >
                              <span
                                className="w-3 h-3 rounded-full shrink-0 border border-white/20"
                                style={{ backgroundColor: preset.hex }}
                              />
                              <span>{preset.label}</span>
                            </button>
                          );
                        })}
                        <label className="px-2.5 py-1.5 rounded-lg border border-zinc-800 bg-[#0E0E10] text-xs text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer hover:border-zinc-600">
                          <input
                            type="color"
                            value={settings.orb?.colorHex || '#ef4444'}
                            onChange={(e) =>
                              updateSettings({
                                ...settings,
                                orb: {
                                  ...(settings.orb || { glowIntensity: 1, animationSpeed: 1 }),
                                  presetId: 'custom',
                                  colorHex: e.target.value,
                                },
                              })
                            }
                            className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                          />
                          <span>Personalizada</span>
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="text-xs text-zinc-300 space-y-1.5">
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Intensidade do brilho</span>
                          <span className="font-mono text-zinc-200">
                            {Math.round((settings.orb?.glowIntensity ?? 1) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={1.8}
                          step={0.05}
                          value={settings.orb?.glowIntensity ?? 1}
                          onChange={(e) =>
                            updateSettings({
                              ...settings,
                              orb: {
                                ...(settings.orb || {
                                  presetId: 'red',
                                  colorHex: '#ef4444',
                                  animationSpeed: 1,
                                }),
                                glowIntensity: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full accent-red-600"
                        />
                      </label>

                      <label className="text-xs text-zinc-300 space-y-1.5">
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Velocidade da animação</span>
                          <span className="font-mono text-zinc-200">
                            {(settings.orb?.animationSpeed ?? 1).toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={2}
                          step={0.05}
                          value={settings.orb?.animationSpeed ?? 1}
                          onChange={(e) =>
                            updateSettings({
                              ...settings,
                              orb: {
                                ...(settings.orb || {
                                  presetId: 'red',
                                  colorHex: '#ef4444',
                                  glowIntensity: 1,
                                }),
                                animationSpeed: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full accent-red-600"
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <label className="block text-xs text-zinc-300 space-y-1.5 max-w-sm">
                  <span className="block text-zinc-400">Nome exibido no Live Call</span>
                  <input
                    type="text"
                    value={settings.avatar.displayName}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        avatar: { ...settings.avatar, displayName: e.target.value.slice(0, 24) },
                      })
                    }
                    className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                  />
                </label>
              </section>
            )}

            {/* 3. AI MODELS */}
            {activeTab === 'ai_models' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-white">Chaves de API e Modelo do Chat</h3>
                    <a
                      href={activeAiInfo.keyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-red-400 hover:text-red-300 inline-flex items-center gap-1"
                    >
                      <span>GET API KEY</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {AI_PROVIDERS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setAiTab(p.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                          aiTab === p.id
                            ? 'bg-red-600 text-white'
                            : 'bg-[#17171A] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl border border-zinc-800/80 bg-[#08080A] px-3.5 py-2.5">
                    <div className="space-y-0.5">
                      <p className="text-zinc-300">
                        Ativo no Chat:{' '}
                        <strong className="text-white">{settings.selectedAiProvider}</strong> /{' '}
                        <span className="font-mono text-red-300">{settings.selectedAiModel}</span>
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Status do provedor ({activeAiInfo.label}):{' '}
                        <span
                          className={
                            activeAiMeta?.status === 'connected'
                              ? 'text-emerald-400 font-medium'
                              : activeAiMeta?.status === 'error'
                                ? 'text-red-400 font-medium'
                                : activeAiMeta?.configured
                                  ? 'text-amber-300 font-medium'
                                  : 'text-zinc-400 font-medium'
                          }
                        >
                          {activeAiMeta?.status === 'connected'
                            ? 'Conexão válida'
                            : activeAiMeta?.status === 'error'
                              ? 'Conexão inválida'
                              : activeAiMeta?.configured
                                ? 'Não testada'
                                : 'Chave ausente'}
                        </span>
                      </p>
                    </div>
                    {activeAiMeta?.configured && (
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-zinc-400">{activeAiMeta.maskedKey}</span>
                        {!activeAiMeta.usesServerDefault && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveKey(aiTab, 'ai')}
                            className="text-red-400 hover:text-red-300 inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {!activeAiMeta?.configured && (
                    <p className="text-[11px] text-amber-200/90 bg-amber-950/30 border border-amber-900/60 rounded-xl px-3.5 py-2.5 leading-relaxed">
                      Configure sua própria chave de API de <strong>{activeAiInfo.label}</strong> (clique em{' '}
                      <strong>GET API KEY</strong>, gere a chave no site oficial, cole abaixo, clique em{' '}
                      <strong>Salvar</strong> e depois em <strong>Testar conexão</strong>).
                    </p>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showAiKey ? 'text' : 'password'}
                        value={aiKeyInput}
                        onChange={(e) => setAiKeyInput(e.target.value)}
                        placeholder={`Cole sua chave ${activeAiInfo.label}`}
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-3.5 pr-10 py-2 text-sm font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAiKey((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                        aria-label="Mostrar ou ocultar chave"
                      >
                        {showAiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy || aiKeyInput.trim().length < 8}
                      onClick={() => void handleSaveKey(aiTab, aiKeyInput, 'ai')}
                      className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      Salvar
                    </button>
                    <button
                      type="button"
                      disabled={busy || !activeAiMeta?.configured}
                      onClick={() => void handleVerify(aiTab, 'ai')}
                      className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      Testar conexão
                    </button>
                  </div>

                  {aiFeedback && (
                    <p
                      className={`text-xs inline-flex items-center gap-1.5 ${
                        aiFeedback.ok ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {aiFeedback.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>{aiFeedback.text}</span>
                    </p>
                  )}

                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span>Modelo do Chat</span>
                      <button
                        type="button"
                        onClick={() => void fetchModels(aiTab)}
                        className="hover:text-white inline-flex items-center gap-1"
                        title="Atualizar lista de modelos da API"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                        <span>Atualizar</span>
                      </button>
                    </div>
                    <select
                      value={settings.selectedAiProvider === aiTab ? settings.selectedAiModel : ''}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        updateSettings({
                          ...settings,
                          selectedAiProvider: aiTab,
                          selectedAiModel: e.target.value,
                        });
                      }}
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                    >
                      <option value="">
                        {loadingModels
                          ? 'Carregando modelos...'
                          : models.length
                            ? 'Selecione um modelo para o Chat'
                            : 'Verifique a chave para listar modelos'}
                      </option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} {m.isFree ? '(Gratuito)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        Modelo separado para Live Call (baixa latência)
                      </h3>
                      <p className="text-xs text-zinc-400">
                        Use um modelo ultra-rápido (ex: Groq Llama ou Gemini Flash-Lite) nas chamadas de voz, mantendo outro modelo no Chat.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void fetchLiveCallModels(settings.liveCallAiProvider || settings.selectedAiProvider)
                      }
                      className="text-zinc-400 hover:text-white shrink-0"
                      title="Atualizar modelos do Live Call"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingLiveCallModels ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={settings.liveCallAiProvider || settings.selectedAiProvider}
                      onChange={(e) => {
                        const nextProv = e.target.value as AiProviderId;
                        updateSettings({
                          ...settings,
                          liveCallAiProvider: nextProv,
                          liveCallAiModel: '',
                        });
                      }}
                      className="bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-600"
                    >
                      {AI_PROVIDERS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={settings.liveCallAiModel || ''}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        updateSettings({
                          ...settings,
                          liveCallAiProvider: settings.liveCallAiProvider || settings.selectedAiProvider,
                          liveCallAiModel: e.target.value,
                        });
                      }}
                      className="sm:col-span-2 bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-600"
                    >
                      <option value="">
                        {loadingLiveCallModels
                          ? 'Carregando modelos...'
                          : liveCallModels.length
                            ? 'Selecione o modelo do Live Call'
                            : 'Configure e teste a chave deste provedor'}
                      </option>
                      {liveCallModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} {m.isFree ? '(Gratuito)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>
              </>
            )}

            {/* 4. VOICE */}
            {activeTab === 'voice' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-white">Provedor de Voz e Biblioteca</h3>
                    <a
                      href={activeVoiceInfo.keyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-red-400 hover:text-red-300 inline-flex items-center gap-1"
                    >
                      <span>GET API KEY</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {VOICE_PROVIDERS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setVoiceTab(p.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                          voiceTab === p.id
                            ? 'bg-red-600 text-white'
                            : 'bg-[#17171A] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">
                      Status:{' '}
                      <span
                        className={
                          activeVoiceMeta?.status === 'connected'
                            ? 'text-emerald-400'
                            : activeVoiceMeta?.status === 'error'
                              ? 'text-red-400'
                              : 'text-zinc-300'
                        }
                      >
                        {activeVoiceMeta?.status === 'connected'
                          ? 'Conectado'
                          : activeVoiceMeta?.status === 'error'
                            ? 'Erro'
                            : activeVoiceMeta?.configured
                              ? 'Não verificado'
                              : 'Desconectado'}
                      </span>
                    </span>
                    {activeVoiceMeta?.configured && (
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-zinc-400">{activeVoiceMeta.maskedKey}</span>
                        {!activeVoiceMeta.usesServerDefault && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveKey(voiceTab, 'voice')}
                            className="text-red-400 hover:text-red-300 inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showVoiceKey ? 'text' : 'password'}
                        value={voiceKeyInput}
                        onChange={(e) => setVoiceKeyInput(e.target.value)}
                        placeholder={`Chave ${activeVoiceInfo.label}`}
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-3.5 pr-10 py-2 text-sm font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowVoiceKey((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                        aria-label="Mostrar ou ocultar chave"
                      >
                        {showVoiceKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy || voiceKeyInput.trim().length < 8}
                      onClick={() => void handleSaveKey(voiceTab, voiceKeyInput, 'voice')}
                      className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      Salvar
                    </button>
                    <button
                      type="button"
                      disabled={busy || !activeVoiceMeta?.configured}
                      onClick={() => void handleVerify(voiceTab, 'voice')}
                      className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      Testar conexão
                    </button>
                  </div>

                  {voiceFeedback && (
                    <p
                      className={`text-xs inline-flex items-center gap-1.5 ${
                        voiceFeedback.ok ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {voiceFeedback.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>{voiceFeedback.text}</span>
                    </p>
                  )}

                  <div className="pt-2 space-y-2.5">
                    <p className="text-xs text-zinc-400">
                      Voz em uso:{' '}
                      <span className="text-white font-medium">{settings.selectedVoiceName}</span> (
                      {settings.selectedVoiceProvider})
                    </p>
                    {loadingVoices ? (
                      <p className="text-xs text-zinc-500 py-3">Carregando vozes disponíveis...</p>
                    ) : voices.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-2">
                        Verifique a chave deste provedor para carregar as vozes reais da sua conta.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                        {voices.map((v) => {
                          const selected =
                            settings.selectedVoiceProvider === v.provider &&
                            settings.selectedVoiceId === v.id;
                          return (
                            <div
                              key={v.id}
                              className={`rounded-xl border p-3 flex flex-col gap-2 ${
                                selected
                                  ? 'border-red-600 bg-red-950/25'
                                  : 'border-zinc-800 bg-[#050505]'
                              }`}
                            >
                              <div>
                                <p className="text-sm font-semibold text-white truncate">{v.name}</p>
                                <p className="text-[11px] text-zinc-400 truncate">
                                  {v.language} · {v.accent}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewVoice(v)}
                                  disabled={previewingId === v.id}
                                  className="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1"
                                >
                                  <Volume2 className="w-3.5 h-3.5" />
                                  <span>{previewingId === v.id ? '...' : 'Preview'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSettings({
                                      ...settings,
                                      selectedVoiceProvider: v.provider,
                                      selectedVoiceId: v.id,
                                      selectedVoiceName: v.name,
                                    })
                                  }
                                  className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                                    selected
                                      ? 'bg-red-900/60 text-red-200'
                                      : 'bg-red-600 hover:bg-red-500 text-white'
                                  }`}
                                >
                                  {selected ? 'Selecionada' : 'USE THIS VOICE'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-white">Velocidade, Idioma e Microfone</h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Velocidade da voz</span>
                        <span className="font-mono text-zinc-200">
                          {(settings.voiceSpeed ?? 1).toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.7}
                        max={1.5}
                        step={0.05}
                        value={settings.voiceSpeed ?? 1}
                        onChange={(e) =>
                          updateSettings({ ...settings, voiceSpeed: Number(e.target.value) })
                        }
                        className="w-full accent-red-600"
                      />
                    </label>

                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <span className="block text-zinc-400">Idioma de reconhecimento e síntese</span>
                      <select
                        value={settings.language}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            language: e.target.value as 'pt-BR' | 'en-US',
                          })
                        }
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                      >
                        <option value="pt-BR">Português (Brasil)</option>
                        <option value="en-US">English (US)</option>
                      </select>
                    </label>
                  </div>

                  <div className="pt-2 border-t border-zinc-800/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-zinc-400">Dispositivo de microfone</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void queryNativeMicrophoneStatus().then(setNativeMicStatus)}
                          className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>
                            OS:{' '}
                            {nativeMicStatus === 'granted'
                              ? 'Permitido'
                              : nativeMicStatus === 'denied'
                                ? 'Negado'
                                : 'Pendente'}
                          </span>
                        </button>
                        {window.tropaDesktop?.openWindowsPrivacyMic && (
                          <button
                            type="button"
                            onClick={() => void window.tropaDesktop?.openWindowsPrivacyMic?.()}
                            className="px-2.5 py-1 rounded-lg border border-red-900/70 hover:bg-red-950/40 text-[11px] text-red-300"
                          >
                            Privacidade Windows
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={settings.selectedMicDeviceId}
                        onChange={(e) =>
                          updateSettings({ ...settings, selectedMicDeviceId: e.target.value })
                        }
                        className="flex-1 bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white"
                      >
                        <option value="">Microfone padrão do sistema</option>
                        {mics.map((m) => (
                          <option key={m.deviceId} value={m.deviceId}>
                            {m.label || 'Microfone'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleListMics()}
                        className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 whitespace-nowrap"
                      >
                        Listar
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleMicTest()}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                          testingMic ? 'bg-red-600 text-white' : 'bg-zinc-800 text-white'
                        }`}
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>{testingMic ? 'Parar' : 'Testar'}</span>
                      </button>
                    </div>

                    {testingMic && (
                      <div className="h-2 rounded-full bg-[#050505] overflow-hidden border border-zinc-800">
                        <div
                          className="h-full bg-red-500 transition-all duration-75"
                          style={{ width: `${micLevel}%` }}
                        />
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Live Call e Wake Word</h3>
                      <p className="text-xs text-zinc-400">
                        Ativação por voz opcional com indicador visível enquanto a escuta estiver ligada.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={settings.wakeWord.enabled}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            wakeWord: { ...settings.wakeWord, enabled: e.target.checked },
                          })
                        }
                        className="accent-red-600"
                      />
                      <span>Ativar “{settings.wakeWord.phrase}”</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <span className="block text-zinc-400">Palavra de ativação</span>
                      <input
                        type="text"
                        value={settings.wakeWord.phrase}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            wakeWord: {
                              ...settings.wakeWord,
                              phrase: e.target.value.slice(0, 20),
                            },
                          })
                        }
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                      />
                    </label>

                    <label className="text-xs text-zinc-300 space-y-1.5">
                      <span className="block text-zinc-400">Saudação inicial do Live Call</span>
                      <input
                        type="text"
                        value={settings.wakeWord.greetingText}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            wakeWord: {
                              ...settings.wakeWord,
                              greetingText: e.target.value.slice(0, 80),
                            },
                          })
                        }
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
                      />
                    </label>
                  </div>
                </section>
              </>
            )}

            {/* 5. PRIVACY & SECURITY */}
            {activeTab === 'privacy' && (
              <>
                <PrivateCallHistoryPanel />

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-white">
                      Permissões de Privacidade e Acesso
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Controle o acesso a microfone, captura de tela e rede. Permissões do Windows e UAC nunca são contornados.
                    </p>
                  </div>
                  {renderPermissionRows(privacyPermissions)}
                </section>

                <section className="rounded-2xl border border-zinc-800/80 bg-[#0A0A0C] p-5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Lock className="w-4 h-4 text-red-400" />
                    <span>Proteção de Dados e Criptografia Local</span>
                  </div>
                  <ul className="text-xs text-zinc-400 space-y-1 list-disc pl-5 leading-relaxed">
                    <li>Chaves de API ficam armazenadas com criptografia no servidor local, nunca no frontend.</li>
                    <li>Histórico do Live Call fica separado do Chat e protegido por RSA-2048 OAEP + AES-256-GCM + scrypt.</li>
                    <li>O token de desbloqueio permanece apenas na memória da sessão atual.</li>
                    <li>Exclusões definitivas, desligamento e reinício do sistema exigem confirmação explícita.</li>
                  </ul>
                </section>
              </>
            )}

            {/* 6. MCP CONNECTIONS */}
            {activeTab === 'mcp' && <McpConnectionsPanel />}

            {/* 7. WINDOWS AUTOMATION */}
            {activeTab === 'windows' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <h3 className="text-sm font-semibold text-white">
                        Permissões de Automação do Windows
                      </h3>
                      <p className="text-xs text-zinc-400">
                        Autorize ou revogue acesso a aplicativos, arquivos, navegador, mouse/teclado e PowerShell.
                      </p>
                    </div>
                    <select
                      value={settings.autonomyMode}
                      onChange={(e) =>
                        updateSettings({
                          ...settings,
                          autonomyMode: e.target.value as 'supervised' | 'autonomous',
                        })
                      }
                      className="bg-[#050505] border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-red-600"
                    >
                      <option value="supervised">Modo supervisionado</option>
                      <option value="autonomous">Modo autônomo controlado</option>
                    </select>
                  </div>
                  {renderPermissionRows(windowsPermissions)}
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-white">
                    Segundo Plano e Bandeja do Windows
                  </h3>
                  <div className="space-y-3 text-xs text-zinc-300">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Manter em segundo plano na bandeja do Windows ao fechar a janela</span>
                      <input
                        type="checkbox"
                        checked={desktopPrefs.minimizeToTray}
                        onChange={(e) =>
                          void handleUpdateDesktopPref('minimizeToTray', e.target.checked)
                        }
                        className="accent-red-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Iniciar minimizado</span>
                      <input
                        type="checkbox"
                        checked={desktopPrefs.startMinimized}
                        onChange={(e) =>
                          void handleUpdateDesktopPref('startMinimized', e.target.checked)
                        }
                        className="accent-red-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <span>Iniciar automaticamente com o Windows</span>
                      <input
                        type="checkbox"
                        checked={desktopPrefs.autoStartWindows}
                        onChange={(e) =>
                          void handleUpdateDesktopPref('autoStartWindows', e.target.checked)
                        }
                        className="accent-red-600"
                      />
                    </label>
                  </div>

                  {window.tropaDesktop?.isDesktopApp && (
                    <div className="pt-3 border-t border-zinc-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => void window.tropaDesktop?.quitApp()}
                        className="px-3.5 py-2 rounded-xl border border-red-900 text-red-300 hover:bg-red-950/40 text-xs font-medium"
                      >
                        Sair completamente do TROPA AI
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}

            {/* 8. WORKSPACE */}
            {activeTab === 'workspace' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        Pastas Autorizadas no Windows
                      </h3>
                      <p className="text-xs text-zinc-400">
                        Por padrão o TROPA opera apenas no workspace isolado. Adicione pastas extras se desejar acesso direto.
                      </p>
                    </div>
                    {window.tropaDesktop?.pickFolder && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await window.tropaDesktop?.pickFolder?.(true);
                          if (res && !res.canceled && Array.isArray(res.authorizedFolders)) {
                            onAuthorizedFoldersChange(res.authorizedFolders);
                            onAuditLog('Pasta autorizada', res.path || '', 'security');
                            markAutoSaved();
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white inline-flex items-center gap-1.5"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Autorizar pasta</span>
                      </button>
                    )}
                  </div>

                  {!window.tropaDesktop?.pickFolder ? (
                    <p className="text-xs text-zinc-500">
                      A seleção nativa de pastas do Windows fica disponível no aplicativo instalado (TROPA AI .EXE).
                    </p>
                  ) : authorizedFolders.length === 0 ? (
                    <p className="text-xs text-zinc-500">Nenhuma pasta extra autorizada.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {authorizedFolders.map((folder) => (
                        <div
                          key={folder.path}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#060607] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FolderOpen className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            <span className="truncate font-mono text-zinc-200">{folder.path}</span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const next = await window.tropaDesktop?.removeAuthorizedFolder?.(
                                folder.path
                              );
                              if (Array.isArray(next)) onAuthorizedFoldersChange(next);
                              onAuditLog('Pasta revogada', folder.path, 'security');
                              markAutoSaved();
                            }}
                            className="text-red-400 hover:text-red-300 shrink-0 text-[11px]"
                          >
                            Remover
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        Armazenamento e Arquivos do Workspace
                      </h3>
                      <p className="text-xs text-zinc-400">
                        {totalWorkspaceRegular} arquivo(s) · {totalWorkspaceDirs} pasta(s) ·{' '}
                        {formatBytes(totalWorkspaceBytes)} usados
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={uploadInputRef}
                        type="file"
                        multiple
                        onChange={(e) => void handleWorkspaceUpload(e)}
                        className="hidden"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.js,.ts,.tsx,.py,.html,.css,.ps1,.zip,.docx,.xlsx"
                      />
                      <button
                        type="button"
                        disabled={workspaceUploading}
                        onClick={() => uploadInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{workspaceUploading ? 'Enviando...' : 'Upload'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCreateWorkspaceFolder()}
                        className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Nova pasta</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadWorkspaceFiles()}
                        className="p-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-300"
                        title="Atualizar lista"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingWorkspace ? 'animate-spin' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  {workspaceFeedback && (
                    <p
                      className={`text-xs rounded-xl border px-3 py-2 ${
                        workspaceFeedback.ok
                          ? 'text-emerald-300 bg-emerald-950/30 border-emerald-900/60'
                          : 'text-red-300 bg-red-950/30 border-red-900/60'
                      }`}
                    >
                      {workspaceFeedback.text}
                    </p>
                  )}

                  {workspaceFiles.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4 text-center border border-dashed border-zinc-800 rounded-xl">
                      Nenhum arquivo ou projeto salvo no workspace isolado ainda.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-800/70 border border-zinc-800/80 rounded-xl bg-[#060607] max-h-80 overflow-y-auto px-3">
                      {workspaceFiles.map((f) => (
                        <div
                          key={f.relativePath}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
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
                              <span className="text-[10px] text-zinc-500 shrink-0 tabular-nums">
                                {formatBytes(f.size)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!f.isDirectory && f.downloadUrl && (
                              <a
                                href={f.downloadUrl}
                                download={f.name}
                                className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white"
                                title="Baixar"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            )}
                            {f.kind !== 'zip' && (
                              <button
                                type="button"
                                onClick={() => void handleZipItem(f.relativePath)}
                                className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 hover:text-amber-300"
                                title="Compactar em ZIP"
                              >
                                <FileArchive className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleTrashWorkspaceItem(f.relativePath)}
                              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-red-400"
                              title="Mover para lixeira recuperável"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] text-zinc-500">
                    Uploads nunca são executados automaticamente. Exclusões vão para a lixeira recuperável e edições criam backup automático.
                  </p>
                </section>
              </>
            )}

            {/* 9. ABOUT & UPDATES */}
            {activeTab === 'about' && (
              <>
                <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white">TROPA AI {APP_VERSION}</h3>
                      <p className="text-xs text-zinc-400">
                        Assistente pessoal para Windows 11 com voz em tempo real, automação segura e MCP universal.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={checkingHealth}
                      onClick={() => void checkServerHealth()}
                      className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`}
                      />
                      <span>Verificar status</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl border border-zinc-800/80 bg-[#060607] p-3.5 space-y-1">
                      <span className="text-zinc-500 block">Versão do aplicativo</span>
                      <span className="text-white font-mono font-semibold">{APP_VERSION}</span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-[#060607] p-3.5 space-y-1">
                      <span className="text-zinc-500 block">Ambiente de execução</span>
                      <span className="text-white font-medium">
                        {window.tropaDesktop?.isDesktopApp
                          ? 'Windows Desktop (Electron)'
                          : 'Navegador Web'}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-[#060607] p-3.5 space-y-1">
                      <span className="text-zinc-500 block">Servidor local</span>
                      <span
                        className={`font-medium ${
                          healthInfo?.ok ? 'text-emerald-400' : 'text-zinc-300'
                        }`}
                      >
                        {healthInfo
                          ? `${healthInfo.ok ? 'Online' : 'Indisponível'} · v${healthInfo.version} (${healthInfo.checkedAt})`
                          : 'Verificando...'}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-[#060607] p-3.5 space-y-1">
                      <span className="text-zinc-500 block">Modo de desempenho</span>
                      <span className="text-white font-medium">
                        {settings.lowRamMode ? 'Econômico (8 GB RAM)' : 'Padrão'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-800/70 space-y-1 text-xs text-zinc-400">
                    <p>
                      <strong className="text-zinc-200">Atualizações:</strong> o instalador Windows oficial é gerado via{' '}
                      <span className="font-mono text-zinc-300">release/TROPA-AI-Setup.exe</span> (build Windows x64 / GitHub Actions).
                    </p>
                  </div>
                </section>

                <section className="rounded-2xl border border-zinc-800/70 bg-[#0A0A0B] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-zinc-200">Modo Desenvolvedor</p>
                    <p className="text-xs text-zinc-500">
                      Exibe diagnósticos técnicos, ponte PowerShell, visão de tela e Gmail em área separada.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {developerMode && (
                      <button
                        type="button"
                        onClick={onOpenDevConsole}
                        className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 whitespace-nowrap"
                      >
                        Abrir ferramentas
                      </button>
                    )}
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={developerMode}
                        onChange={(e) => onToggleDeveloperMode(e.target.checked)}
                        className="accent-red-600"
                      />
                      <span>{developerMode ? 'Ativo' : 'Oculto'}</span>
                    </label>
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
