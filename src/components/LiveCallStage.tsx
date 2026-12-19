import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Mic, MicOff, PictureInPicture2 } from 'lucide-react';
import type { AvatarState, TropaPersistentSettings } from '../types';
import { HumanAvatarView } from './HumanAvatarView';
import { startVoiceRecognition, type SpeechHandle } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';

interface LiveCallStageProps {
  settings: TropaPersistentSettings;
  autoStartSignal: number;
  onPopOutFloating: () => void;
}

export function LiveCallStage({
  settings,
  autoStartSignal,
  onPopOutFloating,
}: LiveCallStageProps) {
  const [inCall, setInCall] = useState(false);
  const [avatarState, setAvatarState] = useState<AvatarState>('idle');
  const [lipSyncLevel, setLipSyncLevel] = useState(0);
  const [listening, setListening] = useState(false);
  const [subtitle, setSubtitle] = useState<string>('');
  const [history, setHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const speechRef = useRef<SpeechHandle | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeCallRef = useRef(false);

  const speakText = async (text: string) => {
    setSubtitle(text);
    setNotice(null);
    await universalVoice.speakWithProvider(
      {
        provider: settings.selectedVoiceProvider,
        voiceId: settings.selectedVoiceId,
        text,
        language: settings.language,
      },
      {
        onStart: () => setAvatarState('speaking'),
        onAmplitude: (lvl) => setLipSyncLevel(lvl),
        onEnd: () => {
          setLipSyncLevel(0);
          setAvatarState('idle');
        },
        onError: () => {
          universalVoice.speakBrowserFallback(text, settings.language, {
            onStart: () => setAvatarState('speaking'),
            onAmplitude: (lvl) => setLipSyncLevel(lvl),
            onEnd: () => {
              setLipSyncLevel(0);
              setAvatarState('idle');
            },
          });
        },
      }
    );
  };

  const askAndSpeak = async (spokenText: string) => {
    const clean = spokenText.trim();
    if (!clean || !activeCallRef.current) return;

    universalVoice.stop();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const nextHistory = [...history.slice(-8), { role: 'user' as const, text: clean }];
    setHistory(nextHistory);
    setSubtitle(`“${clean}”`);
    setAvatarState('thinking');

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: clean,
          aiProvider: settings.selectedAiProvider,
          aiModel: settings.selectedAiModel,
          history: nextHistory,
          language: settings.language,
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error('Verifique sua chave de IA em Configurações.');
      }
      const reply = String(data.reply || 'Senhor, o que posso fazer por você?');
      setHistory((prev) => [...prev.slice(-10), { role: 'assistant', text: reply }]);
      await speakText(reply);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setAvatarState('idle');
      setNotice(err?.message || 'Não foi possível responder.');
    }
  };

  const startListening = () => {
    if (!activeCallRef.current) return;
    universalVoice.stop();
    speechRef.current?.stop();
    let captured = '';
    const handle = startVoiceRecognition({
      onTranscript: (text, isFinal) => {
        setSubtitle(text);
        if (isFinal) captured = text;
      },
      onEnd: () => {
        setListening(false);
        speechRef.current = null;
        if (captured.trim() && activeCallRef.current) {
          void askAndSpeak(captured);
        } else if (activeCallRef.current) {
          setAvatarState('idle');
        }
      },
      onError: (msg) => {
        setNotice(msg);
        setListening(false);
        setAvatarState('idle');
      },
    });
    if (handle) {
      speechRef.current = handle;
      setListening(true);
      setAvatarState('listening');
    }
  };

  const handleStartCall = () => {
    activeCallRef.current = true;
    setInCall(true);
    setNotice(null);
    const greeting = settings.wakeWord.greetingText || 'Senhor, o que posso fazer por você?';
    setHistory([{ role: 'assistant', text: greeting }]);
    void speakText(greeting);
  };

  const handleStopCall = () => {
    activeCallRef.current = false;
    abortRef.current?.abort();
    speechRef.current?.stop();
    universalVoice.stop();
    setListening(false);
    setLipSyncLevel(0);
    setAvatarState('idle');
    setInCall(false);
    setSubtitle('');
  };

  useEffect(() => {
    if (autoStartSignal > 0 && !activeCallRef.current) {
      handleStartCall();
    }
  }, [autoStartSignal]);

  useEffect(() => {
    return () => {
      activeCallRef.current = false;
      abortRef.current?.abort();
      speechRef.current?.stop();
      universalVoice.stop();
    };
  }, []);

  return (
    <div className="h-full flex flex-col items-center justify-center px-6 py-8 gap-8 max-w-2xl mx-auto text-center">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold text-white tracking-tight">
          {settings.avatar.displayName || 'TROPA'} Live Call
        </h1>
        <p className="text-xs text-zinc-400">
          Voz ativa: {settings.selectedVoiceName} · {settings.selectedVoiceProvider}
        </p>
      </div>

      <HumanAvatarView
        settings={settings.avatar}
        state={avatarState}
        lipSyncLevel={lipSyncLevel}
        size="stage"
      />

      <div className="min-h-[44px] max-w-lg px-4 flex items-center justify-center">
        {subtitle ? (
          <p className="text-sm text-zinc-200 leading-relaxed">{subtitle}</p>
        ) : (
          <p className="text-sm text-zinc-500">
            {inCall
              ? 'Toque no microfone para falar ou interromper.'
              : 'Inicie a chamada para conversar por voz em tempo real.'}
          </p>
        )}
      </div>

      {notice && (
        <p role="alert" className="text-xs text-red-200 bg-red-950/40 border border-red-900/70 rounded-xl px-4 py-2">
          {notice}
        </p>
      )}

      {/* Primary controls */}
      <div className="flex items-center justify-center gap-5">
        {!inCall ? (
          <button
            type="button"
            onClick={handleStartCall}
            className="w-20 h-20 rounded-full bg-red-600 hover:bg-red-500 text-white shadow-[0_0_40px_rgba(220,38,38,0.42)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
            aria-label="Iniciar chamada"
            title="Iniciar chamada"
          >
            <Phone className="w-8 h-8" />
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                if (listening) {
                  speechRef.current?.stop();
                  setListening(false);
                  setAvatarState('idle');
                } else {
                  startListening();
                }
              }}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all ${
                listening
                  ? 'bg-white text-black shadow-[0_0_30px_rgba(255,255,255,0.28)]'
                  : 'bg-[#141416] border border-zinc-700 hover:border-red-500 text-white'
              }`}
              aria-label={listening ? 'Parar microfone' : 'Falar'}
              title={listening ? 'Parar microfone' : 'Falar'}
            >
              {listening ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>

            <button
              type="button"
              onClick={handleStopCall}
              className="w-20 h-20 rounded-full bg-red-600 hover:bg-red-500 text-white shadow-[0_0_36px_rgba(220,38,38,0.4)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
              aria-label="Encerrar chamada"
              title="Encerrar chamada"
            >
              <PhoneOff className="w-8 h-8" />
            </button>

            <button
              type="button"
              onClick={() => {
                handleStopCall();
                onPopOutFloating();
              }}
              className="w-16 h-16 rounded-full bg-[#141416] border border-zinc-700 hover:border-red-500 text-zinc-200 flex items-center justify-center transition-colors"
              aria-label="Janela flutuante"
              title="Abrir como janela flutuante"
            >
              <PictureInPicture2 className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
