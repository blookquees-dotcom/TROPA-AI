import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Mic,
  MicOff,
  Eye,
  EyeOff,
  Camera,
  OctagonX,
  Send,
  Minimize2,
  Maximize2,
  X,
  Loader2,
  GripVertical,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { CompanionPillState, DesktopCompanionSettings } from '../types';
import { companionSounds } from '../lib/companionSounds';
import { matchFastPathIntent } from '../lib/fastPath';
import { isSpeechRecognitionSupported, startVoiceRecognition, type SpeechHandle } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';

interface TropaPillProps {
  settings: DesktopCompanionSettings;
  wakePhrase: string;
  language: 'pt-BR' | 'en-US';
  isExecutingTask: boolean;
  activeTaskLabel: string | null;
  onUpdateSettings: (patch: Partial<DesktopCompanionSettings>) => void;
  onRunCommand: (prompt: string) => Promise<string | void>;
  onStopAll: () => void;
  onCaptureScreenshot: () => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  onAnalyzeScreen: (dataUrl: string, question?: string) => Promise<{ ok: boolean; analysis?: string; error?: string }>;
  onOpenMainWindow?: () => void;
  standaloneMode?: boolean;
}

const STATE_LABELS: Record<CompanionPillState, string> = {
  idle: 'Pronto',
  activating: 'Ativando...',
  listening: 'Ouvindo...',
  thinking: 'Pensando...',
  executing: 'Executando...',
  awaiting_auth: 'Aguardando confirmação',
  done: 'Concluído',
  error: 'Erro',
};

const STATE_RING: Record<CompanionPillState, string> = {
  idle: 'border-red-900/70 shadow-[0_0_18px_rgba(220,38,38,0.28)]',
  activating: 'border-red-500 shadow-[0_0_26px_rgba(239,68,68,0.75)]',
  listening: 'border-red-400 shadow-[0_0_30px_rgba(248,113,113,0.85)]',
  thinking: 'border-amber-500/80 shadow-[0_0_24px_rgba(245,158,11,0.55)]',
  executing: 'border-red-500 shadow-[0_0_26px_rgba(220,38,38,0.75)]',
  awaiting_auth: 'border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.65)]',
  done: 'border-emerald-500/80 shadow-[0_0_22px_rgba(16,185,129,0.55)]',
  error: 'border-rose-500 shadow-[0_0_24px_rgba(244,63,94,0.7)]',
};

