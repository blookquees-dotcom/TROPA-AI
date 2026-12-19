import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Mic,
  MicOff,
  Minus,
  Maximize2,
  Minimize2,
  X,
  OctagonX,
  Send,
  Pin,
} from 'lucide-react';
import type { AvatarState, TropaPersistentSettings } from '../types';
import { HumanAvatarView } from './HumanAvatarView';
import { startVoiceRecognition, type SpeechHandle } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';

interface LiveCallFloatingPanelProps {
  open: boolean;
  settings: TropaPersistentSettings;
  initialGreeting?: boolean;
  onClose: () => void;
  onToggleStayOnTop: () => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

interface CallMessage {
  role: 'user' | 'assistant';
  text: string;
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
  const [size, setSize] = useState({ width: 370, height: 570 });

  const [avatarState, setAvatarState] = useState<AvatarState>('idle');
  const [lipSyncLevel, setLipSyncLevel] = useState(0);
  const [messages, setMessages] = useState<CallMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [listening, setListening] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; originW: number; originH: number } | null>(null);
  const speechRef = useRef<SpeechHandle | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const greetedRef = useRef(false);

  const speakReply = async (text: string) => {
    setStatusError(null);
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

  useEffect(() => {
    if (!open) {
      greetedRef.current = false;
      universalVoice.stop();
      speechRef.current?.stop();
      chatAbortRef.current?.abort();
      setListening(false);
      setAvatarState('idle');
      setLipSyncLevel(0);
      return;
    }

    if (initialGreeting && !greetedRef.current) {
      greetedRef.current = true;
      const greeting = settings.wakeWord.greetingText || 'Senhor, o que posso fazer por você?';
      setMessages([{ role: 'assistant', text: greeting }]);
      void speakReply(greeting);
    }
  }, [open, initialGreeting]);

  const handleInterrupt = () => {
    chatAbortRef.current?.abort();
    universalVoice.stop();
    speechRef.current?.stop();
    setListening(false);
    setLipSyncLevel(0);
    setAvatarState('idle');
    onAuditLog('Live Call interrompida', 'Fala e resposta canceladas.', 'security');
  };

  const handleSendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    handleInterrupt();
    setStatusError(null);
    setInputText('');

    const nextHistory: CallMessage[] = [...messages.slice(-8), { role: 'user', text: clean }];
    setMessages(nextHistory);
    setAvatarState('thinking');

    const controller = new AbortController();
    chatAbortRef.current = controller;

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
      if (!res.ok) throw new Error('Verifique sua chave de IA em Configurações.');
      const reply = String(data.reply || 'Senhor, o que posso fazer por você?');
      setMessages((prev) => [...prev.slice(-10), { role: 'assistant', text: reply }]);
      await speakReply(reply);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setAvatarState('idle');
      setStatusError(err?.message || 'Não foi possível responder agora.');
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
    }
  };

  const handleToggleMic = () => {
    if (listening) {
      speechRef.current?.stop();
      speechRef.current = null;
      setListening(false);
      setAvatarState('idle');
      return;
    }

    universalVoice.stop();
    setStatusError(null);
    let finalTranscript = '';

    const handle = startVoiceRecognition({
      onTranscript: (text, isFinal) => {
        setInputText(text);
        if (isFinal) finalTranscript = text;
      },
      onEnd: () => {
        setListening(false);
        speechRef.current = null;
        if (finalTranscript.trim()) void handleSendMessage(finalTranscript);
        else setAvatarState('idle');
      },
      onError: (msg) => {
        setStatusError(msg);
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

  const onHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: pos.x, originY: pos.y };
  };

  const onHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPos({
      x: Math.max(8, Math.min(window.innerWidth - 260, dragRef.current.originX + (e.clientX - dragRef.current.startX))),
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
      width: Math.max(300, Math.min(680, resizeRef.current.originW + (e.clientX - resizeRef.current.startX))),
      height: Math.max(400, Math.min(780, resizeRef.current.originH + (e.clientY - resizeRef.current.startY))),
    });
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSendMessage(inputText);
  };

  if (!open) return null;

  const panelStyle = maximized
    ? { left: 16, top: 16, width: 'calc(100vw - 32px)', height: 'calc(100vh - 32px)' }
    : { left: pos.x, top: pos.y, width: size.width, height: minimized ? 'auto' : size.height };

  return (
    <section
      style={panelStyle}
      className={`fixed rounded-2xl border border-zinc-800 bg-[#08080A]/95 backdrop-blur-md shadow-[0_24px_64px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden ${
        settings.avatar.stayOnTop ? 'z-50' : 'z-30'
      }`}
      aria-label="TROPA Live Call"
    >
      <div
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={() => (dragRef.current = null)}
        className="h-11 px-3.5 bg-[#0F0F12] border-b border-zinc-800 flex items-center justify-between gap-2 cursor-move shrink-0"
      >
        <span className="text-xs font-semibold text-white truncate">
          {settings.avatar.displayName || 'TROPA'} · Live Call
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleStayOnTop}
            className={`p-1.5 rounded-md ${settings.avatar.stayOnTop ? 'text-red-400 bg-red-950/60' : 'text-zinc-400 hover:text-white'}`}
            title="Sempre visível"
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            className="p-1.5 rounded-md text-zinc-400 hover:text-white"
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
            className="p-1.5 rounded-md text-zinc-400 hover:text-white"
            title={maximized ? 'Restaurar' : 'Maximizar'}
          >
            {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-red-400"
            title="Fechar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          <div className="p-4 flex flex-col items-center border-b border-zinc-800/80 shrink-0">
            <HumanAvatarView
              settings={settings.avatar}
              state={avatarState}
              lipSyncLevel={lipSyncLevel}
              size={maximized ? 'stage' : 'floating'}
            />
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`text-xs leading-relaxed px-3 py-2 rounded-xl max-w-[90%] ${
                  m.role === 'user'
                    ? 'ml-auto bg-red-700 text-white'
                    : 'mr-auto bg-[#121215] text-zinc-100 border border-zinc-800'
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>

          {statusError && (
            <p className="px-4 py-2 text-[11px] text-red-200 bg-red-950/40 border-t border-red-900/50">
              {statusError}
            </p>
          )}

          <div className="p-3 bg-[#0F0F12] border-t border-zinc-800 space-y-2 shrink-0">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleToggleMic}
                className={`px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${
                  listening ? 'bg-white text-black' : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{listening ? 'Ouvindo' : 'Falar'}</span>
              </button>
              {(avatarState === 'speaking' || avatarState === 'thinking') && (
                <button
                  type="button"
                  onClick={handleInterrupt}
                  className="px-3 py-2 rounded-full bg-red-950 border border-red-800 text-red-200 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <OctagonX className="w-3.5 h-3.5" />
                  <span>Parar</span>
                </button>
              )}
            </div>

            <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Mensagem..."
                className="flex-1 bg-[#050505] border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600"
              />
              <button
                type="submit"
                disabled={!inputText.trim()}
                className="p-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 text-white"
                aria-label="Enviar"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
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
        </>
      )}
    </section>
  );
}
