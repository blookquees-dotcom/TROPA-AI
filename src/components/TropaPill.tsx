import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Minimize2,
  Maximize2,
  X,
  GripVertical,
  OctagonX,
  BellRing,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import type { CompanionPillState, DesktopCompanionSettings } from '../types';
import { companionSounds } from '../lib/companionSounds';
import { matchFastPathIntent } from '../lib/fastPath';
import { isSpeechRecognitionSupported, startVoiceRecognition, type SpeechHandle } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';
import { ModPanel } from './ModPanel';

export type PillVisualState = CompanionPillState | 'speaking';

interface TropaPillProps {
  settings: DesktopCompanionSettings;
  wakePhrase: string;
  language: 'pt-BR' | 'en-US';
  isExecutingTask: boolean;
  activeTaskLabel: string | null;
  activeModelMode?: 'local' | 'online';
  activeModelName?: string;
  activeModelProvider?: string;
  selectedMicDeviceId?: string;
  onUpdateSettings: (patch: Partial<DesktopCompanionSettings>) => void;
  onRunCommand: (prompt: string) => Promise<string | void>;
  onStopAll: () => void;
  onCaptureScreenshot: () => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  onAnalyzeScreen: (dataUrl: string, question?: string) => Promise<{ ok: boolean; analysis?: string; error?: string }>;
  onOpenMainWindow?: () => void;
  standaloneMode?: boolean;
}

const STATE_LABELS: Record<PillVisualState, string> = {
  idle: 'Em espera',
  activating: 'Ouvindo você...',
  listening: 'Escutando comando',
  thinking: 'Processando...',
  speaking: 'Falando...',
  executing: 'Executando tarefa',
  awaiting_auth: 'Aguardando permissão',
  done: 'Concluído',
  error: 'Erro',
};

function getRgbBorderGradient(accentColor: string, state: PillVisualState, rgbCycle: boolean): string {
  if (state === 'activating' || state === 'listening') {
    return 'conic-gradient(from 0deg, #22d3ee, #3b82f6, #a855f7, #ec4899, #22d3ee)';
  }
  if (state === 'thinking') {
    return 'conic-gradient(from 0deg, #f59e0b, #fbbf24, #ef4444, #f59e0b)';
  }
  if (state === 'speaking') {
    return `conic-gradient(from 0deg, ${accentColor}, #38bdf8, #818cf8, ${accentColor})`;
  }
  if (state === 'executing') {
    return `conic-gradient(from 0deg, ${accentColor}, #f97316, #facc15, ${accentColor})`;
  }
  if (state === 'done') {
    return 'linear-gradient(135deg, #10b981, #34d399)';
  }
  if (state === 'error') {
    return 'linear-gradient(135deg, #f43f5e, #ef4444)';
  }
  if (rgbCycle) {
    return `conic-gradient(from 0deg, ${accentColor}, #8b5cf6, #06b6d4, ${accentColor})`;
  }
  return `linear-gradient(135deg, ${accentColor}, ${accentColor})`;
}

