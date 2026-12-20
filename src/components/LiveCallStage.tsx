import { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Mic, MicOff, Square } from 'lucide-react';
import type {
  AudioFrame,
  LiveMicState,
  OrbState,
  PermissionCapability,
  PermissionResolution,
  TropaPersistentSettings,
} from '../types';
import { RedAiOrb } from './RedAiOrb';
import { isSpeechRecognitionSupported } from '../lib/speech';
import { universalVoice, type StreamingSpeechSession } from '../lib/universalVoice';
import { startMicAnalyser, type MicAnalyserHandle } from '../lib/micAnalyser';
import { detectVoiceCommand } from '../lib/permissions';
import { streamAgentChat } from '../lib/streamingChat';
import { looksLikePcActionIntent } from '../lib/autonomousAgent';

const ZERO_FRAME: AudioFrame = { level: 0, bass: 0, mid: 0, treble: 0, bins: null };

interface LiveCallStageProps {
  settings: TropaPersistentSettings;
  autoStartSignal: number;
  bridgeConnected: boolean;
  onRequestPermission: (
    capability: PermissionCapability,
    reason: string,
    detail?: string
  ) => Promise<PermissionResolution>;
  onExecuteVoiceTask?: (instruction: string) => Promise<string | null>;
}

export function LiveCallStage({
  settings,
  autoStartSignal,
  bridgeConnected,
  onRequestPermission,
  onExecuteVoiceTask,
}: LiveCallStageProps) {
  const [inCall, setInCall] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [micState, setMicState] = useState<LiveMicState>('muted_manual');
  const [statusError, setStatusError] = useState<string | null>(null);

  const audioFrameRef = useRef<AudioFrame>(ZERO_FRAME);
  const activeCallRef = useRef(false);
  const manualMuteRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isThinkingRef = useRef(false);
  const micPermGrantedRef = useRef(false);

  const micHandleRef = useRef<MicAnalyserHandle | null>(null);
  const recognitionRef = useRef<any>(null);
  const streamSessionRef = useRef<StreamingSpeechSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const endpointDebounceRef = useRef<number | null>(null);

  // Accumulated streaming speech recognition transcript for automatic endpoint submission
  const finalBufferRef = useRef('');
  const interimBufferRef = useRef('');
  const submittingRef = useRef(false);

  const historyRef = useRef<Array<{ role: 'user' | 'assistant'; text: string }>>([]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const bridgeConnectedRef = useRef(bridgeConnected);
  bridgeConnectedRef.current = bridgeConnected;

  // Keep Windows tray tooltip synchronized with real Live Call / mic status
  useEffect(() => {
    const setTray = (window as any).tropaDesktop?.setTrayStatus;
    if (!setTray) return;
    if (!inCall) {
      void setTray('TROPA AI — Em segundo plano');
    } else if (micState === 'muted_manual') {
      void setTray('TROPA AI — Live Call (Microfone silenciado)');
    } else if (phase === 'speaking') {
      void setTray('TROPA AI — Falando (Microfone pausado)');
    } else if (phase === 'thinking') {
      void setTray('TROPA AI — Processando');
    } else {
      void setTray('TROPA AI — Ouvindo');
    }
  }, [inCall, micState, phase]);

  const clearTimers = () => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (endpointDebounceRef.current !== null) {
      window.clearTimeout(endpointDebounceRef.current);
      endpointDebounceRef.current = null;
    }
  };

  const stopRecognition = useCallback(() => {
    clearTimers();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onend = null;
        rec.onerror = null;
        rec.abort();
      } catch {
        // Ignore already stopped
      }
    }
  }, []);

  const stopMicCapture = useCallback(() => {
    stopRecognition();
    if (micHandleRef.current) {
      micHandleRef.current.stop();
      micHandleRef.current = null;
    }
  }, [stopRecognition]);

  const beginListeningTurnRef = useRef<() => Promise<void>>(async () => {});
  const endCallRef = useRef<() => void>(() => {});
  const stopSpeakingOnlyRef = useRef<() => void>(() => {});
  const submitPendingTranscriptRef = useRef<(forcedText?: string) => void>(() => {});

  const pauseMicForSpeech = useCallback(() => {
    stopRecognition();
    if (micHandleRef.current) {
      micHandleRef.current.setPaused(true);
    }
    setMicState(manualMuteRef.current ? 'muted_manual' : 'muted_speaking');
  }, [stopRecognition]);

  /**
   * Plays a fixed phrase (such as greeting or autonomous task summary) through the selected voice
   * provider while mic capture is strictly paused, then restores listening unless manually muted.
   */
  const speakStaticAndResume = useCallback(
    async (text: string) => {
      if (!activeCallRef.current) return;
      isSpeakingRef.current = true;
      isThinkingRef.current = false;
      pauseMicForSpeech();
      setPhase('speaking');
      setStatusError(null);

      const s = settingsRef.current;
      const callbacks = {
        onStart: () => {
          if (activeCallRef.current) {
            isSpeakingRef.current = true;
            setPhase('speaking');
          }
        },
        onAudioFrame: (frame: AudioFrame) => {
          if (isSpeakingRef.current) audioFrameRef.current = frame;
        },
        onEnd: () => {
          audioFrameRef.current = ZERO_FRAME;
        },
      };

      const ok = await universalVoice.speakWithProvider(
        {
          provider: s.selectedVoiceProvider,
          voiceId: s.selectedVoiceId,
          text,
          language: s.language,
        },
        callbacks
      );

      if (!ok && activeCallRef.current && isSpeakingRef.current) {
        await universalVoice.speakBrowserFallback(text, s.language, callbacks);
      }

      const stillActive = activeCallRef.current;
      const cancelled = !isSpeakingRef.current;
      isSpeakingRef.current = false;
      audioFrameRef.current = ZERO_FRAME;

      if (!stillActive || cancelled) return;
      if (manualMuteRef.current) {
        setMicState('muted_manual');
        setPhase('idle');
      } else {
        await beginListeningTurnRef.current();
      }
    },
    [pauseMicForSpeech]
  );

  /**
   * Ultra-low-latency streaming turn:
   * Streams LLM deltas via SSE -> enqueues each sentence immediately into the TTS pipeline ->
   * plays the FIRST audio segment as soon as ready while subsequent sentences prefetch ->
   * auto-restores mic when playback ends (respecting manual mute).
   */
  const processUtteranceStreaming = useCallback(
    async (userText: string) => {
      const clean = userText.trim();
      if (!clean || !activeCallRef.current || submittingRef.current) return;
      submittingRef.current = true;

      // Immediately pause microphone capture to eliminate feedback loops
      pauseMicForSpeech();

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      isThinkingRef.current = true;
      setPhase('thinking');
      setStatusError(null);
      audioFrameRef.current = ZERO_FRAME;

      const s = settingsRef.current;
      const nextHistory = [...historyRef.current.slice(-8), { role: 'user' as const, text: clean }];
      historyRef.current = nextHistory;

      // Route real PC automation requests directly to the autonomous execution loop when bridge is connected
      if (
        bridgeConnectedRef.current &&
        onExecuteVoiceTask &&
        looksLikePcActionIntent(clean)
      ) {
        try {
          const summary = await onExecuteVoiceTask(clean);
          submittingRef.current = false;
          if (summary && activeCallRef.current) {
            historyRef.current = [...historyRef.current.slice(-10), { role: 'assistant', text: summary }];
            await speakStaticAndResume(summary);
            return;
          }
        } catch {
          // Fall through to streaming reply if task routing fails
        }
      }

      const speechSession = universalVoice.createStreamingSession(
        {
          provider: s.selectedVoiceProvider,
          voiceId: s.selectedVoiceId,
          language: s.language,
        },
        {
          onStart: () => {
            if (!activeCallRef.current) return;
            isThinkingRef.current = false;
            isSpeakingRef.current = true;
            setPhase('speaking');
          },
          onAudioFrame: (frame) => {
            if (isSpeakingRef.current) audioFrameRef.current = frame;
          },
          onEnd: () => {
            audioFrameRef.current = ZERO_FRAME;
          },
        }
      );
      streamSessionRef.current = speechSession;

      let enqueuedAny = false;
      try {
        const fullReply = await streamAgentChat(
          {
            message: clean,
            aiProvider: s.selectedAiProvider,
            aiModel: s.selectedAiModel,
            history: nextHistory,
            language: s.language,
            signal: controller.signal,
          },
          {
            onSentence: (sentence) => {
              if (!activeCallRef.current || controller.signal.aborted) return;
              enqueuedAny = true;
              isSpeakingRef.current = true;
              speechSession.enqueue(sentence);
            },
          }
        );

        if (!activeCallRef.current || controller.signal.aborted) {
          speechSession.cancel();
          return;
        }

        historyRef.current = [...historyRef.current.slice(-10), { role: 'assistant', text: fullReply }];
        if (!enqueuedAny && fullReply.trim()) {
          isSpeakingRef.current = true;
          speechSession.enqueue(fullReply);
        }

        // Wait until the entire queued speech finishes playing
        await speechSession.finish();
      } catch (err: any) {
        speechSession.cancel();
        if (err?.name === 'AbortError') return;
        setStatusError(err?.message || 'Não foi possível responder agora.');
      } finally {
        if (streamSessionRef.current === speechSession) streamSessionRef.current = null;
        if (abortRef.current === controller) abortRef.current = null;
        const wasStopped = controller.signal.aborted || !activeCallRef.current;
        isSpeakingRef.current = false;
        isThinkingRef.current = false;
        submittingRef.current = false;
        audioFrameRef.current = ZERO_FRAME;

        if (wasStopped) return;
        if (manualMuteRef.current) {
          setMicState('muted_manual');
          setPhase('idle');
        } else {
          await beginListeningTurnRef.current();
        }
      }
    },
    [onExecuteVoiceTask, pauseMicForSpeech, speakStaticAndResume]
  );

  const handleVoiceCommandOrSubmit = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text || !activeCallRef.current || submittingRef.current) return;

      finalBufferRef.current = '';
      interimBufferRef.current = '';
      clearTimers();

      const cmd = detectVoiceCommand(text);
      if (cmd === 'end_call') {
        endCallRef.current();
        return;
      }
      if (cmd === 'stop_speaking') {
        stopSpeakingOnlyRef.current();
        return;
      }
      if (cmd === 'mute_mic') {
        manualMuteRef.current = true;
        stopRecognition();
        micHandleRef.current?.setPaused(true);
        audioFrameRef.current = ZERO_FRAME;
        setMicState('muted_manual');
        setPhase('idle');
        return;
      }
      if (cmd === 'unmute_mic') {
        manualMuteRef.current = false;
        void beginListeningTurnRef.current();
        return;
      }

      void processUtteranceStreaming(text);
    },
    [processUtteranceStreaming, stopRecognition]
  );

  submitPendingTranscriptRef.current = (forcedText?: string) => {
    const combined = (forcedText ?? `${finalBufferRef.current} ${interimBufferRef.current}`).trim();
    if (combined) {
      handleVoiceCommandOrSubmit(combined);
    }
  };

  const ensureMicAnalyserRunning = useCallback(async (): Promise<boolean> => {
    if (!micPermGrantedRef.current) {
      const resolution = await onRequestPermission(
        'microphone',
        'O TROPA precisa acessar o microfone para ouvir sua voz com detecção automática de fala no Live Call.'
      );
      if (resolution === 'deny') {
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
        setStatusError('Acesso ao microfone negado.');
        return false;
      }
      micPermGrantedRef.current = true;
    }

    if (micHandleRef.current) {
      micHandleRef.current.setPaused(false);
      return true;
    }

    const handle = await startMicAnalyser({
      deviceId: settingsRef.current.selectedMicDeviceId || undefined,
      onFrame: (frame) => {
        if (
          activeCallRef.current &&
          !isSpeakingRef.current &&
          !isThinkingRef.current &&
          !manualMuteRef.current
        ) {
          audioFrameRef.current = frame;
        }
      },
      vad: {
        endpointSilenceMs: 1050,
        onSpeechStart: () => {
          // Cancel any premature endpoint debounce while user is still speaking
          if (endpointDebounceRef.current !== null) {
            window.clearTimeout(endpointDebounceRef.current);
            endpointDebounceRef.current = null;
          }
        },
        onSpeechEnd: () => {
          // Automatic speech endpoint submission (no Send button required!)
          if (
            activeCallRef.current &&
            !manualMuteRef.current &&
            !isSpeakingRef.current &&
            !isThinkingRef.current
          ) {
            const combined = `${finalBufferRef.current} ${interimBufferRef.current}`.trim();
            if (combined) {
              submitPendingTranscriptRef.current(combined);
            }
          }
        },
      },
      onError: (msg) => {
        setStatusError(msg);
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
      },
    });

    if (!handle) return false;
    micHandleRef.current = handle;
    return true;
  }, [onRequestPermission]);

  const startRecognitionLoop = useCallback(() => {
    if (
      !activeCallRef.current ||
      manualMuteRef.current ||
      isSpeakingRef.current ||
      isThinkingRef.current ||
      submittingRef.current
    ) {
      return;
    }
    if (!isSpeechRecognitionSupported()) {
      setStatusError('Reconhecimento de voz não suportado neste navegador.');
      return;
    }

    stopRecognition();
    const RecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new RecognitionCtor();
    rec.lang = settingsRef.current.language || 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event: any) => {
      if (
        !activeCallRef.current ||
        manualMuteRef.current ||
        isSpeakingRef.current ||
        submittingRef.current
      ) {
        return;
      }

      let interim = '';
      let gotFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = String(event.results[i][0]?.transcript || '');
        if (event.results[i].isFinal) {
          finalBufferRef.current = `${finalBufferRef.current} ${chunk}`.trim();
          gotFinal = true;
        } else {
          interim += ` ${chunk}`;
        }
      }
      interimBufferRef.current = interim.trim();

      const liveCombined = `${finalBufferRef.current} ${interimBufferRef.current}`.trim();

      // Immediate voice commands fire without waiting for silence endpoint
      const liveCmd = detectVoiceCommand(liveCombined);
      if (liveCmd) {
        handleVoiceCommandOrSubmit(liveCombined);
        return;
      }

      // Secondary endpoint debounce in case browser fires final cleanly after pause
      if (gotFinal && finalBufferRef.current) {
        if (endpointDebounceRef.current !== null) {
          window.clearTimeout(endpointDebounceRef.current);
        }
        endpointDebounceRef.current = window.setTimeout(() => {
          submitPendingTranscriptRef.current();
        }, 780);
      }
    };

    rec.onerror = (event: any) => {
      if (event?.error === 'not-allowed') {
        setStatusError('Permissão de microfone negada pelo sistema.');
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
      }
    };

    rec.onend = () => {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      if (!activeCallRef.current) return;

      const pending = `${finalBufferRef.current} ${interimBufferRef.current}`.trim();
      if (pending && !manualMuteRef.current && !isSpeakingRef.current && !submittingRef.current) {
        handleVoiceCommandOrSubmit(pending);
        return;
      }

      if (
        !manualMuteRef.current &&
        !isSpeakingRef.current &&
        !isThinkingRef.current &&
        !submittingRef.current
      ) {
        clearTimers();
        restartTimerRef.current = window.setTimeout(() => {
          startRecognitionLoop();
        }, 160);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      // Ignore concurrent start
    }
  }, [handleVoiceCommandOrSubmit, stopRecognition]);

  const beginListeningTurn = useCallback(async () => {
    if (!activeCallRef.current || manualMuteRef.current) {
      setMicState('muted_manual');
      setPhase('idle');
      return;
    }

    finalBufferRef.current = '';
    interimBufferRef.current = '';
    setStatusError(null);
    const ok = await ensureMicAnalyserRunning();
    if (!ok || !activeCallRef.current || manualMuteRef.current) return;

    setMicState('listening');
    setPhase('listening');
    startRecognitionLoop();
  }, [ensureMicAnalyserRunning, startRecognitionLoop]);

  beginListeningTurnRef.current = beginListeningTurn;

  const handleStopSpeaking = useCallback(() => {
    isSpeakingRef.current = false;
    isThinkingRef.current = false;
    submittingRef.current = false;
    streamSessionRef.current?.cancel();
    streamSessionRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    universalVoice.stop();
    audioFrameRef.current = ZERO_FRAME;

    if (!activeCallRef.current) {
      setPhase('idle');
      return;
    }

    if (manualMuteRef.current) {
      setMicState('muted_manual');
      setPhase('idle');
    } else {
      void beginListeningTurn();
    }
  }, [beginListeningTurn]);

  stopSpeakingOnlyRef.current = handleStopSpeaking;

  const handleEndCall = useCallback(() => {
    activeCallRef.current = false;
    isSpeakingRef.current = false;
    isThinkingRef.current = false;
    submittingRef.current = false;
    manualMuteRef.current = false;
    finalBufferRef.current = '';
    interimBufferRef.current = '';
    streamSessionRef.current?.cancel();
    streamSessionRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    universalVoice.stop();
    stopMicCapture();
    audioFrameRef.current = ZERO_FRAME;
    historyRef.current = [];
    setInCall(false);
    setPhase('idle');
    setMicState('muted_manual');
    setStatusError(null);
  }, [stopMicCapture]);

  endCallRef.current = handleEndCall;

  const handleStartCall = useCallback(async () => {
    setStatusError(null);
    const res = await onRequestPermission(
      'microphone',
      'O TROPA precisa acessar o microfone para iniciar o Live Call com detecção automática de fala.'
    );
    if (res === 'deny') {
      setStatusError('Microfone negado. Autorize em Settings > Permissões para conversar.');
      return;
    }

    micPermGrantedRef.current = true;
    activeCallRef.current = true;
    manualMuteRef.current = false;
    setInCall(true);

    const greeting = settingsRef.current.wakeWord.greetingText || 'Senhor, o que posso fazer por você?';
    historyRef.current = [{ role: 'assistant', text: greeting }];
    await speakStaticAndResume(greeting);
  }, [onRequestPermission, speakStaticAndResume]);

  const handleToggleManualMute = useCallback(async () => {
    if (!activeCallRef.current) return;

    if (micState === 'muted_manual') {
      manualMuteRef.current = false;
      if (isSpeakingRef.current || isThinkingRef.current) {
        setMicState('muted_speaking');
      } else {
        await beginListeningTurn();
      }
    } else {
      manualMuteRef.current = true;
      stopRecognition();
      micHandleRef.current?.setPaused(true);
      if (!isSpeakingRef.current) {
        audioFrameRef.current = ZERO_FRAME;
        setPhase('idle');
      }
      setMicState('muted_manual');
    }
  }, [beginListeningTurn, micState, stopRecognition]);

  useEffect(() => {
    if (autoStartSignal > 0 && !activeCallRef.current) {
      void handleStartCall();
    }
  }, [autoStartSignal, handleStartCall]);

  useEffect(() => {
    return () => {
      activeCallRef.current = false;
      isSpeakingRef.current = false;
      isThinkingRef.current = false;
      submittingRef.current = false;
      streamSessionRef.current?.cancel();
      abortRef.current?.abort();
      universalVoice.stop();
      stopMicCapture();
      audioFrameRef.current = ZERO_FRAME;
    };
  }, [stopMicCapture]);

  const orbState: OrbState = !inCall
    ? 'idle'
    : phase === 'speaking'
      ? 'speaking'
      : phase === 'thinking'
        ? 'thinking'
        : micState === 'muted_manual'
          ? 'muted'
          : 'listening';

  const statusLabel = !inCall
    ? 'Pronto'
    : phase === 'speaking'
      ? 'Speaking'
      : phase === 'thinking'
        ? 'Thinking'
        : micState === 'muted_manual'
          ? 'Muted'
          : 'Listening';

  const micHint = !inCall
    ? null
    : micState === 'muted_manual'
      ? 'Microfone silenciado manualmente'
      : micState === 'muted_speaking'
        ? 'Microfone pausado enquanto TROPA fala'
        : 'Microfone ouvindo';

  return (
    <div className="h-full w-full bg-[#000000] flex flex-col items-center justify-center px-6 py-8 gap-6 select-none">
      {/* Assistant name & minimal state */}
      <div className="text-center space-y-1.5">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[0.2em] text-white uppercase">
          {settings.avatar.displayName || 'TROPA'}
        </h1>
        <div className="flex items-center justify-center gap-2">
          <span
            className={`w-2 h-2 rounded-full transition-colors ${
              !inCall
                ? 'bg-red-900'
                : phase === 'speaking'
                  ? 'bg-orange-400 shadow-[0_0_10px_#fb923c]'
                  : phase === 'thinking'
                    ? 'bg-red-400 animate-pulse'
                    : micState === 'muted_manual'
                      ? 'bg-zinc-600'
                      : 'bg-red-500 shadow-[0_0_10px_#ef4444]'
            }`}
          />
          <span className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-300">
            {statusLabel}
          </span>
        </div>
      </div>

      {/* Center real-audio-reactive RED AI ORB */}
      <div className="flex items-center justify-center">
        <RedAiOrb
          state={orbState}
          audioFrameRef={audioFrameRef}
          size="stage"
          lowRamMode={settings.lowRamMode}
        />
      </div>

      {/* Subtle mic state line */}
      <div className="min-h-[20px] flex items-center justify-center">
        {statusError ? (
          <p role="alert" className="text-xs text-red-400">
            {statusError}
          </p>
        ) : micHint ? (
          <p className="text-xs text-zinc-500">{micHint}</p>
        ) : null}
      </div>

      {/* Controls ONLY: Mic Mute, Stop Speaking, End Call (or Start Call) */}
      <div className="flex items-center justify-center gap-5 pt-1">
        {!inCall ? (
          <button
            type="button"
            onClick={() => void handleStartCall()}
            className="w-20 h-20 rounded-full bg-red-600 hover:bg-red-500 text-white shadow-[0_0_48px_rgba(220,38,38,0.48)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
            aria-label="Iniciar chamada"
            title="Iniciar chamada"
          >
            <Phone className="w-8 h-8" />
          </button>
        ) : (
          <>
            {/* Microphone mute / unmute button */}
            <button
              type="button"
              onClick={() => void handleToggleManualMute()}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all border ${
                micState === 'muted_manual'
                  ? 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-white'
                  : micState === 'muted_speaking'
                    ? 'bg-red-950/40 border-red-900/70 text-red-300/80 hover:border-red-600'
                    : 'bg-white border-white text-black shadow-[0_0_28px_rgba(255,255,255,0.22)] hover:scale-105'
              }`}
              aria-label={micState === 'muted_manual' ? 'Ativar microfone' : 'Silenciar microfone'}
              title={
                micState === 'muted_manual'
                  ? 'Ativar microfone'
                  : micState === 'muted_speaking'
                    ? 'Silenciar manualmente (não reativa após a fala)'
                    : 'Silenciar microfone'
              }
            >
              {micState === 'listening' ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
            </button>

            {/* Stop Speaking button */}
            <button
              type="button"
              onClick={handleStopSpeaking}
              disabled={phase !== 'speaking' && phase !== 'thinking'}
              className="w-16 h-16 rounded-full flex items-center justify-center border border-red-800/80 bg-[#120708] hover:bg-red-950/70 text-red-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed transition-all"
              aria-label="Parar fala"
              title="Parar fala (Stop Speaking)"
            >
              <Square className="w-5 h-5 fill-current" />
            </button>

            {/* Large Red Hang-Up / End Call button */}
            <button
              type="button"
              onClick={handleEndCall}
              className="w-20 h-20 rounded-full bg-red-600 hover:bg-red-500 text-white shadow-[0_0_44px_rgba(220,38,38,0.48)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
              aria-label="Encerrar chamada"
              title="Encerrar chamada"
            >
              <PhoneOff className="w-8 h-8" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
