import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Mic,
  MicOff,
  Minus,
  Maximize2,
  Minimize2,
  PhoneOff,
  Square,
  Pin,
} from 'lucide-react';
import type {
  AudioFrame,
  LiveMicState,
  OrbState,
  TropaPersistentSettings,
} from '../types';
import { RedAiOrb } from './RedAiOrb';
import { isSpeechRecognitionSupported } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';
import { startMicAnalyser, type MicAnalyserHandle } from '../lib/micAnalyser';
import { detectVoiceCommand } from '../lib/permissions';

const ZERO_FRAME: AudioFrame = { level: 0, bass: 0, mid: 0, treble: 0, bins: null };

interface LiveCallFloatingPanelProps {
  open: boolean;
  settings: TropaPersistentSettings;
  initialGreeting?: boolean;
  onClose: () => void;
  onToggleStayOnTop: () => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

export function LiveCallFloatingPanel({
  open,
  settings,
  initialGreeting = false,
  onClose,
  onToggleStayOnTop,
  onAuditLog,
}: LiveCallFloatingPanelProps) {
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [pos, setPos] = useState({ x: 32, y: 76 });
  const [size, setSize] = useState({ width: 320, height: 420 });

  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [micState, setMicState] = useState<LiveMicState>('muted_manual');

  const audioFrameRef = useRef<AudioFrame>(ZERO_FRAME);
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; originW: number; originH: number } | null>(null);
  const micHandleRef = useRef<MicAnalyserHandle | null>(null);
  const recRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRef = useRef(false);
  const manualMuteRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const greetedRef = useRef(false);
  const historyRef = useRef<Array<{ role: 'user' | 'assistant'; text: string }>>([]);

  const stopAll = useCallback(() => {
    activeRef.current = false;
    isSpeakingRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    universalVoice.stop();
    if (recRef.current) {
      try {
        recRef.current.onend = null;
        recRef.current.abort();
      } catch {
        // Ignore
      }
      recRef.current = null;
    }
    if (micHandleRef.current) {
      micHandleRef.current.stop();
      micHandleRef.current = null;
    }
    audioFrameRef.current = ZERO_FRAME;
    setPhase('idle');
    setMicState('muted_manual');
  }, []);

  const beginListenRef = useRef<() => Promise<void>>(async () => {});

  const speakReply = useCallback(async (text: string) => {
    if (!activeRef.current) return;
    isSpeakingRef.current = true;
    recRef.current?.abort?.();
    micHandleRef.current?.setPaused(true);
    setMicState(manualMuteRef.current ? 'muted_manual' : 'muted_speaking');
    setPhase('speaking');

    const ok = await universalVoice.speakWithProvider(
      {
        provider: settings.selectedVoiceProvider,
        voiceId: settings.selectedVoiceId,
        text,
        language: settings.language,
      },
      {
        onAudioFrame: (frame) => {
          if (isSpeakingRef.current) audioFrameRef.current = frame;
        },
        onEnd: () => {
          audioFrameRef.current = ZERO_FRAME;
        },
      }
    );

    if (!ok && activeRef.current && isSpeakingRef.current) {
      await universalVoice.speakBrowserFallback(text, settings.language, {
        onAudioFrame: (frame) => {
          if (isSpeakingRef.current) audioFrameRef.current = frame;
        },
      });
    }

    isSpeakingRef.current = false;
    audioFrameRef.current = ZERO_FRAME;
    if (!activeRef.current) return;
    if (manualMuteRef.current) {
      setMicState('muted_manual');
      setPhase('idle');
    } else {
      await beginListenRef.current();
    }
  }, [settings.language, settings.selectedVoiceId, settings.selectedVoiceProvider]);