export function TropaPill({
  settings,
  wakePhrase,
  language,
  isExecutingTask,
  activeTaskLabel,
  onUpdateSettings,
  onRunCommand,
  onStopAll,
  onCaptureScreenshot,
  onAnalyzeScreen,
  onOpenMainWindow,
  standaloneMode = false,
}: TropaPillProps) {
  const [expanded, setExpanded] = useState(standaloneMode ? false : false);
  const [hiddenTemp, setHiddenTemp] = useState(false);
  const [pillState, setPillState] = useState<CompanionPillState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [inputText, setInputText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [capturingShot, setCapturingShot] = useState(false);
  const [lastShotUrl, setLastShotUrl] = useState<string | null>(null);
  const [visionActivePulse, setVisionActivePulse] = useState(false);
  const [pendingPower, setPendingPower] = useState<{ action: 'restart' | 'shutdown'; secondsLeft: number } | null>(null);

  const speechRef = useRef<SpeechHandle | null>(null);
  const powerTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);

  // Configure sound engine whenever sound prefs change
  useEffect(() => {
    companionSounds.configure(settings.sounds);
  }, [settings.sounds]);

  // Reflect executing task state & repeating discreet activity ticks
  useEffect(() => {
    if (isExecutingTask) {
      setPillState('executing');
      setStatusMessage(activeTaskLabel || 'Executando tarefa...');
      companionSounds.startActivityTicks();
    } else {
      companionSounds.stopActivityTicks();
      setPillState((prev) => (prev === 'executing' ? 'idle' : prev));
    }
    return () => {
      companionSounds.stopActivityTicks();
    };
  }, [activeTaskLabel, isExecutingTask]);

  const scheduleAutoCollapse = useCallback(
    (ms = 6500) => {
      if (collapseTimerRef.current !== null) window.clearTimeout(collapseTimerRef.current);
      if (!settings.autoCollapseIdle) return;
      collapseTimerRef.current = window.setTimeout(() => {
        if (!isListening && !isExecutingTask && !pendingPower) {
          setExpanded(false);
          setPillState('idle');
        }
      }, ms);
    },
    [isExecutingTask, isListening, pendingPower, settings.autoCollapseIdle]
  );

  const setStateAndSound = useCallback((next: CompanionPillState, message?: string) => {
    setPillState(next);
    if (message !== undefined) setStatusMessage(message);
    if (next !== 'idle') {
      companionSounds.playState(next);
    }
  }, []);

  const speakShort = useCallback(
    (text: string) => {
      if (!text) return;
      universalVoice.stop();
      void universalVoice.speakBrowserFallback(text, language);
    },
    [language]
  );

  const cancelPowerCountdown = useCallback(() => {
    if (powerTimerRef.current !== null) {
      window.clearInterval(powerTimerRef.current);
      powerTimerRef.current = null;
    }
    setPendingPower(null);
    setPillState('idle');
    setStatusMessage('Ação de energia cancelada.');
    void window.tropaDesktop?.systemPower?.({ action: 'abort_power', confirmedByUser: true });
    scheduleAutoCollapse(3500);
  }, [scheduleAutoCollapse]);

  const triggerPowerWithCountdown = useCallback(
    (action: 'restart' | 'shutdown') => {
      const skipConfirm =
        action === 'restart'
          ? settings.powerPrefs.skipRestartConfirmation
          : settings.powerPrefs.skipShutdownConfirmation;
      const secs = Math.min(60, Math.max(5, settings.powerPrefs.countdownSeconds || 10));

      setExpanded(true);
      setStateAndSound('awaiting_auth', action === 'restart' ? 'Reinicialização pendente' : 'Desligamento pendente');
      setPendingPower({ action, secondsLeft: secs });

      if (skipConfirm) {
        // Explicit persistent preference enabled: still displays visible countdown & instant Cancel button!
        speakShort(
          action === 'restart'
            ? `Reiniciando o Windows em ${secs} segundos. Diga pare ou clique cancelar.`
            : `Desligando o Windows em ${secs} segundos. Diga pare ou clique cancelar.`
        );
        if (powerTimerRef.current !== null) window.clearInterval(powerTimerRef.current);
        powerTimerRef.current = window.setInterval(() => {
          setPendingPower((prev) => {
            if (!prev) return null;
            if (prev.secondsLeft <= 1) {
              if (powerTimerRef.current !== null) {
                window.clearInterval(powerTimerRef.current);
                powerTimerRef.current = null;
              }
              void window.tropaDesktop?.systemPower?.({ action: prev.action, confirmedByUser: true });
              return null;
            }
            return { ...prev, secondsLeft: prev.secondsLeft - 1 };
          });
        }, 1000);
      } else {
        speakShort(
          action === 'restart'
            ? 'Confirme na barra se deseja reiniciar o Windows.'
            : 'Confirme na barra se deseja desligar o Windows.'
        );
      }
    },
    [settings.powerPrefs, setStateAndSound, speakShort]
  );

  const handleStopEverything = useCallback(() => {
    speechRef.current?.stop();
    speechRef.current = null;
    setIsListening(false);
    universalVoice.stop();
    companionSounds.stopActivityTicks();
    if (pendingPower) cancelPowerCountdown();
    onStopAll();
    setStateAndSound('idle', 'Interrompido.');
  }, [cancelPowerCountdown, onStopAll, pendingPower, setStateAndSound]);

  const executePrompt = useCallback(
    async (raw: string) => {
      const prompt = raw.trim();
      if (!prompt) return;
      setExpanded(true);
      setInputText('');

      const fast = matchFastPathIntent(prompt, wakePhrase);
      if (fast.matched) {
        if (fast.kind === 'instant_reply') {
          if (fast.action === 'stop_all') {
            handleStopEverything();
            return;
          }
          if (fast.action === 'toggle_vision_on') {
            onUpdateSettings({ ...settings, visionEnabled: true });
          } else if (fast.action === 'toggle_vision_off') {
            onUpdateSettings({ ...settings, visionEnabled: false });
          } else if (fast.action === 'mute_sounds') {
            onUpdateSettings({ ...settings, sounds: { ...settings.sounds, enabled: false } });
          } else if (fast.action === 'unmute_sounds') {
            onUpdateSettings({ ...settings, sounds: { ...settings.sounds, enabled: true } });
          } else if (fast.action === 'take_screenshot') {
            setCapturingShot(true);
            setStateAndSound('executing', 'Capturando tela...');
            const shot = await onCaptureScreenshot();
            setCapturingShot(false);
            if (shot.ok && shot.dataUrl) {
              setLastShotUrl(shot.dataUrl);
              setStateAndSound('done', 'Captura concluída!');
              speakShort('Pronto, capturei a tela.');
            } else {
              setStateAndSound('error', shot.error || 'Falha ao capturar tela.');
            }
            scheduleAutoCollapse(6000);
            return;
          }
          setStateAndSound('done', fast.reply);
          speakShort(fast.reply);
          scheduleAutoCollapse(5000);
          return;
        }

        if (fast.kind === 'quick_desktop_action') {
          if (fast.needsPowerCheck) {
            triggerPowerWithCountdown(fast.needsPowerCheck);
            return;
          }
          setStateAndSound('executing', fast.reply);
          if (fast.desktopAction === 'launch_app' && window.tropaDesktop?.launchApp) {
            const res = await window.tropaDesktop.launchApp(fast.target);
            if (res.ok) {
              setStateAndSound('done', fast.reply);
              speakShort(fast.reply);
            } else {
              const errMsg = res.error || `Não foi possível abrir ${fast.target}.`;
              setStateAndSound('error', errMsg);
              speakShort(errMsg);
            }
            scheduleAutoCollapse(5500);
            return;
          }
          if (fast.desktopAction === 'media_control' && window.tropaDesktop?.mediaControl) {
            const res = await window.tropaDesktop.mediaControl(fast.target);
            setStateAndSound(res.ok ? 'done' : 'error', res.ok ? fast.reply : res.error || 'Erro de mídia.');
            speakShort(res.ok ? fast.reply : 'Não consegui controlar a mídia aqui.');
            scheduleAutoCollapse(4500);
            return;
          }
          if (fast.desktopAction === 'open_browser_url' && window.tropaDesktop?.openExternalUrl) {
            const res = await window.tropaDesktop.openExternalUrl(fast.target, { external: true });
            setStateAndSound(res.ok ? 'done' : 'error', res.ok ? fast.reply : res.error || 'Erro ao abrir site.');
            scheduleAutoCollapse(4500);
            return;
          }
        }
      }

      // Complex command -> route to real unified AI agent
      setStateAndSound('thinking', 'Processando...');
      companionSounds.startActivityTicks();
      try {
        const result = await onRunCommand(prompt);
        companionSounds.stopActivityTicks();
        const shortSummary = typeof result === 'string' && result.trim() ? result.trim().slice(0, 180) : 'Tarefa concluída.';
        setStateAndSound('done', shortSummary);
        if (typeof result === 'string' && result.trim()) {
          speakShort(result.trim().slice(0, 220));
        }
      } catch (err) {
        companionSounds.stopActivityTicks();
        const msg = err instanceof Error ? err.message : 'Erro ao executar pedido.';
        setStateAndSound('error', msg);
      }
      scheduleAutoCollapse(8000);
    },
    [
      handleStopEverything,
      onCaptureScreenshot,
      onRunCommand,
      onUpdateSettings,
      scheduleAutoCollapse,
      setStateAndSound,
      settings,
      speakShort,
      triggerPowerWithCountdown,
      wakePhrase,
    ]
  );

  const toggleMic = useCallback(() => {
    if (isListening) {
      speechRef.current?.stop();
      speechRef.current = null;
      setIsListening(false);
      setPillState('idle');
      return;
    }
    universalVoice.stop();
    if (!isSpeechRecognitionSupported()) {
      setExpanded(true);
      setStateAndSound('error', 'Reconhecimento de voz não suportado neste ambiente.');
      return;
    }
    setExpanded(true);
    setStateAndSound('activating', 'Ativando microfone...');
    const handle = startVoiceRecognition({
      language,
      onTranscript: (text) => {
        setInputText(text);
        setStatusMessage(`“${text}”`);
      },
      onEnd: () => {
        setIsListening(false);
      },
      onError: (msg) => {
        setIsListening(false);
        setStateAndSound('error', msg);
      },
    });
    if (handle) {
      speechRef.current = handle;
      setIsListening(true);
      setStateAndSound('listening', 'Pode falar...');
    }
  }, [isListening, language, setStateAndSound]);

  // Submit voice transcript automatically when stopped after capturing speech
  const prevListeningRef = useRef(false);
  useEffect(() => {
    if (prevListeningRef.current && !isListening && inputText.trim().length > 1) {
      void executePrompt(inputText);
    }
    prevListeningRef.current = isListening;
  }, [executePrompt, inputText, isListening]);

  // Toggle Eye (Vision) with visible active indicator
  const toggleVision = useCallback(async () => {
    const next = !settings.visionEnabled;
    onUpdateSettings({ visionEnabled: next });
    setExpanded(true);
    if (!next) {
      setStateAndSound('idle', 'Visão pausada.');
      scheduleAutoCollapse(3000);
      return;
    }
    setVisionActivePulse(true);
    setStateAndSound('executing', 'Olhos ativos — analisando tela...');
    const shot = await onCaptureScreenshot();
    if (!shot.ok || !shot.dataUrl) {
      setVisionActivePulse(false);
      setStateAndSound('error', shot.error || 'Permissão de captura necessária.');
      return;
    }
    setLastShotUrl(shot.dataUrl);
    const analysis = await onAnalyzeScreen(
      shot.dataUrl,
      'Descreva objetivamente o que está visível na tela agora, janelas abertas e qualquer erro aparente.'
    );
    setVisionActivePulse(false);
    if (analysis.ok && analysis.analysis) {
      setStateAndSound('done', analysis.analysis.slice(0, 180));
    } else {
      setStateAndSound('error', analysis.error || 'Não foi possível analisar a imagem.');
    }
    scheduleAutoCollapse(10000);
  }, [onAnalyzeScreen, onCaptureScreenshot, onUpdateSettings, scheduleAutoCollapse, setStateAndSound, settings.visionEnabled]);

  const handleCameraClick = useCallback(async () => {
    setExpanded(true);
    setCapturingShot(true);
    setStateAndSound('executing', 'Capturando tela...');
    const shot = await onCaptureScreenshot();
    setCapturingShot(false);
    if (shot.ok && shot.dataUrl) {
      setLastShotUrl(shot.dataUrl);
      setStateAndSound('done', 'Screenshot capturado! Pronto para analisar ou enviar ao Chat.');
    } else {
      setStateAndSound('error', shot.error || 'Não foi possível capturar a tela.');
    }
  }, [onCaptureScreenshot, setStateAndSound]);

  // Dragging handler (works in both in-app preview & standalone pill window)
  const onPointerDownDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement)?.closest('button, input, a')) return;
    const rect = pillRef.current?.getBoundingClientRect();
    const origX = settings.positionX ?? (rect ? rect.left : window.innerWidth / 2 - 140);
    const origY = settings.positionY ?? (rect ? rect.top : 14);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX,
      origY,
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMoveDrag = (e: React.PointerEvent) => {
    if (!dragRef.current?.active) return;
    const nx = Math.max(8, Math.min(window.innerWidth - 180, dragRef.current.origX + (e.clientX - dragRef.current.startX)));
    const ny = Math.max(6, Math.min(window.innerHeight - 54, dragRef.current.origY + (e.clientY - dragRef.current.startY)));
    if (standaloneMode && window.tropaDesktop?.movePillWindow) {
      void window.tropaDesktop.movePillWindow(Math.round(e.screenX - 120), Math.round(e.screenY - 22));
    } else {
      onUpdateSettings({ positionX: Math.round(nx), positionY: Math.round(ny) });
    }
  };

  const onPointerUpDrag = () => {
    if (dragRef.current) dragRef.current.active = false;
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    void executePrompt(inputText);
  };

  if (!settings.enabled || hiddenTemp) {
    return !standaloneMode && settings.enabled && hiddenTemp ? (
      <button
        type="button"
        onClick={() => setHiddenTemp(false)}
        title="Mostrar TROPA PILL"
        className="fixed top-2 right-4 z-[90] px-2.5 py-1 rounded-full bg-black/85 border border-red-800/80 text-[10px] font-semibold text-red-300 hover:bg-red-950/60"
      >
        TROPA PILL
      </button>
    ) : null;
  }

  const posStyle: React.CSSProperties =
    standaloneMode
      ? { opacity: settings.opacity, transform: `scale(${settings.scale})` }
      : settings.positionX !== null && settings.positionY !== null
        ? {
            left: `${settings.positionX}px`,
            top: `${settings.positionY}px`,
            opacity: settings.opacity,
            transform: `scale(${settings.scale})`,
            transformOrigin: 'top left',
          }
        : {
            left: '50%',
            top: '12px',
            opacity: settings.opacity,
            transform: `translateX(-50%) scale(${settings.scale})`,
            transformOrigin: 'top center',
          };

  const showExpanded = expanded || isListening || isExecutingTask || Boolean(pendingPower);

  return (
    <div className="fixed inset-0 z-[80] pointer-events-none select-none">
      <div
        ref={pillRef}
        onPointerDown={onPointerDownDrag}
        onPointerMove={onPointerMoveDrag}
        onPointerUp={onPointerUpDrag}
        onMouseEnter={() => {
          if (standaloneMode) window.tropaDesktop?.setPillIgnoreMouse?.(false);
        }}
        onMouseLeave={() => {
          if (standaloneMode && !showExpanded) {
            window.tropaDesktop?.setPillIgnoreMouse?.(true);
          }
        }}
        style={posStyle}
        className={`pointer-events-auto fixed rounded-2xl bg-[#070709]/92 backdrop-blur-xl border transition-all duration-200 ${STATE_RING[pillState]} ${
          showExpanded ? 'w-[340px] sm:w-[400px] p-3 space-y-2.5' : 'px-2.5 py-1.5 rounded-full'
        }`}
      >
        {/* Top Compact Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="text-zinc-600 cursor-grab active:cursor-grabbing shrink-0"
              title="Arraste para mover a TROPA PILL"
              onDoubleClick={() => onUpdateSettings({ positionX: null, positionY: null })}
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>

            {/* Mini Animated Crimson Orb */}
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title="Expandir / Recolher TROPA PILL"
              className="relative w-6 h-6 rounded-full shrink-0 flex items-center justify-center focus:outline-none"
            >
              <span
                className={`absolute inset-0 rounded-full bg-red-600/35 ${
                  pillState === 'listening' || pillState === 'executing' || pillState === 'activating'
                    ? 'animate-ping'
                    : ''
                }`}
              />
              <span className="relative w-4 h-4 rounded-full bg-[radial-gradient(circle_at_35%_35%,#fecaca,#ef4444_45%,#7f1d1d_90%)] shadow-[0_0_10px_rgba(239,68,68,0.85)]" />
            </button>

            <span className="text-[11px] font-bold tracking-wider text-white uppercase truncate">
              {showExpanded ? STATE_LABELS[pillState] : 'TROPA'}
            </span>

            {/* Visible Active Indicators (Privacy requirement) */}
            {settings.visionEnabled && (
              <span
                title="Visão da tela ativa"
                className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] shrink-0"
              />
            )}
            {isListening && (
              <span
                title="Microfone ativo"
                className="w-2 h-2 rounded-full bg-red-400 animate-pulse shadow-[0_0_8px_rgba(248,113,113,0.95)] shrink-0"
              />
            )}
          </div>

          {/* Core Action Buttons */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleMic}
              title={isListening ? 'Parar escuta' : 'Falar com TROPA'}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                isListening
                  ? 'bg-red-600 text-white shadow-[0_0_12px_rgba(239,68,68,0.8)]'
                  : 'bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleVision()}
              title={settings.visionEnabled ? 'Pausar visão (olhos)' : 'Ativar visão da tela (olhos)'}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                settings.visionEnabled
                  ? 'bg-emerald-600/80 text-white shadow-[0_0_10px_rgba(16,185,129,0.65)]'
                  : 'bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              {visionActivePulse ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : settings.visionEnabled ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleCameraClick()}
              disabled={capturingShot}
              title="Capturar screenshot da tela"
              className="w-7 h-7 rounded-full bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800 hover:text-white flex items-center justify-center transition-colors disabled:opacity-50"
            >
              {capturingShot ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
            </button>

            {(isExecutingTask || isListening || pendingPower) && (
              <button
                type="button"
                onClick={handleStopEverything}
                title="STOP — interromper imediatamente"
                className="w-7 h-7 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center"
              >
                <OctagonX className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={showExpanded ? 'Recolher' : 'Expandir'}
              className="w-6 h-6 rounded-full text-zinc-400 hover:text-white flex items-center justify-center"
            >
              {showExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {/* Expanded Body */}
        {showExpanded && (
          <div className="space-y-2.5 pt-1 border-t border-zinc-800/80">
            {/* Pending Power Countdown Warning + Cancel */}
            {pendingPower && (
              <div className="rounded-xl border border-amber-600/80 bg-amber-950/35 p-2.5 space-y-2 text-xs">
                <div className="flex items-start gap-2 text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    {pendingPower.action === 'restart' ? 'Reiniciando' : 'Desligando'} o Windows
                    {settings.powerPrefs.skipRestartConfirmation || settings.powerPrefs.skipShutdownConfirmation
                      ? ` em ${pendingPower.secondsLeft}s.`
                      : ' — aguardando sua confirmação.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!((pendingPower.action === 'restart' && settings.powerPrefs.skipRestartConfirmation) ||
                    (pendingPower.action === 'shutdown' && settings.powerPrefs.skipShutdownConfirmation)) && (
                    <button
                      type="button"
                      onClick={() => {
                        const act = pendingPower.action;
                        setPendingPower(null);
                        void window.tropaDesktop?.systemPower?.({ action: act, confirmedByUser: true });
                        setStateAndSound('done', 'Comando de energia enviado ao Windows.');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold"
                    >
                      Confirmar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelPowerCountdown}
                    className="px-2.5 py-1 rounded-lg border border-zinc-600 hover:bg-zinc-800 text-white text-[11px] font-semibold"
                  >
                    Cancelar agora
                  </button>
                </div>
              </div>
            )}

            {/* Status text */}
            {statusMessage && (
              <div className="flex items-start gap-1.5 text-[11px] text-zinc-200 leading-snug max-h-20 overflow-y-auto">
                {pillState === 'done' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                )}
                <span>{statusMessage}</span>
              </div>
            )}

            {/* Last screenshot thumbnail preview */}
            {lastShotUrl && (
              <div className="rounded-xl overflow-hidden border border-zinc-800 bg-black relative">
                <img src={lastShotUrl} alt="Última captura" className="w-full h-24 object-cover" />
                <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setStateAndSound('thinking', 'Analisando captura...');
                      const r = await onAnalyzeScreen(lastShotUrl);
                      setStateAndSound(
                        r.ok ? 'done' : 'error',
                        r.ok ? (r.analysis || '').slice(0, 180) : r.error || 'Falha na análise.'
                      );
                    }}
                    className="px-2 py-0.5 rounded bg-black/80 border border-red-700/80 text-[10px] font-medium text-white hover:bg-red-900/70"
                  >
                    Analisar
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastShotUrl(null)}
                    className="p-0.5 rounded bg-black/80 text-zinc-300 hover:text-white"
                    aria-label="Fechar prévia"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Quick command input */}
            <form onSubmit={handleFormSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder='Pergunte ou diga "Abre o Bloco de Notas"...'
                className="flex-1 bg-[#050505] border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600"
              />
              <button
                type="submit"
                disabled={!inputText.trim()}
                className="w-8 h-8 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white flex items-center justify-center shrink-0"
                title="Enviar comando"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>

            {/* Footer controls */}
            <div className="flex items-center justify-between text-[10px] text-zinc-500">
              <span>Palavra: “{wakePhrase}”</span>
              <div className="flex items-center gap-2">
                {onOpenMainWindow && (
                  <button
                    type="button"
                    onClick={onOpenMainWindow}
                    className="hover:text-white"
                  >
                    Abrir janela
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (standaloneMode) {
                      void window.tropaDesktop?.setPillVisible?.(false);
                    } else {
                      setHiddenTemp(true);
                    }
                  }}
                  className="hover:text-red-300"
                >
                  Ocultar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
