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
import { looksLikeUnifiedActionIntent } from '../lib/unifiedAgent';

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
  onExecuteVoiceTask?: (
    instruction: string,
    callHistory: Array<{ role: 'user' | 'assistant'; text: string }>
  ) => Promise<string | null>;
}

interface CallTranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

async function persistEncryptedCallEntry(params: {
  id: string;
  startedAt: string;
  endedAt?: string;
  messages: CallTranscriptTurn[];
}): Promise<void> {
  if (!params.id || params.messages.length === 0) return;
  const firstUser = params.messages.find((m) => m.role === 'user')?.text || '';
  const summary = firstUser ? firstUser.slice(0, 90) : 'Chamada de voz privada';
  try {
    await fetch('/api/live-history/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: params.id,
        startedAt: params.startedAt,
        endedAt: params.endedAt || new Date().toISOString(),
        summary,
        messages: params.messages,
      }),
    });
  } catch {
    // Non-blocking: vault may not be configured yet or backend unreachable
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler o áudio gravado.'));
    reader.readAsDataURL(blob);
  });
}

export function LiveCallStage({
  settings,
  autoStartSignal,
  bridgeConnected,
  onRequestPermission,
  onExecuteVoiceTask,
}: LiveCallStageProps) {
  const [inCall, setInCall] = useState(false);
  const [phase, setPhase] = useState<
    'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
  >('idle');
  const [micState, setMicState] = useState<LiveMicState>('muted_manual');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const audioFrameRef = useRef<AudioFrame>(ZERO_FRAME);
  const activeCallRef = useRef(false);
  const manualMuteRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isThinkingRef = useRef(false);
  const micPermGrantedRef = useRef(false);

  // When Web Speech API fails in Electron (e.g. 'network' or 'service-not-allowed'),
  // automatically switch to real MediaRecorder + VAD -> /api/voice/transcribe STT fallback.
  const useRecorderSttRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recorderActiveRef = useRef(false);
  const speechStartedDuringRecordRef = useRef(false);

  const micHandleRef = useRef<MicAnalyserHandle | null>(null);
  const recognitionRef = useRef<any>(null);
  const streamSessionRef = useRef<StreamingSpeechSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const endpointDebounceRef = useRef<number | null>(null);

  const finalBufferRef = useRef('');
  const interimBufferRef = useRef('');
  const submittingRef = useRef(false);
  const historyRef = useRef<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const callSessionRef = useRef<{
    id: string;
    startedAt: string;
    messages: CallTranscriptTurn[];
  } | null>(null);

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
      void setTray('TROPA AI — Reproduzindo áudio (Microfone pausado)');
    } else if (phase === 'transcribing') {
      void setTray('TROPA AI — Transcrevendo voz');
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

  const stopRecorderCapture = useCallback(() => {
    recorderActiveRef.current = false;
    speechStartedDuringRecordRef.current = false;
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.stop();
      } catch {
        // Ignore
      }
    }
    recorderStreamRef.current?.getTracks().forEach((t) => t.stop());
    recorderStreamRef.current = null;
    recordedChunksRef.current = [];
  }, []);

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
    stopRecorderCapture();
    if (micHandleRef.current) {
      micHandleRef.current.stop();
      micHandleRef.current = null;
    }
  }, [stopRecognition, stopRecorderCapture]);

  const beginListeningTurnRef = useRef<(clearError?: boolean) => Promise<void>>(async () => {});
  const endCallRef = useRef<() => void>(() => {});
  const stopSpeakingOnlyRef = useRef<() => void>(() => {});
  const submitPendingTranscriptRef = useRef<(forcedText?: string) => void>(() => {});

  const pauseMicForSpeech = useCallback(() => {
    stopRecognition();
    stopRecorderCapture();
    if (micHandleRef.current) {
      micHandleRef.current.setPaused(true);
    }
    setMicState(manualMuteRef.current ? 'muted_manual' : 'muted_speaking');
  }, [stopRecognition, stopRecorderCapture]);

  const speakStaticAndResume = useCallback(
    async (text: string) => {
      if (!activeCallRef.current) return;
      isSpeakingRef.current = true;
      isThinkingRef.current = false;
      pauseMicForSpeech();
      setPhase('speaking');
      setStatusNotice(null);

      let providerError: string | null = null;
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
        onError: (msg: string) => {
          providerError = msg;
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

      let hadError = false;
      if (!ok && activeCallRef.current && isSpeakingRef.current) {
        if (providerError) {
          setStatusNotice(`Voz na nuvem indisponível — usando voz local do Windows.`);
        }
        const okLocal = await universalVoice.speakBrowserFallback(text, s.language, callbacks);
        if (!okLocal && activeCallRef.current && isSpeakingRef.current) {
          hadError = true;
          setStatusError(
            providerError
              ? `Falha na voz: ${providerError}`
              : 'Não foi possível reproduzir o áudio neste dispositivo.'
          );
        }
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
        await beginListeningTurnRef.current(!hadError);
      }
    },
    [pauseMicForSpeech]
  );

  const processUtteranceStreaming = useCallback(
    async (userText: string) => {
      const clean = userText.trim();
      if (!clean || !activeCallRef.current || submittingRef.current) return;
      submittingRef.current = true;

      pauseMicForSpeech();

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      isThinkingRef.current = true;
      setPhase('thinking');
      setStatusError(null);
      setStatusNotice(null);
      audioFrameRef.current = ZERO_FRAME;

      const s = settingsRef.current;
      const priorHistory = historyRef.current.slice(-16);
      const nextHistory = [...priorHistory, { role: 'user' as const, text: clean }].slice(-16);
      historyRef.current = nextHistory;
      if (callSessionRef.current) {
        callSessionRef.current.messages.push({
          role: 'user',
          text: clean,
          timestamp: new Date().toISOString(),
        });
        void persistEncryptedCallEntry(callSessionRef.current);
      }

      if (onExecuteVoiceTask && looksLikeUnifiedActionIntent(clean)) {
        try {
          const summary = await onExecuteVoiceTask(clean, priorHistory);
          submittingRef.current = false;
          if (summary && activeCallRef.current) {
            historyRef.current = [
              ...historyRef.current.slice(-15),
              { role: 'assistant', text: summary },
            ];
            if (callSessionRef.current) {
              callSessionRef.current.messages.push({
                role: 'assistant',
                text: summary,
                timestamp: new Date().toISOString(),
              });
              void persistEncryptedCallEntry(callSessionRef.current);
            }
            await speakStaticAndResume(summary);
            return;
          }
        } catch (taskErr: any) {
          if (taskErr?.name === 'AbortError') {
            submittingRef.current = false;
            return;
          }
          setStatusError(taskErr?.message || 'Não foi possível concluir o comando.');
          submittingRef.current = false;
          isThinkingRef.current = false;
          if (activeCallRef.current && !manualMuteRef.current) {
            await beginListeningTurnRef.current(false);
          }
          return;
        }
      }

      let ttsErrorMsg: string | null = null;
      let aiErrorOccurred = false;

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
          onError: (msg) => {
            ttsErrorMsg = msg;
            setStatusNotice(`Voz: ${msg}`);
          },
        }
      );
      streamSessionRef.current = speechSession;

      let enqueuedAny = false;
      try {
        const fullReply = await streamAgentChat(
          {
            message: clean,
            aiProvider: s.liveCallAiProvider || s.selectedAiProvider,
            aiModel: s.liveCallAiModel || s.selectedAiModel,
            history: priorHistory,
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

        historyRef.current = [
          ...historyRef.current.slice(-15),
          { role: 'assistant', text: fullReply },
        ];
        if (callSessionRef.current) {
          callSessionRef.current.messages.push({
            role: 'assistant',
            text: fullReply,
            timestamp: new Date().toISOString(),
          });
          void persistEncryptedCallEntry(callSessionRef.current);
        }
        if (!enqueuedAny && fullReply.trim()) {
          isSpeakingRef.current = true;
          speechSession.enqueue(fullReply);
        }

        await speechSession.finish();

        if (ttsErrorMsg && activeCallRef.current) {
          setStatusError(ttsErrorMsg);
        }
      } catch (err: any) {
        speechSession.cancel();
        if (err?.name === 'AbortError') return;
        aiErrorOccurred = true;
        setStatusError(
          err?.message || 'Não foi possível obter resposta da IA. Verifique a chave em Configurações.'
        );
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
          // Preserve error/notice when resuming so the user always sees WHY voice/AI failed!
          await beginListeningTurnRef.current(!aiErrorOccurred && !ttsErrorMsg);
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
        stopRecorderCapture();
        micHandleRef.current?.setPaused(true);
        audioFrameRef.current = ZERO_FRAME;
        setMicState('muted_manual');
        setPhase('idle');
        return;
      }
      if (cmd === 'unmute_mic') {
        manualMuteRef.current = false;
        void beginListeningTurnRef.current(true);
        return;
      }

      void processUtteranceStreaming(text);
    },
    [processUtteranceStreaming, stopRecognition, stopRecorderCapture]
  );

  submitPendingTranscriptRef.current = (forcedText?: string) => {
    const combined = (forcedText ?? `${finalBufferRef.current} ${interimBufferRef.current}`).trim();
    if (combined) {
      handleVoiceCommandOrSubmit(combined);
    }
  };

  const transcribeRecordedAudio = useCallback(
    async (blob: Blob) => {
      if (!activeCallRef.current || manualMuteRef.current || submittingRef.current) return;
      if (blob.size < 1200) {
        await beginListeningTurnRef.current(false);
        return;
      }
      setPhase('transcribing');
      try {
        const audioDataUrl = await blobToDataUrl(blob);
        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioDataUrl,
            language: settingsRef.current.language || 'pt-BR',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatusError(
            data?.error || 'Não foi possível transcrever sua fala. Verifique a chave de IA em Configurações.'
          );
          manualMuteRef.current = true;
          setMicState('muted_manual');
          setPhase('idle');
          return;
        }
        const text = String(data?.text || '').trim();
        if (!text) {
          if (activeCallRef.current && !manualMuteRef.current) {
            await beginListeningTurnRef.current(false);
          }
          return;
        }
        handleVoiceCommandOrSubmit(text);
      } catch {
        setStatusError('Falha ao enviar o áudio para transcrição.');
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
      }
    },
    [handleVoiceCommandOrSubmit]
  );

  const startRecorderSttTurn = useCallback(async () => {
    if (
      !activeCallRef.current ||
      manualMuteRef.current ||
      isSpeakingRef.current ||
      isThinkingRef.current ||
      submittingRef.current
    ) {
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setStatusError('Gravação de voz (MediaRecorder) não suportada neste ambiente.');
      return;
    }

    stopRecorderCapture();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: settingsRef.current.selectedMicDeviceId
            ? { ideal: settingsRef.current.selectedMicDeviceId }
            : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderStreamRef.current = stream;
      recorderRef.current = recorder;
      recordedChunksRef.current = [];
      speechStartedDuringRecordRef.current = false;
      recorderActiveRef.current = true;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        const finalMime = recorder.mimeType || 'audio/webm';
        recorderStreamRef.current?.getTracks().forEach((t) => t.stop());
        recorderStreamRef.current = null;
        recorderActiveRef.current = false;
        if (!activeCallRef.current || manualMuteRef.current || isSpeakingRef.current) return;
        const blob = new Blob(chunks, { type: finalMime });
        void transcribeRecordedAudio(blob);
      };

      recorder.start(250);
      setStatusNotice('Modo de transcrição compatível com Windows ativo (fale e faça uma pausa).');
    } catch {
      setStatusError('Não foi possível iniciar a gravação do microfone para transcrição.');
      manualMuteRef.current = true;
      setMicState('muted_manual');
      setPhase('idle');
    }
  }, [stopRecorderCapture, transcribeRecordedAudio]);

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
        endpointSilenceMs: 620,
        onSpeechStart: () => {
          if (endpointDebounceRef.current !== null) {
            window.clearTimeout(endpointDebounceRef.current);
            endpointDebounceRef.current = null;
          }
          if (recorderActiveRef.current) {
            speechStartedDuringRecordRef.current = true;
          }
        },
        onSpeechEnd: () => {
          if (
            !activeCallRef.current ||
            manualMuteRef.current ||
            isSpeakingRef.current ||
            isThinkingRef.current
          ) {
            return;
          }

          if (useRecorderSttRef.current) {
            if (
              recorderActiveRef.current &&
              speechStartedDuringRecordRef.current &&
              recorderRef.current?.state === 'recording'
            ) {
              speechStartedDuringRecordRef.current = false;
              recorderRef.current.stop();
            }
            return;
          }

          const combined = `${finalBufferRef.current} ${interimBufferRef.current}`.trim();
          if (combined) {
            submitPendingTranscriptRef.current(combined);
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

    if (useRecorderSttRef.current || !isSpeechRecognitionSupported()) {
      useRecorderSttRef.current = true;
      void startRecorderSttTurn();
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

    let fatalError = false;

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
      const liveCmd = detectVoiceCommand(liveCombined);
      if (liveCmd) {
        handleVoiceCommandOrSubmit(liveCombined);
        return;
      }

      if (gotFinal && finalBufferRef.current) {
        if (endpointDebounceRef.current !== null) {
          window.clearTimeout(endpointDebounceRef.current);
        }
        endpointDebounceRef.current = window.setTimeout(() => {
          submitPendingTranscriptRef.current();
        }, 450);
      }
    };

    rec.onerror = (event: any) => {
      const code = String(event?.error || '');
      if (code === 'not-allowed') {
        fatalError = true;
        setStatusError('Permissão de microfone negada pelo sistema.');
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
      } else if (code === 'audio-capture') {
        fatalError = true;
        setStatusError('Nenhum microfone disponível ou dispositivo ocupado.');
        manualMuteRef.current = true;
        setMicState('muted_manual');
        setPhase('idle');
      } else if (code === 'network' || code === 'service-not-allowed' || code === 'language-not-supported') {
        // Electron often lacks built-in Google Web Speech credentials: switch cleanly to MediaRecorder STT
        fatalError = true;
        useRecorderSttRef.current = true;
        stopRecognition();
        void startRecorderSttTurn();
      }
    };

    rec.onend = () => {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      if (!activeCallRef.current || fatalError) return;

      const pending = `${finalBufferRef.current} ${interimBufferRef.current}`.trim();
      if (pending && !manualMuteRef.current && !isSpeakingRef.current && !submittingRef.current) {
        handleVoiceCommandOrSubmit(pending);
        return;
      }

      if (
        !manualMuteRef.current &&
        !isSpeakingRef.current &&
        !isThinkingRef.current &&
        !submittingRef.current &&
        !useRecorderSttRef.current
      ) {
        clearTimers();
        restartTimerRef.current = window.setTimeout(() => {
          startRecognitionLoop();
        }, 80);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      useRecorderSttRef.current = true;
      void startRecorderSttTurn();
    }
  }, [handleVoiceCommandOrSubmit, startRecorderSttTurn, stopRecognition]);

  const beginListeningTurn = useCallback(
    async (clearError = true) => {
      if (!activeCallRef.current || manualMuteRef.current) {
        setMicState('muted_manual');
        setPhase('idle');
        return;
      }

      finalBufferRef.current = '';
      interimBufferRef.current = '';
      if (clearError) {
        setStatusError(null);
        setStatusNotice(null);
      }
      const ok = await ensureMicAnalyserRunning();
      if (!ok || !activeCallRef.current || manualMuteRef.current) return;

      setMicState('listening');
      setPhase('listening');
      startRecognitionLoop();
    },
    [ensureMicAnalyserRunning, startRecognitionLoop]
  );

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
      void beginListeningTurn(true);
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
    if (callSessionRef.current && callSessionRef.current.messages.length > 0) {
      const finished = {
        ...callSessionRef.current,
        endedAt: new Date().toISOString(),
      };
      callSessionRef.current = null;
      void persistEncryptedCallEntry(finished);
    } else {
      callSessionRef.current = null;
    }
    streamSessionRef.current?.cancel();
    streamSessionRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    universalVoice.stop();
    stopMicCapture();
    audioFrameRef.current = ZERO_FRAME;
    setInCall(false);
    setPhase('idle');
    setMicState('muted_manual');
    setStatusError(null);
    setStatusNotice(null);
  }, [stopMicCapture]);

  endCallRef.current = handleEndCall;

  const handleStartCall = useCallback(async () => {
    setStatusError(null);
    setStatusNotice(null);
    const res = await onRequestPermission(
      'microphone',
      'O TROPA precisa acessar o microfone para iniciar o Live Call com detecção automática de fala.'
    );
    if (res === 'deny') {
      setStatusError('Microfone negado. Autorize em Configurações → Permissões para conversar.');
      return;
    }

    micPermGrantedRef.current = true;
    activeCallRef.current = true;
    manualMuteRef.current = false;
    setInCall(true);

    // Strictly isolate Live Call conversation memory from normal Chat history
    historyRef.current = [];
    callSessionRef.current = {
      id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      startedAt: new Date().toISOString(),
      messages: [],
    };
    const greeting =
      settingsRef.current.wakeWord.greetingText || 'Senhor, o que posso fazer por você?';
    await speakStaticAndResume(greeting);
  }, [onRequestPermission, speakStaticAndResume]);

  const handleToggleManualMute = useCallback(async () => {
    if (!activeCallRef.current) return;

    if (micState === 'muted_manual') {
      manualMuteRef.current = false;
      if (isSpeakingRef.current || isThinkingRef.current) {
        setMicState('muted_speaking');
      } else {
        await beginListeningTurn(true);
      }
    } else {
      manualMuteRef.current = true;
      stopRecognition();
      stopRecorderCapture();
      micHandleRef.current?.setPaused(true);
      if (!isSpeakingRef.current) {
        audioFrameRef.current = ZERO_FRAME;
        setPhase('idle');
      }
      setMicState('muted_manual');
    }
  }, [beginListeningTurn, micState, stopRecognition, stopRecorderCapture]);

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
      : phase === 'thinking' || phase === 'transcribing'
        ? 'thinking'
        : micState === 'muted_manual'
          ? 'muted'
          : 'listening';

  const statusLabel = !inCall
    ? 'Pronto'
    : phase === 'speaking'
      ? 'Reproduzindo áudio'
      : phase === 'transcribing'
        ? 'Transcrevendo'
        : phase === 'thinking'
          ? 'Processando'
          : micState === 'muted_manual'
            ? 'Silenciado'
            : 'Ouvindo';

  const micHint = !inCall
    ? null
    : micState === 'muted_manual'
      ? 'Microfone silenciado manualmente'
      : micState === 'muted_speaking'
        ? 'Microfone pausado enquanto TROPA fala (sem eco)'
        : phase === 'transcribing'
          ? 'Convertendo fala em texto...'
          : 'Microfone ouvindo';

  return (
    <div className="h-full w-full bg-transparent flex flex-col items-center justify-center px-6 py-8 gap-6 select-none">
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
                  : phase === 'thinking' || phase === 'transcribing'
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

      {/* Center real-audio-reactive AI ORB */}
      <div className="flex items-center justify-center">
        <RedAiOrb
          state={orbState}
          audioFrameRef={audioFrameRef}
          size="stage"
          lowRamMode={settings.lowRamMode}
          colorHex={settings.orb?.colorHex || '#ef4444'}
          glowIntensity={settings.orb?.glowIntensity ?? 1}
          animationSpeed={settings.orb?.animationSpeed ?? 1}
        />
      </div>

      {/* Subtle honest status / error feedback */}
      <div className="min-h-[24px] max-w-md text-center flex flex-col items-center justify-center gap-1">
        {statusError ? (
          <p role="alert" className="text-xs text-red-300 leading-relaxed">
            {statusError}
          </p>
        ) : statusNotice ? (
          <p className="text-xs text-amber-300/90 leading-relaxed">{statusNotice}</p>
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

            <button
              type="button"
              onClick={handleStopSpeaking}
              disabled={phase !== 'speaking' && phase !== 'thinking' && phase !== 'transcribing'}
              className="w-16 h-16 rounded-full flex items-center justify-center border border-red-800/80 bg-[#120708] hover:bg-red-950/70 text-red-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed transition-all"
              aria-label="Parar fala"
              title="Parar fala (Stop Speaking)"
            >
              <Square className="w-5 h-5 fill-current" />
            </button>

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