  const askAndSpeak = useCallback(async (text: string) => {
    if (!activeRef.current) return;
    setPhase('thinking');
    micHandleRef.current?.setPaused(true);
    setMicState(manualMuteRef.current ? 'muted_manual' : 'muted_speaking');

    const controller = new AbortController();
    abortRef.current = controller;
    const priorHistory = historyRef.current.slice(-14);
    historyRef.current = [...priorHistory, { role: 'user', text }];

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          aiProvider: settings.liveCallAiProvider || settings.selectedAiProvider,
          aiModel: settings.liveCallAiModel || settings.selectedAiModel,
          history: priorHistory,
          language: settings.language,
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(String(data?.error || 'Falha ao consultar a IA.'));
      const reply = String(data.reply || '').trim();
      if (!reply) throw new Error('A IA retornou uma resposta vazia.');
      historyRef.current = [...historyRef.current.slice(-15), { role: 'assistant', text: reply }];
      await speakReply(reply);
    } catch (err) {
      if (activeRef.current && !manualMuteRef.current && !(err instanceof DOMException && err.name === 'AbortError')) {
        await speakReply('Não consegui gerar a resposta agora. Verifique a chave de API e tente novamente.');
      } else if (activeRef.current && !manualMuteRef.current) {
        await beginListenRef.current();
      } else {
        setPhase('idle');
      }
    }
  }, [settings.language, settings.liveCallAiModel, settings.liveCallAiProvider, settings.selectedAiModel, settings.selectedAiProvider, speakReply]);

  const beginListen = useCallback(async () => {
    if (!activeRef.current || manualMuteRef.current) return;
    if (!micHandleRef.current) {
      const h = await startMicAnalyser({
        deviceId: settings.selectedMicDeviceId || undefined,
        onFrame: (frame) => {
          if (activeRef.current && !isSpeakingRef.current && !manualMuteRef.current) {
            audioFrameRef.current = frame;
          }
        },
      });
      if (h) micHandleRef.current = h;
    } else {
      micHandleRef.current.setPaused(false);
    }
    setMicState('listening');
    setPhase('listening');

    if (!isSpeechRecognitionSupported()) return;
    const RecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new RecognitionCtor();
    rec.lang = settings.language || 'pt-BR';
    rec.continuous = false;
    rec.interimResults = false;
    let captured = '';
    rec.onresult = (e: any) => {
      captured = String(e.results[e.results.length - 1]?.[0]?.transcript || '').trim();
    };
    rec.onend = () => {
      if (!activeRef.current || manualMuteRef.current || isSpeakingRef.current) return;
      if (captured) {
        const cmd = detectVoiceCommand(captured);
        if (cmd === 'end_call') {
          stopAll();
          onClose();
          return;
        }
        if (cmd === 'mute_mic') {
          manualMuteRef.current = true;
          micHandleRef.current?.setPaused(true);
          setMicState('muted_manual');
          setPhase('idle');
          return;
        }
        if (cmd === 'stop_speaking') {
          universalVoice.stop();
          void beginListen();
          return;
        }
        void askAndSpeak(captured);
      }
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      // Ignore
    }
  }, [askAndSpeak, onClose, settings.language, settings.selectedMicDeviceId, stopAll]);

  beginListenRef.current = beginListen;

  useEffect(() => {
    if (!open) {
      greetedRef.current = false;
      stopAll();
      return;
    }
    activeRef.current = true;
    manualMuteRef.current = false;
    if (initialGreeting && !greetedRef.current) {
      greetedRef.current = true;
      const greeting = settings.wakeWord.greetingText || 'Senhor, o que posso fazer por você?';
      historyRef.current = [{ role: 'assistant', text: greeting }];
      void speakReply(greeting);
    }
  }, [open, initialGreeting, settings.wakeWord.greetingText, speakReply, stopAll]);

  const handleStopSpeaking = () => {
    isSpeakingRef.current = false;
    abortRef.current?.abort();
    universalVoice.stop();
    audioFrameRef.current = ZERO_FRAME;
    if (manualMuteRef.current) setPhase('idle');
    else void beginListen();
    onAuditLog('Live Call interrompida', 'Fala cancelada pelo usuário.', 'security');
  };

  const handleToggleMic = () => {
    if (micState === 'muted_manual') {
      manualMuteRef.current = false;
      if (!isSpeakingRef.current) void beginListen();
      else setMicState('muted_speaking');
    } else {
      manualMuteRef.current = true;
      recRef.current?.abort?.();
      micHandleRef.current?.setPaused(true);
      audioFrameRef.current = ZERO_FRAME;
      setMicState('muted_manual');
      if (!isSpeakingRef.current) setPhase('idle');
    }
  };

  const onHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized || (e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: pos.x, originY: pos.y };
  };
  const onHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPos({
      x: Math.max(8, Math.min(window.innerWidth - 220, dragRef.current.originX + (e.clientX - dragRef.current.startX))),
      y: Math.max(8, Math.min(window.innerHeight - 64, dragRef.current.originY + (e.clientY - dragRef.current.startY))),
    });
  };
  const onResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized || minimized) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = { startX: e.clientX, startY: e.clientY, originW: size.width, originH: size.height };
  };
  const onResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    setSize({
      width: Math.max(260, Math.min(540, resizeRef.current.originW + (e.clientX - resizeRef.current.startX))),
      height: Math.max(320, Math.min(620, resizeRef.current.originH + (e.clientY - resizeRef.current.startY))),
    });
  };

  if (!open) return null;

  const orbState: OrbState =
    phase === 'speaking'
      ? 'speaking'
      : phase === 'thinking'
        ? 'thinking'
        : micState === 'muted_manual'
          ? 'muted'
          : 'listening';

  const panelStyle = maximized
    ? { left: 16, top: 16, width: 'calc(100vw - 32px)', height: 'calc(100vh - 32px)' }
    : { left: pos.x, top: pos.y, width: size.width, height: minimized ? 'auto' : size.height };

  return (
    <section
      style={panelStyle}
      className={`fixed rounded-2xl border border-red-900/50 bg-[#000000]/95 backdrop-blur-md shadow-[0_24px_64px_rgba(0,0,0,0.92)] flex flex-col overflow-hidden ${
        settings.avatar.stayOnTop ? 'z-50' : 'z-30'
      }`}
      aria-label="TROPA Live Orb"
    >
      <div
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={() => (dragRef.current = null)}
        className="h-10 px-3.5 bg-[#09090B] border-b border-zinc-900 flex items-center justify-between gap-2 cursor-move shrink-0"
      >
        <span className="text-xs font-bold tracking-[0.16em] uppercase text-white truncate">
          {settings.avatar.displayName || 'TROPA'}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleStayOnTop}
            className={`p-1 rounded-md ${settings.avatar.stayOnTop ? 'text-red-400' : 'text-zinc-500 hover:text-white'}`}
            title="Sempre visível"
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            className="p-1 rounded-md text-zinc-500 hover:text-white"
            title="Minimizar"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMinimized(false);
              setMaximized((v) => !v);
            }}
            className="p-1 rounded-md text-zinc-500 hover:text-white"
            title={maximized ? 'Restaurar' : 'Maximizar'}
          >
            {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="flex-1 flex flex-col items-center justify-center p-4 gap-4 bg-[#000000]">
          <RedAiOrb
            state={orbState}
            audioFrameRef={audioFrameRef}
            size={maximized ? 'stage' : 'floating'}
            lowRamMode={settings.lowRamMode}
            colorHex={settings.orb?.colorHex || '#ef4444'}
            glowIntensity={settings.orb?.glowIntensity ?? 1}
            animationSpeed={settings.orb?.animationSpeed ?? 1}
          />
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
            {phase === 'speaking'
              ? 'Speaking'
              : phase === 'thinking'
                ? 'Thinking'
                : micState === 'muted_manual'
                  ? 'Muted'
                  : 'Listening'}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleToggleMic}
              className={`w-11 h-11 rounded-full flex items-center justify-center border ${
                micState === 'listening'
                  ? 'bg-white border-white text-black'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-300'
              }`}
              aria-label="Microfone"
            >
              {micState === 'listening' ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleStopSpeaking}
              disabled={phase !== 'speaking' && phase !== 'thinking'}
              className="w-11 h-11 rounded-full flex items-center justify-center border border-red-900 bg-red-950/50 text-red-200 disabled:opacity-35"
              aria-label="Parar fala"
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={() => {
                stopAll();
                onClose();
              }}
              className="w-12 h-12 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center"
              aria-label="Encerrar chamada"
            >
              <PhoneOff className="w-5 h-5" />
            </button>
          </div>
          {!maximized && (
            <div
              onPointerDown={onResizePointerDown}
              onPointerMove={onResizePointerMove}
              onPointerUp={() => (resizeRef.current = null)}
              className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize"
              aria-label="Redimensionar"
            />
          )}
        </div>
      )}
    </section>
  );
}
