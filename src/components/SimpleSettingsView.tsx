import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Volume2,
  Trash2,
  Mic,
  LogOut,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  RotateCcw,
  FolderOpen,
  FolderPlus,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AiModelOption,
  AiProviderId,
  AuthorizedFolderEntry,
  DesktopCommandResult,
  DesktopWindowInfo,
  PermissionCapability,
  PermissionResolution,
  PermissionStore,
  ProviderId,
  ProviderStatusInfo,
  TropaPersistentSettings,
  VoiceOption,
  VoiceProviderId,
} from '../types';
import { universalVoice } from '../lib/universalVoice';
import { GOOGLE_LOGIN_ENABLED, resendVerificationEmail } from '../lib/auth';
import { PERMISSION_CATALOG, queryNativeMicrophoneStatus } from '../lib/permissions';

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
      openExternalUrl?: (url: string) => Promise<{ ok: boolean; url?: string; error?: string }>;
      openLocalPath?: (targetPath: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      trashItem?: (targetPath: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      launchApp?: (appName: string) => Promise<{ ok: boolean; unsupported?: boolean; error?: string }>;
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
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

const VOICE_PROVIDERS: Array<{ id: VoiceProviderId; label: string; keyUrl: string }> = [
  { id: 'elevenlabs', label: 'ElevenLabs', keyUrl: 'https://elevenlabs.io/app/settings/api-keys' },
  { id: 'cartesia', label: 'Cartesia', keyUrl: 'https://play.cartesia.ai/keys' },
  { id: 'google', label: 'Google AI / Gemini', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openai_tts', label: 'OpenAI TTS', keyUrl: 'https://platform.openai.com/api-keys' },
];

const AI_PROVIDERS: Array<{ id: AiProviderId; label: string; keyUrl: string }> = [
  { id: 'google', label: 'Google Gemini', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openai', label: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'xai', label: 'xAI Grok', keyUrl: 'https://console.x.ai/' },
  { id: 'openrouter', label: 'OpenRouter', keyUrl: 'https://openrouter.ai/keys' },
];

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
  const [aiTab, setAiTab] = useState<AiProviderId>(settings.selectedAiProvider);
  const [voiceTab, setVoiceTab] = useState<VoiceProviderId>(settings.selectedVoiceProvider);

  const [metas, setMetas] = useState<Record<string, ProviderStatusInfo>>({});
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [showAiKey, setShowAiKey] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<AiModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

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

  const loadMetas = useCallback(async () => {
    try {
      const res = await fetch('/api/providers');
      const data = await res.json();
      if (data?.providers) setMetas(data.providers);
    } catch {
      // Ignore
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
    setVoiceKeyInput('');
    setVoiceFeedback(null);
    void fetchVoices(voiceTab);
  }, [voiceTab, fetchVoices]);

  const handleSaveKey = async (provider: ProviderId, key: string, target: 'ai' | 'voice') => {
    if (key.trim().length < 8) return;
    setBusy(true);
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
      onAuditLog(`Chave salva (${provider})`, 'Armazenada com criptografia no servidor.', 'security');
    } catch (err: any) {
      const msg = err?.message || 'Erro ao salvar.';
      if (target === 'ai') setAiFeedback({ ok: false, text: msg });
      else setVoiceFeedback({ ok: false, text: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKey = async (provider: ProviderId, target: 'ai' | 'voice') => {
    setBusy(true);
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
        text: 'Hello, I am Tropa. How can I help you today?',
        language: 'en-US',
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
    if (window.tropaDesktop?.isDesktopApp) {
      await window.tropaDesktop.setPrefs({ [key]: value });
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

  useEffect(() => () => stopMicTest(), []);

  const activeAiInfo = AI_PROVIDERS.find((p) => p.id === aiTab)!;
  const activeAiMeta = metas[aiTab];
  const activeVoiceInfo = VOICE_PROVIDERS.find((p) => p.id === voiceTab)!;
  const activeVoiceMeta = metas[voiceTab];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <header className="space-y-1 pb-4 border-b border-zinc-800/80">
        <h1 className="font-display text-2xl font-bold text-white tracking-tight">Configurações</h1>
        <p className="text-sm text-zinc-400">
          Modelos de IA, vozes, orbe, microfone, permissões, wake word e conta em uma única tela.
        </p>
      </header>

      {/* 1. AI PROVIDER & MODELS */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">Provedor de IA e Modelos</h2>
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
                aiTab === p.id ? 'bg-red-600 text-white' : 'bg-[#17171A] text-zinc-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl border border-zinc-800/80 bg-[#08080A] px-3.5 py-2.5">
          <div className="space-y-0.5">
            <p className="text-zinc-300">
              Ativo no chat e voz:{' '}
              <strong className="text-white">{settings.selectedAiProvider}</strong> /{' '}
              <span className="font-mono text-red-300">{settings.selectedAiModel}</span>
            </p>
            <p className="text-[11px] text-zinc-500">
              Status do provedor selecionado:{' '}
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
            Configure sua própria chave de API do provedor <strong>{activeAiInfo.label}</strong> (clique em{' '}
            <strong>GET API KEY</strong> acima, gere a chave no site oficial, cole abaixo, clique em{' '}
            <strong>Salvar</strong> e depois em <strong>Testar conexão</strong>). O TROPA AI Desktop não inclui chave privada embutida nem plano hospedado ilimitado.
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
          <p className={`text-xs inline-flex items-center gap-1.5 ${aiFeedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
            {aiFeedback.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
            <span>{aiFeedback.text}</span>
          </p>
        )}

        <div className="pt-2 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Modelo padrão: {settings.selectedAiProvider}/{settings.selectedAiModel}</span>
            <button type="button" onClick={() => void fetchModels(aiTab)} className="hover:text-white">
              <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <select
            value={settings.selectedAiProvider === aiTab ? settings.selectedAiModel : ''}
            onChange={(e) => {
              if (!e.target.value) return;
              onChangeSettings({
                ...settings,
                selectedAiProvider: aiTab,
                selectedAiModel: e.target.value,
              });
            }}
            className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
          >
            <option value="">
              {loadingModels ? 'Carregando modelos...' : models.length ? 'Selecione um modelo' : 'Verifique a chave para listar modelos'}
            </option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} {m.isFree ? '(Gratuito)' : ''}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* 2. VOICE PROVIDER & SELECTION */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">Provedor de Voz e Biblioteca</h2>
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
                voiceTab === p.id ? 'bg-red-600 text-white' : 'bg-[#17171A] text-zinc-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-400">
            Status:{' '}
            <span className={activeVoiceMeta?.status === 'connected' ? 'text-emerald-400' : activeVoiceMeta?.status === 'error' ? 'text-red-400' : 'text-zinc-300'}>
              {activeVoiceMeta?.status === 'connected' ? 'Conectado' : activeVoiceMeta?.status === 'error' ? 'Erro' : activeVoiceMeta?.configured ? 'Não verificado' : 'Desconectado'}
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
          <p className={`text-xs inline-flex items-center gap-1.5 ${voiceFeedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
            {voiceFeedback.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
            <span>{voiceFeedback.text}</span>
          </p>
        )}

        <div className="pt-2 space-y-2.5">
          <p className="text-xs text-zinc-400">
            Voz em uso: <span className="text-white font-medium">{settings.selectedVoiceName}</span> ({settings.selectedVoiceProvider})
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
                  settings.selectedVoiceProvider === v.provider && settings.selectedVoiceId === v.id;
                return (
                  <div
                    key={v.id}
                    className={`rounded-xl border p-3 flex flex-col gap-2 ${
                      selected ? 'border-red-600 bg-red-950/25' : 'border-zinc-800 bg-[#050505]'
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
                          onChangeSettings({
                            ...settings,
                            selectedVoiceProvider: v.provider,
                            selectedVoiceId: v.id,
                            selectedVoiceName: v.name,
                          })
                        }
                        className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                          selected ? 'bg-red-900/60 text-red-200' : 'bg-red-600 hover:bg-red-500 text-white'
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

      {/* 3. ORBE DE IA (NO HUMAN AVATAR) */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Orbe de Energia Vermelho</h2>
        <p className="text-xs text-zinc-400">
          O Live Call utiliza um orbe energético vermelho que reage em tempo real às frequências da sua voz e da fala do TROPA.
        </p>
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <label className="text-xs text-zinc-300 space-y-1 flex-1">
            <span className="block text-zinc-400">Nome exibido</span>
            <input
              type="text"
              value={settings.avatar.displayName}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  avatar: { ...settings.avatar, displayName: e.target.value.slice(0, 24) },
                })
              }
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-red-600"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-5 text-xs text-zinc-300 pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.lowRamMode}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  lowRamMode: e.target.checked,
                })
              }
            />
            Modo econômico (8 GB RAM)
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.avatar.stayOnTop}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  avatar: { ...settings.avatar, stayOnTop: e.target.checked },
                })
              }
            />
            Janela flutuante sempre visível
          </label>
        </div>
      </section>

      {/* 3.5. PERMISSION MANAGER */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-white">Permissões do Sistema</h2>
            <p className="text-xs text-zinc-400">
              Gerencie o que o TROPA pode acessar. Permissões do Windows e UAC nunca são contornados.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void queryNativeMicrophoneStatus().then(setNativeMicStatus)}
              className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3 h-3" />
              <span>
                Mic OS:{' '}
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
                className="px-3 py-1.5 rounded-lg border border-red-900/70 hover:bg-red-950/40 text-[11px] text-red-300"
              >
                Privacidade Windows
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-zinc-800/80 border border-zinc-800/80 rounded-xl overflow-hidden bg-[#060607]">
          {PERMISSION_CATALOG.map((meta) => {
            const entry = permissions[meta.capability];
            const decision = entry?.decision || 'ask';
            return (
              <div
                key={meta.capability}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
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
                      onClick={() =>
                        void onRequestPermission(meta.capability, meta.description)
                      }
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

        {/* Persistent Authorized Folders (Windows Electron) */}
        <div className="pt-3 border-t border-zinc-800/80 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Pastas Autorizadas no Windows</h3>
              <p className="text-[11px] text-zinc-400">
                Por padrão o TROPA usa apenas o workspace isolado. Adicione pastas extras se desejar acesso direto.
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
            <p className="text-[11px] text-zinc-500">
              A seleção nativa de pastas do Windows está disponível no aplicativo instalado (TROPA AI .EXE).
            </p>
          ) : authorizedFolders.length === 0 ? (
            <p className="text-[11px] text-zinc-500">Nenhuma pasta extra autorizada.</p>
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
                      const next = await window.tropaDesktop?.removeAuthorizedFolder?.(folder.path);
                      if (Array.isArray(next)) onAuthorizedFoldersChange(next);
                      onAuditLog('Pasta revogada', folder.path, 'security');
                    }}
                    className="text-red-400 hover:text-red-300 shrink-0 text-[11px]"
                  >
                    Remover
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 4. MICROPHONE & WAKE WORD */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">Microfone e Wake Word</h2>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.wakeWord.enabled}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  wakeWord: { ...settings.wakeWord, enabled: e.target.checked },
                })
              }
            />
            Ativar “Tropa”
          </label>
        </div>

        <p className="text-xs text-zinc-400">
          Ao ouvir “{settings.wakeWord.phrase}”, o assistente restaura o app e responde “{settings.wakeWord.greetingText}”. Um indicador fica visível sempre que a escuta estiver ligada.
        </p>

        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={settings.selectedMicDeviceId}
            onChange={(e) => onChangeSettings({ ...settings, selectedMicDeviceId: e.target.value })}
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
            Listar microfones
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
            <div className="h-full bg-red-500 transition-all duration-75" style={{ width: `${micLevel}%` }} />
          </div>
        )}
      </section>

      {/* 5. DESKTOP AUTOMATION & BACKGROUND */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Automação Desktop e Segundo Plano (Windows)</h2>
        <div className="space-y-3 text-xs text-zinc-300">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span>Manter em segundo plano na bandeja do Windows ao fechar a janela</span>
            <input
              type="checkbox"
              checked={desktopPrefs.minimizeToTray}
              onChange={(e) => void handleUpdateDesktopPref('minimizeToTray', e.target.checked)}
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span>Iniciar minimizado</span>
            <input
              type="checkbox"
              checked={desktopPrefs.startMinimized}
              onChange={(e) => void handleUpdateDesktopPref('startMinimized', e.target.checked)}
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span>Iniciar automaticamente com o Windows (com sua permissão)</span>
            <input
              type="checkbox"
              checked={desktopPrefs.autoStartWindows}
              onChange={(e) => void handleUpdateDesktopPref('autoStartWindows', e.target.checked)}
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span>Ler respostas automaticamente com a voz selecionada</span>
            <input
              type="checkbox"
              checked={settings.autoSpeakResponses}
              onChange={(e) => onChangeSettings({ ...settings, autoSpeakResponses: e.target.checked })}
            />
          </label>
        </div>

        {window.tropaDesktop?.isDesktopApp && (
          <div className="pt-2 border-t border-zinc-800 flex justify-end">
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

      {/* 6. ACCOUNT */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Conta e Autenticação</h2>
        <div className="text-sm space-y-0.5">
          <p className="text-white font-medium">{user?.displayName || 'Usuário'}</p>
          <p className="text-xs text-zinc-400">{user?.email}</p>
          <p className={`text-xs pt-1 ${user?.emailVerified ? 'text-emerald-400' : 'text-amber-300'}`}>
            {user?.emailVerified ? 'E-mail verificado' : 'Verificação pendente'}
          </p>
        </div>

        {verifyFeedback && <p className="text-xs text-zinc-300">{verifyFeedback}</p>}

        <div className="flex flex-wrap items-center gap-3 pt-2">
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
          <p className="text-[11px] text-zinc-500 pt-1">
            Login com Google está temporariamente desativado nesta versão. O login por e-mail e senha funciona normalmente.
          </p>
        )}

        {GOOGLE_LOGIN_ENABLED && window.tropaDesktop?.isDesktopApp && (
          <details className="pt-3 mt-2 border-t border-zinc-800/80 text-xs">
            <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200 select-none">
              Opções avançadas (desenvolvedor) — Google OAuth Desktop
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

      {/* Discrete Developer Mode toggle (keeps technical Console/Vision/Gmail/Bridge hidden from normal UI) */}
      <section className="rounded-2xl border border-zinc-800/60 bg-[#0A0A0B] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-zinc-200">Modo Desenvolvedor</p>
          <p className="text-xs text-zinc-500">
            Exibe diagnósticos técnicos, ponte PowerShell/Blender MCP, visão de tela e Gmail em área separada.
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
            />
            {developerMode ? 'Ativo' : 'Oculto'}
          </label>
        </div>
      </section>
    </div>
  );
}
