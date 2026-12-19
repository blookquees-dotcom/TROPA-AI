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
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AiModelOption,
  AiProviderId,
  AvatarPresetId,
  ProviderId,
  ProviderStatusInfo,
  SettingsSection,
  TropaPersistentSettings,
  VoiceOption,
  VoiceProviderId,
} from '../types';
import { AVATAR_PRESETS } from '../lib/settings';
import { universalVoice } from '../lib/universalVoice';
import { HumanAvatarView } from './HumanAvatarView';
import { resendVerificationEmail } from '../lib/auth';

interface SettingsDashboardProps {
  user: User | null;
  hasGmailToken: boolean;
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onConnectGmail: () => void;
  onLogout: () => void;
  onOpenBridge: () => void;
  onOpenLiveCall: () => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

const VOICE_PROVIDERS: Array<{
  id: VoiceProviderId;
  label: string;
  keyUrl: string;
  description: string;
}> = [
  {
    id: 'elevenlabs',
    label: 'ElevenLabs',
    keyUrl: 'https://elevenlabs.io/app/settings/api-keys',
    description: 'Vozes neurais realistas com streaming de baixa latência (Flash v2.5). Sujeito aos limites do seu plano.',
  },
  {
    id: 'cartesia',
    label: 'Cartesia',
    keyUrl: 'https://play.cartesia.ai/keys',
    description: 'Síntese ultra rápida Sonic 2 em 24 kHz WAV. Respeita a cota real da sua conta.',
  },
  {
    id: 'google',
    label: 'Google AI / Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    description: 'Vozes Gemini 3.8 Flash Lite TTS via API oficial. Funciona com a chave do servidor ou chave própria.',
  },
  {
    id: 'openai_tts',
    label: 'OpenAI TTS',
    keyUrl: 'https://platform.openai.com/api-keys',
    description: 'Vozes adicionais OpenAI (alloy, onyx, nova, shimmer) via tts-1.',
  },
];

const AI_PROVIDERS: Array<{
  id: AiProviderId;
  label: string;
  keyUrl: string;
  description: string;
}> = [
  {
    id: 'google',
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    description: 'Planejamento multimodal, visão de tela e raciocínio profundo (thinking_level high).',
  },
  {
    id: 'openai',
    label: 'OpenAI / ChatGPT',
    keyUrl: 'https://platform.openai.com/api-keys',
    description: 'Integra modelos GPT/o-series diretamente usando a lista real da sua conta.',
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    keyUrl: 'https://console.x.ai/',
    description: 'Integra modelos Grok reais retornados pela API oficial xAI.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    description: 'Gateway compatível com dezenas de modelos; exibe como gratuitos apenas modelos com custo zero real.',
  },
];

const SECTION_TABS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'voice', label: 'Provedores de Voz' },
  { id: 'models', label: 'Modelos de IA' },
  { id: 'avatar', label: 'Avatar Humano' },
  { id: 'wakeword', label: 'Wake Word' },
  { id: 'microphone', label: 'Microfone' },
  { id: 'automation', label: 'Automação PC' },
  { id: 'account', label: 'Conta' },
  { id: 'general', label: 'Geral' },
];