export function TropaFaceOrb({
  state,
  accentColor = '#ef4444',
  size = 42,
}: {
  state: PillVisualState;
  accentColor?: string;
  size?: number;
}) {
  const isListening = state === 'listening' || state === 'activating';
  const isThinking = state === 'thinking';
  const isSpeaking = state === 'speaking';
  const isExecuting = state === 'executing';
  const isDone = state === 'done';
  const isError = state === 'error';

  const eyeHeight = isListening ? 7 : isThinking ? 3.5 : isDone ? 3 : 5;
  const eyeColor = isListening
    ? '#67e8f9'
    : isThinking
      ? '#fde68a'
      : isDone
        ? '#6ee7b7'
        : isError
          ? '#fda4af'
          : '#ffffff';

  const orbBg = isListening
    ? 'radial-gradient(circle at 35% 30%, #22d3ee, #1d4ed8 65%, #09090b 100%)'
    : isThinking
      ? 'radial-gradient(circle at 35% 30%, #f59e0b, #b45309 65%, #09090b 100%)'
      : isDone
        ? 'radial-gradient(circle at 35% 30%, #10b981, #047857 65%, #09090b 100%)'
        : isError
          ? 'radial-gradient(circle at 35% 30%, #f43f5e, #9f1239 65%, #09090b 100%)'
          : `radial-gradient(circle at 35% 30%, ${accentColor}, #18181b 78%, #09090b 100%)`;

  return (
    <div
      className={`relative rounded-full flex items-center justify-center shrink-0 transition-transform duration-300 ${
        isListening || isSpeaking ? 'scale-105' : isExecuting ? 'animate-pulse' : ''
      }`}
      style={{
        width: size,
        height: size,
        background: orbBg,
        boxShadow: isListening
          ? '0 0 18px rgba(34, 211, 238, 0.7)'
          : isSpeaking
            ? `0 0 18px ${accentColor}cc`
            : `0 0 12px ${accentColor}66`,
      }}
    >
      {/* Eyes + animated mouth */}
      <div className="flex flex-col items-center justify-center gap-1.5">
        <div className="flex items-center gap-2">
          <span
            className="block w-2 rounded-full transition-all duration-200"
            style={{
              height: eyeHeight,
              backgroundColor: eyeColor,
              boxShadow: `0 0 6px ${eyeColor}`,
            }}
          />
          <span
            className="block w-2 rounded-full transition-all duration-200"
            style={{
              height: eyeHeight,
              backgroundColor: eyeColor,
              boxShadow: `0 0 6px ${eyeColor}`,
            }}
          />
        </div>
        {/* Mouth */}
        <div className="flex items-center justify-center gap-0.5 h-2.5">
          {isSpeaking ? (
            <>
              <span className="w-0.5 h-2 rounded-full bg-white animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-0.5 h-2.5 rounded-full bg-white animate-bounce" style={{ animationDelay: '90ms' }} />
              <span className="w-0.5 h-2 rounded-full bg-white animate-bounce" style={{ animationDelay: '180ms' }} />
              <span className="w-0.5 h-1.5 rounded-full bg-white animate-bounce" style={{ animationDelay: '60ms' }} />
            </>
          ) : isListening ? (
            <span className="w-3 h-1.5 rounded-full bg-cyan-200/90 animate-pulse" />
          ) : isThinking ? (
            <span className="w-3.5 h-0.5 rounded-full bg-amber-200/90" />
          ) : isDone ? (
            <span className="w-3.5 h-1.5 rounded-b-full border-b-2 border-emerald-200" />
          ) : isError ? (
            <span className="w-3.5 h-1.5 rounded-t-full border-t-2 border-rose-200" />
          ) : (
            <span className="w-3 h-0.5 rounded-full bg-white/75" />
          )}
        </div>
      </div>
    </div>
  );
}