export function SettingsDashboard({
  user,
  hasGmailToken,
  settings,
  onChangeSettings,
  onConnectGmail,
  onLogout,
  onOpenBridge,
  onOpenLiveCall,
  onAuditLog,
}: SettingsDashboardProps) {
  const [section, setSection] = useState<SettingsSection>('voice');
  const [voiceTab, setVoiceTab] = useState<VoiceProviderId>('elevenlabs');
  const [aiTab, setAiTab] = useState<AiProviderId>('google');

  const [providerMetas, setProviderMetas] = useState<Record<string, ProviderStatusInfo>>({});
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busyProvider, setBusyProvider] = useState(false);
  const [providerFeedback, setProviderFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [voiceFilterGender, setVoiceFilterGender] = useState<'all' | 'male' | 'female'>('all');
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const [models, setModels] = useState<AiModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Microphone diagnostics
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number | null>(null);

  // Verification email feedback
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);

  const loadProviderMetas = useCallback(async () => {
    try {
      const res = await fetch('/api/providers');
      const data = await res.json();
      if (data?.providers) setProviderMetas(data.providers);
    } catch {
      // Ignore network hiccup
    }
  }, []);

  useEffect(() => {
    void loadProviderMetas();
  }, [loadProviderMetas]);

  const fetchVoices = useCallback(async (provider: VoiceProviderId) => {
    setLoadingVoices(true);
    setVoices([]);
    try {
      const res = await fetch(`/api/providers/${provider}/voices`);
      const data = await res.json();
      if (!res.ok) {
        setVoices([]);
        return;
      }
      setVoices(Array.isArray(data.voices) ? data.voices : []);
    } finally {
      setLoadingVoices(false);
    }
  }, []);

  const fetchModels = useCallback(async (provider: AiProviderId) => {
    setLoadingModels(true);
    setModels([]);
    try {
      const res = await fetch(`/api/providers/${provider}/models`);
      const data = await res.json();
      if (!res.ok) {
        setModels([]);
        return;
      }
      setModels(Array.isArray(data.models) ? data.models : []);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    setKeyInput('');
    setShowKey(false);
    setProviderFeedback(null);
    if (section === 'voice') {
      void fetchVoices(voiceTab);
    }
  }, [section, voiceTab, fetchVoices]);

  useEffect(() => {
    setKeyInput('');
    setShowKey(false);
    setProviderFeedback(null);
    if (section === 'models') {
      void fetchModels(aiTab);
    }
  }, [section, aiTab, fetchModels]);

  const handleSaveKey = async (provider: ProviderId) => {
    if (!keyInput.trim()) return;
    setBusyProvider(true);
    setProviderFeedback(null);
    try {
      const res = await fetch(`/api/providers/${provider}/key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: keyInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Falha ao salvar chave.');
      setKeyInput('');
      setShowKey(false);
      await loadProviderMetas();
      setProviderFeedback({
        kind: 'success',
        text: 'Chave salva no cofre criptografado do servidor. Clique em VERIFY API KEY para validar.',
      });
      onAuditLog(`Chave salva (${provider})`, 'Armazenada com criptografia no servidor.', 'security');
    } catch (err: any) {
      setProviderFeedback({ kind: 'error', text: err?.message || 'Erro ao salvar chave.' });
    } finally {
      setBusyProvider(false);
    }
  };

  const handleRemoveKey = async (provider: ProviderId) => {
    setBusyProvider(true);
    setProviderFeedback(null);
    try {
      await fetch(`/api/providers/${provider}/key`, { method: 'DELETE' });
      await loadProviderMetas();
      if (section === 'voice') setVoices([]);
      if (section === 'models') setModels([]);
      setProviderFeedback({ kind: 'success', text: 'Chave removida com segurança.' });
      onAuditLog(`Chave removida (${provider})`, 'Removida do cofre do servidor.', 'security');
    } finally {
      setBusyProvider(false);
    }
  };

  const handleVerifyProvider = async (provider: ProviderId, mode: 'voice' | 'model') => {
    setBusyProvider(true);
    setProviderFeedback(null);
    try {
      const res = await fetch(`/api/providers/${provider}/verify`, { method: 'POST' });
      const data = await res.json();
      await loadProviderMetas();
      if (!res.ok || !data.ok) {
        setProviderFeedback({
          kind: 'error',
          text: data?.message || 'A verificação falhou. Confira sua chave e permissões.',
        });
        onAuditLog(`Verificação falhou (${provider})`, data?.message || 'Erro', 'warning');
        return;
      }
      setProviderFeedback({ kind: 'success', text: data.message });
      onAuditLog(`Provedor verificado (${provider})`, data.message, 'success');
      if (mode === 'voice') await fetchVoices(provider as VoiceProviderId);
      if (mode === 'model') await fetchModels(provider as AiProviderId);
    } catch (err: any) {
      setProviderFeedback({ kind: 'error', text: err?.message || 'Erro ao verificar.' });
    } finally {
      setBusyProvider(false);
    }
  };

  const handlePreviewVoice = async (voice: VoiceOption) => {
    setPreviewingId(voice.id);
    setProviderFeedback(null);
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
          setProviderFeedback({ kind: 'error', text: msg });
        },
      }
    );
  };

  const handleSelectVoice = (voice: VoiceOption) => {
    onChangeSettings({
      ...settings,
      selectedVoiceProvider: voice.provider,
      selectedVoiceId: voice.id,
      selectedVoiceName: voice.name,
    });
    setProviderFeedback({
      kind: 'success',
      text: `Voz selecionada: ${voice.name} (${voice.provider}). Ela funcionará com qualquer modelo de IA ativo.`,
    });
    onAuditLog('Voz ativa alterada', `${voice.name} (${voice.provider})`, 'info');
  };

  const handleListMicrophones = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      const all = await navigator.mediaDevices.enumerateDevices();
      setMics(all.filter((d) => d.kind === 'audioinput'));
    } catch {
      setProviderFeedback({ kind: 'error', text: 'Permissão de microfone negada pelo navegador.' });
    }
  };

  const stopMicTest = () => {
    if (micRafRef.current !== null) cancelAnimationFrame(micRafRef.current);
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setTestingMic(false);
    setMicLevel(0);
  };

  const handleToggleMicTest = async () => {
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
      setProviderFeedback({ kind: 'error', text: 'Não foi possível acessar o microfone.' });
    }
  };

  useEffect(() => () => stopMicTest(), []);

  const currentVoiceMeta = providerMetas[voiceTab];
  const currentVoiceProviderInfo = VOICE_PROVIDERS.find((v) => v.id === voiceTab)!;
  const currentAiMeta = providerMetas[aiTab];
  const currentAiProviderInfo = AI_PROVIDERS.find((a) => a.id === aiTab)!;

  const filteredVoices = voices.filter((v) => {
    if (voiceFilterGender === 'all') return true;
    return v.gender === voiceFilterGender;
  });

  const renderProviderKeyCard = (
    providerId: ProviderId,
    label: string,
    keyUrl: string,
    description: string,
    meta: ProviderStatusInfo | undefined,
    mode: 'voice' | 'model'
  ) => (
    <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-50">{label}</h2>
            <span
              className={`text-xs font-medium inline-flex items-center gap-1 ${
                meta?.status === 'connected'
                  ? 'text-emerald-400'
                  : meta?.status === 'error'
                    ? 'text-rose-400'
                    : 'text-slate-400'
              }`}
            >
              {meta?.status === 'connected' ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : meta?.status === 'error' ? (
                <XCircle className="w-3.5 h-3.5" />
              ) : null}
              <span>
                {meta?.status === 'connected'
                  ? 'Conectado'
                  : meta?.status === 'error'
                    ? 'Erro'
                    : meta?.configured
                      ? 'Não verificado'
                      : 'Desconectado'}
              </span>
            </span>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">{description}</p>
        </div>

        <a
          href={keyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="px-3 py-2 rounded-lg border border-slate-700 hover:border-sky-500/70 text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <span>GET API KEY</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      {meta?.configured && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-[#070B10] border border-slate-800 text-xs">
          <span className="font-mono text-slate-300">Chave salva: {meta.maskedKey}</span>
          {!meta.usesServerDefault && (
            <button
              type="button"
              onClick={() => void handleRemoveKey(providerId)}
              disabled={busyProvider}
              className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remover chave</span>
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <input
            type={showKey ? 'text' : 'password'}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder={`Cole sua nova chave de API ${label}`}
            autoComplete="off"
            className="w-full bg-[#070B10] border border-slate-800 rounded-lg pl-3 pr-10 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
            aria-label={showKey ? 'Ocultar chave' : 'Mostrar chave'}
          >
            {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleSaveKey(providerId)}
          disabled={busyProvider || keyInput.trim().length < 8}
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-slate-100 whitespace-nowrap"
        >
          Salvar chave
        </button>

        <button
          type="button"
          onClick={() => void handleVerifyProvider(providerId, mode)}
          disabled={busyProvider || !meta?.configured}
          className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-semibold text-slate-950 whitespace-nowrap"
        >
          VERIFY API KEY
        </button>
      </div>

      {providerFeedback && (
        <p
          role="status"
          className={`text-xs px-3 py-2 rounded-lg border ${
            providerFeedback.kind === 'success'
              ? 'bg-emerald-950/35 border-emerald-900/60 text-emerald-200'
              : 'bg-rose-950/35 border-rose-900/60 text-rose-200'
          }`}
        >
          {providerFeedback.text}
        </p>
      )}
    </div>
  );

  return (
    <div className="max-w-[1120px] mx-auto px-5 sm:px-8 py-6 space-y-6">
      <div className="pb-4 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">
            Configurações do TROPA AI
          </h1>
          <p className="text-xs text-slate-400">
            Separe o provedor de inteligência do provedor de voz. Preferências ficam salvas após reiniciar.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenLiveCall}
          className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold whitespace-nowrap self-start sm:self-auto"
        >
          Abrir Live Call
        </button>
      </div>

      {/* Section tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {SECTION_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              section === t.id
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. VOICE PROVIDERS + VOICE LIBRARY */}
      {section === 'voice' && (
        <div className="space-y-5">
          <div className="flex items-center gap-1 p-1 bg-[#0A1017] border border-slate-800 rounded-lg w-fit overflow-x-auto max-w-full">
            {VOICE_PROVIDERS.map((vp) => (
              <button
                key={vp.id}
                type="button"
                onClick={() => setVoiceTab(vp.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  voiceTab === vp.id ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {vp.label}
              </button>
            ))}
          </div>

          {renderProviderKeyCard(
            currentVoiceProviderInfo.id,
            currentVoiceProviderInfo.label,
            currentVoiceProviderInfo.keyUrl,
            currentVoiceProviderInfo.description,
            currentVoiceMeta,
            'voice'
          )}

          {/* Voice Gallery */}
          <div className="rounded-xl border border-slate-800 bg-[#0A1017] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Biblioteca de vozes</h3>
                <p className="text-xs text-slate-400">
                  Ativa agora: {settings.selectedVoiceName} ({settings.selectedVoiceProvider})
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-[#070B10] border border-slate-800 rounded-lg">
                  {(['all', 'male', 'female'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setVoiceFilterGender(g)}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                        voiceFilterGender === g ? 'bg-slate-800 text-slate-50' : 'text-slate-400'
                      }`}
                    >
                      {g === 'all' ? 'Todas' : g === 'male' ? 'Masculinas' : 'Femininas'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void fetchVoices(voiceTab)}
                  disabled={loadingVoices}
                  className="p-2 rounded-lg border border-slate-800 text-slate-300 hover:text-slate-50"
                  title="Recarregar vozes"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingVoices ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {loadingVoices ? (
              <p className="text-xs text-slate-400 py-6 text-center">Carregando vozes reais do provedor...</p>
            ) : filteredVoices.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Salve e verifique uma chave de API válida para listar as vozes disponíveis neste provedor.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredVoices.map((voice) => {
                  const selected =
                    settings.selectedVoiceProvider === voice.provider &&
                    settings.selectedVoiceId === voice.id;
                  return (
                    <div
                      key={voice.id}
                      className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                        selected
                          ? 'border-sky-500/80 bg-sky-950/20'
                          : 'border-slate-800 bg-[#0D131C]'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold text-slate-100 truncate">{voice.name}</h4>
                          {selected && (
                            <span className="text-[11px] font-medium text-sky-300 shrink-0">
                              Selecionada
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          {voice.provider} · {voice.language} · {voice.accent}
                        </p>
                        <p className="text-xs text-slate-400 line-clamp-2">{voice.description}</p>
                        <p className="text-[11px] text-slate-500">{voice.tier}</p>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                        <button
                          type="button"
                          onClick={() => void handlePreviewVoice(voice)}
                          disabled={previewingId === voice.id}
                          className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>{previewingId === voice.id ? 'Tocando...' : 'Preview'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectVoice(voice)}
                          className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                            selected
                              ? 'bg-sky-500/20 text-sky-200'
                              : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                          }`}
                        >
                          {selected ? 'Em uso' : 'USE THIS VOICE'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. AI MODEL PROVIDERS */}
      {section === 'models' && (
        <div className="space-y-5">
          <div className="flex items-center gap-1 p-1 bg-[#0A1017] border border-slate-800 rounded-lg w-fit overflow-x-auto max-w-full">
            {AI_PROVIDERS.map((ap) => (
              <button
                key={ap.id}
                type="button"
                onClick={() => setAiTab(ap.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  aiTab === ap.id ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ap.label}
              </button>
            ))}
          </div>

          {renderProviderKeyCard(
            currentAiProviderInfo.id,
            currentAiProviderInfo.label,
            currentAiProviderInfo.keyUrl,
            currentAiProviderInfo.description,
            currentAiMeta,
            'model'
          )}

          <div className="rounded-xl border border-slate-800 bg-[#0A1017] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Modelos disponíveis</h3>
                <p className="text-xs text-slate-400">
                  Modelo padrão ativo: {settings.selectedAiProvider}/{settings.selectedAiModel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchModels(aiTab)}
                className="p-2 rounded-lg border border-slate-800 text-slate-300 hover:text-slate-50"
                title="Atualizar modelos"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {loadingModels ? (
              <p className="text-xs text-slate-400 py-5 text-center">Consultando modelos no provedor...</p>
            ) : models.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                Verifique a chave deste provedor para carregar os modelos disponíveis na conta.
              </p>
            ) : (
              <div className="divide-y divide-slate-800/80 max-h-[380px] overflow-y-auto">
                {models.map((m) => {
                  const active =
                    settings.selectedAiProvider === m.provider && settings.selectedAiModel === m.id;
                  return (
                    <div key={m.id} className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-100 truncate">
                          {m.name} {m.isFree ? '· Gratuito' : ''}
                        </p>
                        <p className="text-xs text-slate-400 truncate">{m.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeSettings({
                            ...settings,
                            selectedAiProvider: m.provider,
                            selectedAiModel: m.id,
                          });
                          onAuditLog('Modelo de IA alterado', `${m.provider}/${m.id}`, 'info');
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                        }`}
                      >
                        {active ? 'Ativo' : 'Usar modelo'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. HUMAN AVATAR */}
      {section === 'avatar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0D131C] p-6 flex flex-col items-center justify-center">
            <HumanAvatarView settings={settings.avatar} state="speaking" lipSyncLevel={0.45} />
          </div>

          <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0A1017] p-5 space-y-5">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5" htmlFor="avatar-name">
                Nome exibido
              </label>
              <input
                id="avatar-name"
                type="text"
                value={settings.avatar.displayName}
                onChange={(e) =>
                  onChangeSettings({
                    ...settings,
                    avatar: { ...settings.avatar, displayName: e.target.value },
                  })
                }
                className="w-full max-w-xs bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs text-slate-400">Aparência do avatar</p>
              <div className="grid grid-cols-3 gap-3">
                {AVATAR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChangeSettings({
                        ...settings,
                        avatar: { ...settings.avatar, presetId: preset.id as AvatarPresetId },
                      })
                    }
                    className={`rounded-xl overflow-hidden border text-left transition-colors ${
                      settings.avatar.presetId === preset.id
                        ? 'border-sky-400 bg-sky-950/25'
                        : 'border-slate-800 bg-[#0D131C]'
                    }`}
                  >
                    <img
                      src={preset.imageUrl}
                      alt={preset.label}
                      className="w-full aspect-square object-cover"
                    />
                    <p className="px-2.5 py-2 text-xs font-medium text-slate-200 truncate">
                      {preset.label}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.avatar.enableBlinking}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      avatar: { ...settings.avatar, enableBlinking: e.target.checked },
                    })
                  }
                />
                Piscar natural
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.avatar.enableLipSync}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      avatar: { ...settings.avatar, enableLipSync: e.target.checked },
                    })
                  }
                />
                Sincronização labial
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
                Sempre visível
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 4. WAKE WORD */}
      {section === 'wakeword' && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4 max-w-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Palavra de ativação “Tropa”</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Quando ativada, o microfone escuta localmente no navegador aguardando a palavra “{settings.wakeWord.phrase}” e abre o modo conversa respondendo “{settings.wakeWord.greetingText}”. Um indicador fica sempre visível enquanto a escuta estiver ligada.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 shrink-0 cursor-pointer">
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
              {settings.wakeWord.enabled ? 'Ativada' : 'Desativada'}
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-800">
            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="wake-phrase">
                Palavra de ativação
              </label>
              <input
                id="wake-phrase"
                type="text"
                value={settings.wakeWord.phrase}
                onChange={(e) =>
                  onChangeSettings({
                    ...settings,
                    wakeWord: { ...settings.wakeWord, phrase: e.target.value.toLowerCase() },
                  })
                }
                className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="wake-greeting">
                Resposta de ativação
              </label>
              <input
                id="wake-greeting"
                type="text"
                value={settings.wakeWord.greetingText}
                onChange={(e) =>
                  onChangeSettings({
                    ...settings,
                    wakeWord: { ...settings.wakeWord, greetingText: e.target.value },
                  })
                }
                className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <p className="text-xs text-slate-400 flex items-center gap-2 pt-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>O áudio não é transmitido continuamente. A escuta só envia texto após detectar a palavra ou quando você clica em Falar.</span>
          </p>
        </div>
      )}

      {/* 5. MICROPHONE */}
      {section === 'microphone' && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4 max-w-2xl">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Microfone e permissões</h2>
              <p className="text-xs text-slate-400">
                Selecione o dispositivo de entrada e teste o nível de áudio antes de ativar voz ou wake word.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleListMicrophones()}
              className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              Detectar dispositivos
            </button>
          </div>

          <select
            value={settings.selectedMicDeviceId}
            onChange={(e) =>
              onChangeSettings({ ...settings, selectedMicDeviceId: e.target.value })
            }
            className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
          >
            <option value="">Microfone padrão do sistema</option>
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label || 'Microfone sem nome'}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => void handleToggleMicTest()}
              className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                testingMic ? 'bg-rose-600 text-white' : 'bg-sky-500 text-slate-950'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{testingMic ? 'Parar teste' : 'Testar microfone'}</span>
            </button>
            <div className="flex-1 h-2.5 rounded-full bg-[#070B10] border border-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-75"
                style={{ width: `${micLevel}%` }}
              />
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums w-10 text-right">
              {micLevel}%
            </span>
          </div>
        </div>
      )}

      {/* 6. DESKTOP AUTOMATION */}
      {section === 'automation' && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4 max-w-2xl">
          <h2 className="text-sm font-semibold text-slate-100">Automação Windows 11 x64</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            O TROPA AI preserva integralmente o sistema de controle do computador: abrir programas, navegar páginas e vídeos, ler tela quando autorizado, usar mouse/teclado, Configurações do Windows, PowerShell aprovado, arquivos e Blender MCP.
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenBridge}
              className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold"
            >
              Gerenciar Ponte Windows 11 (.EXE)
            </button>
          </div>
        </div>
      )}

      {/* 7. ACCOUNT */}
      {section === 'account' && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4 max-w-2xl">
          <h2 className="text-sm font-semibold text-slate-100">Conta e segurança</h2>
          <div className="space-y-1 text-sm">
            <p className="text-slate-100 font-medium">{user?.displayName || 'Usuário'}</p>
            <p className="text-xs text-slate-400">{user?.email}</p>
            <p className="text-xs mt-1">
              Status do e-mail:{' '}
              <span className={user?.emailVerified ? 'text-emerald-400' : 'text-amber-300'}>
                {user?.emailVerified ? 'Verificado' : 'Pendente de verificação'}
              </span>
            </p>
          </div>

          {!user?.emailVerified && (
            <button
              type="button"
              onClick={async () => {
                try {
                  await resendVerificationEmail();
                  setVerifyFeedback('E-mail de verificação reenviado com sucesso.');
                } catch (err: any) {
                  setVerifyFeedback(err?.message || 'Não foi possível reenviar.');
                }
              }}
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200"
            >
              Reenviar e-mail de verificação
            </button>
          )}
          {verifyFeedback && <p className="text-xs text-sky-300">{verifyFeedback}</p>}

          <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center gap-3">
            {!hasGmailToken && (
              <button
                type="button"
                onClick={onConnectGmail}
                className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold"
              >
                Conectar Gmail com Google
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-lg border border-rose-800 text-rose-300 hover:bg-rose-950/40 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair da conta</span>
            </button>
          </div>
        </div>
      )}

      {/* 8. GENERAL */}
      {section === 'general' && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4 max-w-2xl">
          <h2 className="text-sm font-semibold text-slate-100">Preferências gerais</h2>
          <div className="space-y-3 text-xs text-slate-200">
            <label className="flex items-center justify-between gap-4">
              <span>Idioma principal</span>
              <select
                value={settings.language}
                onChange={(e) =>
                  onChangeSettings({
                    ...settings,
                    language: e.target.value as 'pt-BR' | 'en-US',
                  })
                }
                className="bg-[#070B10] border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              >
                <option value="pt-BR">Português (Brasil)</option>
                <option value="en-US">English (US)</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <span>Ler respostas automaticamente com a voz ativa</span>
              <input
                type="checkbox"
                checked={settings.autoSpeakResponses}
                onChange={(e) =>
                  onChangeSettings({ ...settings, autoSpeakResponses: e.target.checked })
                }
              />
            </label>
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <span>Modo econômico para 8 GB de RAM</span>
              <input
                type="checkbox"
                checked={settings.lowRamMode}
                onChange={(e) =>
                  onChangeSettings({ ...settings, lowRamMode: e.target.checked })
                }
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