export function TropaPill({
  settings,
  wakePhrase,
  language,
  isExecutingTask,
  activeTaskLabel,
  activeModelMode = 'online',
  activeModelName,
  activeModelProvider = 'google',
  onRunCommand,
  onStopAll,
  onOpenMainWindow,
  onUpdateSettings,
  standaloneMode = false,
}: TropaPillProps) {
  const [visualState, setVisualState] = useState<PillVisualState>('idle');
  const [activeTab, setActiveTab] = useState<'ai' | 'mod'>('ai');
  const [expanded, setExpanded] = useState(false);
  const [inputText, setInputText] = useState('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isMicListening, setIsMicListening] = useState(false);
  const [activeAlarm, setActiveAlarm] = useState<{ id: string; label: string; timeHm: string } | null>(null);
  const [rgbAngle, setRgbAngle] = useState(0);

  const micHandleRef = useRef<SpeechHandle | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ active: boolean; offsetX: number; offsetY: number }>({
    active: false,
    offsetX: 0,
    offsetY: 0,
  });

  const accentColor = settings.accentColor || '#ef4444';
  const rgbCycle = settings.rgbMode !== 'solid';
  const micAllowed = settings.micEnabled !== false;

  useEffect(() => {
    companionSounds.configure(settings.sounds);
  }, [settings.sounds]);

  // Smooth RGB border rotation when active or rgb_cycle mode enabled
  useEffect(() => {
    const activeGlow =
      visualState === 'activating' ||
      visualState === 'listening' ||
      visualState === 'thinking' ||
      visualState === 'speaking' ||
      visualState === 'executing';
    if (!rgbCycle && !activeGlow) return;
    const speed = activeGlow ? 8 : 2;
    const id = window.setInterval(() => {
      setRgbAngle((a) => (a + speed) % 360);
    }, 60);
    return () => window.clearInterval(id);
  }, [rgbCycle, visualState]);

  // Dynamically resize standalone Electron pill window so shadows/glow/panels NEVER clip
  useEffect(() => {
    if (!standaloneMode || !window.tropaDesktop?.resizePillWindow) return;
    if (activeTab === 'mod') {
      void window.tropaDesktop.resizePillWindow(860, 620);
      void window.tropaDesktop.setPillIgnoreMouse?.(false);
    } else if (activeAlarm) {
      void window.tropaDesktop.resizePillWindow(392, 186);
    } else if (expanded) {
      void window.tropaDesktop.resizePillWindow(392, 320);
    } else {
      void window.tropaDesktop.resizePillWindow(360, 128);
    }
  }, [standaloneMode, expanded, activeAlarm, activeTab]);

  useEffect(() => {
    if (isExecutingTask) {
      setVisualState('executing');
      if (activeTaskLabel) setStatusMessage(activeTaskLabel);
      companionSounds.startActivityTicks();
    } else {
      companionSounds.stopActivityTicks();
      setVisualState((prev) => (prev === 'executing' ? 'idle' : prev));
    }
  }, [isExecutingTask, activeTaskLabel]);

  const scheduleIdleReset = useCallback((ms = 4200) => {
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => {
      setVisualState('idle');
      setStatusMessage('');
    }, ms);
  }, []);

  const executePrompt = useCallback(
    async (raw: string) => {
      const prompt = raw.trim();
      if (!prompt) return;
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      setInputText('');
      setVisualState('thinking');
      setStatusMessage(prompt.slice(0, 48));
      companionSounds.playState('thinking');

      try {
        const fast = matchFastPathIntent(prompt);
        let spokenReply = '';
        if (fast.matched && fast.kind === 'instant_reply' && fast.action === 'stop_all') {
          onStopAll();
          spokenReply = fast.reply || 'Ações interrompidas.';
        } else {
          const reply = await onRunCommand(prompt);
          spokenReply = typeof reply === 'string' && reply.trim() ? reply.trim() : 'Pronto.';
        }

        const cleanReply = spokenReply.replace(/```[\s\S]*?```/g, ' ').replace(/[*_#`]/g, '').trim();
        setStatusMessage(cleanReply.slice(0, 96));
        setVisualState('speaking');
        companionSounds.playState('done');

        // Speak response in background and sync mouth animation
        if (cleanReply) {
          try {
            await universalVoice.speakBrowserFallback(cleanReply.slice(0, 240), language, {
              onStart: () => setVisualState('speaking'),
              onEnd: () => setVisualState('done'),
            });
          } catch {
            // Ignore TTS errors cleanly
          }
        }
        setVisualState('done');
        scheduleIdleReset(3600);
      } catch (err: any) {
        setVisualState('error');
        setStatusMessage(err?.message || 'Erro ao executar comando.');
        companionSounds.playState('error');
        scheduleIdleReset(5000);
      }
    },
    [onRunCommand, onStopAll, scheduleIdleReset]
  );

  const stopMicCapture = useCallback(() => {
    if (micHandleRef.current) {
      try {
        micHandleRef.current.stop();
      } catch {
        // Ignore
      }
      micHandleRef.current = null;
    }
    setIsMicListening(false);
  }, []);

  const startSingleVoiceCommand = useCallback(
    (sourceLabel?: string) => {
      if (!micAllowed) {
        setVisualState('error');
        setStatusMessage('Microfone desativado nas configurações do painel.');
        scheduleIdleReset(3500);
        return;
      }
      if (!isSpeechRecognitionSupported()) {
        setVisualState('error');
        setStatusMessage('Reconhecimento de voz não suportado neste ambiente.');
        scheduleIdleReset(3500);
        return;
      }
      stopMicCapture();
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      setVisualState('listening');
      setStatusMessage(sourceLabel || `Diga seu comando (${wakePhrase})...`);
      setIsMicListening(true);
      companionSounds.playState('activating');

      micHandleRef.current = startVoiceRecognition({
        language,
        onTranscript: (text: string, isFinal: boolean) => {
          setStatusMessage(text.slice(0, 64));
          if (isFinal) {
            stopMicCapture();
            if (text.trim()) {
              void executePrompt(text.trim());
            } else {
              setVisualState('idle');
              setStatusMessage('');
            }
          }
        },
        onError: (msg: string) => {
          stopMicCapture();
          setVisualState('error');
          setStatusMessage(msg || 'Não consegui ouvir o microfone.');
          scheduleIdleReset(3500);
        },
        onEnd: () => {
          setIsMicListening(false);
        },
      });
    },
    [executePrompt, language, micAllowed, scheduleIdleReset, stopMicCapture, wakePhrase]
  );

  // Listen to background wake word ("Tropa") from main window or Electron IPC
  useEffect(() => {
    const onWake = () => {
      setVisualState('activating');
      setStatusMessage('Estou ouvindo...');
      if (micAllowed) {
        startSingleVoiceCommand('Estou ouvindo...');
      } else {
        setExpanded(true);
        scheduleIdleReset(4500);
      }
    };

    const offIpc = window.tropaDesktop?.onPillWake?.(onWake);
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('tropa_pill_channel');
      bc.onmessage = (evt) => {
        if (evt.data?.type === 'pill_wake') onWake();
        if (evt.data?.type === 'pill_settings' && evt.data?.patch && typeof evt.data.patch === 'object') {
          onUpdateSettings(evt.data.patch as Partial<DesktopCompanionSettings>);
        }
      };
    } catch {
      // Ignore if BroadcastChannel unsupported
    }

    return () => {
      offIpc?.();
      bc?.close();
    };
  }, [micAllowed, onUpdateSettings, scheduleIdleReset, startSingleVoiceCommand]);

  // Listen to real persistent alarms ringing from Electron main process
  useEffect(() => {
    const offAlarm = window.tropaDesktop?.onAlarmFired?.((alarm) => {
      setActiveAlarm({
        id: String(alarm?.id || 'alarm'),
        label: String(alarm?.label || 'Alarme TROPA AI'),
        timeHm: String(alarm?.timeHm || ''),
      });
      setVisualState('speaking');
      setStatusMessage(`Alarme: ${alarm?.label || 'TROPA AI'}`);
      companionSounds.playAlarmChime(3);
    });
    return () => offAlarm?.();
  }, []);

  useEffect(() => {
    return () => {
      stopMicCapture();
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, [stopMicCapture]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executePrompt(inputText);
  };

  const handlePointerDownDrag = (e: React.PointerEvent) => {
    if (!standaloneMode || !window.tropaDesktop?.movePillWindow) return;
    dragRef.current = {
      active: true,
      offsetX: e.clientX,
      offsetY: e.clientY,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMoveDrag = (e: React.PointerEvent) => {
    if (!dragRef.current.active || !standaloneMode || !window.tropaDesktop?.movePillWindow) return;
    void window.tropaDesktop.movePillWindow(
      Math.round(e.screenX - dragRef.current.offsetX),
      Math.round(e.screenY - dragRef.current.offsetY)
    );
  };

  const handlePointerUpDrag = () => {
    dragRef.current.active = false;
  };

  const borderStyle = getRgbBorderGradient(accentColor, visualState, rgbCycle);
  const rotatedBorder = borderStyle.startsWith('conic-gradient')
    ? borderStyle.replace('from 0deg', `from ${rgbAngle}deg`)
    : borderStyle;

  if (!settings.enabled && !standaloneMode) return null;

  return (
    <div
      className={`${
        standaloneMode
          ? 'w-full h-full flex items-start justify-center p-3 select-none'
          : 'fixed top-3 left-1/2 -translate-x-1/2 z-50 p-3 select-none'
      }`}
      onMouseEnter={() => {
        if (standaloneMode) void window.tropaDesktop?.setPillIgnoreMouse?.(false);
      }}
      onMouseLeave={() => {
        if (standaloneMode && activeTab === 'ai' && !expanded && !activeAlarm && !isMicListening) {
          void window.tropaDesktop?.setPillIgnoreMouse?.(true);
        }
      }}
    >
      {/* Outer RGB Glowing Border wrapper */}
      <div
        className="rounded-3xl p-[2px] transition-all duration-300"
        style={{
          background: rotatedBorder,
          boxShadow:
            visualState === 'listening' || visualState === 'activating'
              ? '0 0 24px rgba(34,211,238,0.55)'
              : visualState === 'idle'
                ? `0 0 14px ${accentColor}44`
                : `0 0 22px ${accentColor}88`,
          opacity: Math.min(1, Math.max(0.55, settings.opacity ?? 0.96)),
          width: activeTab === 'mod' ? 840 : expanded || activeAlarm ? 364 : 332,
          maxWidth: 'calc(100vw - 24px)',
        }}
      >
        <div className="rounded-[22px] bg-[#0B0B0D]/95 backdrop-blur-xl px-3 py-2.5 text-white">
          {/* Compact Main Bar */}
          <div className="flex items-center gap-2.5">
            {standaloneMode && (
              <div
                onPointerDown={handlePointerDownDrag}
                onPointerMove={handlePointerMoveDrag}
                onPointerUp={handlePointerUpDrag}
                className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-zinc-300 p-0.5 shrink-0"
                title="Arrastar painel"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </div>
            )}

            <TropaFaceOrb state={visualState} accentColor={accentColor} size={40} />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold tracking-wide text-white truncate">TROPA</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider shrink-0 ${
                    activeModelMode === 'local'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'bg-sky-500/15 text-sky-300 border border-sky-500/25'
                  }`}
                  title={activeModelName || ''}
                >
                  {activeModelMode === 'local' ? 'LOCAL' : 'ONLINE'}
                </span>
                {isMicListening && (
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping shrink-0" title="Microfone ativo" />
                )}
              </div>
              <p className="text-[11px] text-zinc-400 truncate flex items-center gap-1">
                {visualState === 'thinking' || visualState === 'executing' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
                ) : visualState === 'done' ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                ) : visualState === 'error' ? (
                  <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
                ) : null}
                <span className="truncate">{statusMessage || STATE_LABELS[visualState]}</span>
              </p>
            </div>

            {/* Dual AI / MOD Tabs + Compact controls */}
            <div className="flex items-center gap-1 shrink-0">
              <div className="flex items-center rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 mr-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('ai')}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors ${
                    activeTab === 'ai'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  AI
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('mod');
                    setExpanded(true);
                  }}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors ${
                    activeTab === 'mod'
                      ? 'text-white'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                  style={activeTab === 'mod' ? { backgroundColor: accentColor } : undefined}
                >
                  MOD
                </button>
              </div>

              <button
                type="button"
                onClick={() => (isMicListening ? stopMicCapture() : startSingleVoiceCommand())}
                disabled={!micAllowed}
                title={!micAllowed ? 'Microfone desativado' : isMicListening ? 'Parar escuta' : 'Falar comando'}
                className={`p-1.5 rounded-xl transition-colors ${
                  isMicListening
                    ? 'bg-cyan-500 text-black'
                    : micAllowed
                      ? 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200'
                      : 'bg-zinc-900/50 text-zinc-600 cursor-not-allowed'
                }`}
              >
                {micAllowed ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'mod') {
                    setActiveTab('ai');
                  } else {
                    setExpanded((v) => !v);
                  }
                }}
                title={activeTab === 'mod' ? 'Voltar para AI' : expanded ? 'Compactar' : 'Digitar comando'}
                className="p-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 transition-colors"
              >
                {expanded || activeTab === 'mod' ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>

              {standaloneMode && (
                <button
                  type="button"
                  onClick={() => void window.tropaDesktop?.setPillVisible?.(false)}
                  title="Ocultar painel (IA continua em segundo plano)"
                  className="p-1.5 rounded-xl bg-zinc-900 hover:bg-red-950/70 text-zinc-400 hover:text-red-300 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Active Alarm Alert */}
          {activeAlarm && (
            <div className="mt-2.5 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BellRing className="w-4 h-4 text-amber-300 animate-bounce shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-200 truncate">{activeAlarm.label}</p>
                  <p className="text-[10px] text-amber-300/80">{activeAlarm.timeHm}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveAlarm(null);
                  scheduleIdleReset(500);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-400 text-black text-[11px] font-bold hover:bg-amber-300 shrink-0"
              >
                Parar
              </button>
            </div>
          )}

          {/* MOD Roblox Tab */}
          {activeTab === 'mod' && (
            <div className="mt-2 pt-2 border-t border-zinc-800/80">
              <ModPanel
                accentColor={accentColor}
                language={language}
                aiProvider={activeModelProvider}
                aiModel={activeModelName}
              />
            </div>
          )}

          {/* Expanded Quick Command Area (AI tab) */}
          {activeTab === 'ai' && expanded && (
            <div className="mt-2.5 pt-2.5 border-t border-zinc-800/80 space-y-2">
              <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Digite um comando rápido..."
                  className="flex-1 min-w-0 rounded-xl bg-[#050506] border border-zinc-800 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                />
                <button
                  type="submit"
                  className="p-2 rounded-xl text-white transition-opacity hover:opacity-90 shrink-0"
                  style={{ backgroundColor: accentColor }}
                  title="Enviar"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                <span className="truncate">
                  {activeModelMode === 'local'
                    ? `Local: ${activeModelName || 'Ollama'}`
                    : `Online: ${activeModelName || 'Nuvem'}`}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isExecutingTask && (
                    <button
                      type="button"
                      onClick={onStopAll}
                      className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center gap-1"
                    >
                      <OctagonX className="w-3 h-3" />
                      Parar
                    </button>
                  )}
                  {onOpenMainWindow && (
                    <button
                      type="button"
                      onClick={onOpenMainWindow}
                      className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Abrir app
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
