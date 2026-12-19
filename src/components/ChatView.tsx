import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, Mic, MicOff, Trash2 } from 'lucide-react';
import type { TropaPersistentSettings } from '../types';
import { startVoiceRecognition, type SpeechHandle } from '../lib/speech';
import { universalVoice } from '../lib/universalVoice';

const TROPA_ICON = '/src/assets/images/tropa_app_icon_1797724086505.jpg';
const CHAT_STORAGE_KEY = 'tropa_ai_chat_history_v2';

export interface SimpleChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

function loadMessages(): SimpleChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-60) : [];
  } catch {
    return [];
  }
}

interface ChatViewProps {
  settings: TropaPersistentSettings;
  onStartLiveCall: () => void;
}

export function ChatView({ settings, onStartLiveCall }: ChatViewProps) {
  const [messages, setMessages] = useState<SimpleChatMessage[]>(loadMessages);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [friendlyError, setFriendlyError] = useState<string | null>(null);
  const speechRef = useRef<SpeechHandle | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-60)));
    } catch {
      // Ignore quota errors
    }
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || sending) return;

    setFriendlyError(null);
    setInput('');
    const userMsg: SimpleChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...messages.slice(-10), userMsg];
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: clean,
          aiProvider: settings.selectedAiProvider,
          aiModel: settings.selectedAiModel,
          history: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          language: settings.language,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error('Não foi possível responder agora. Verifique sua chave de IA em Configurações.');
      }

      const replyText = String(data.reply || 'Senhor, o que posso fazer por você?');
      const assistantMsg: SimpleChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: replyText,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (settings.autoSpeakResponses) {
        void universalVoice.speakWithProvider(
          {
            provider: settings.selectedVoiceProvider,
            voiceId: settings.selectedVoiceId,
            text: replyText,
            language: settings.language,
          },
          {
            onError: () => {
              // Silent fallback when no external voice provider is active
            },
          }
        );
      }
    } catch (err: any) {
      setFriendlyError(err?.message || 'Não foi possível enviar sua mensagem.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleToggleMic = () => {
    if (listening) {
      speechRef.current?.stop();
      speechRef.current = null;
      setListening(false);
      return;
    }

    let finalSpoken = '';
    const handle = startVoiceRecognition({
      onTranscript: (text, isFinal) => {
        setInput(text);
        if (isFinal) finalSpoken = text;
      },
      onEnd: () => {
        setListening(false);
        speechRef.current = null;
        if (finalSpoken.trim()) {
          void sendMessage(finalSpoken);
        }
      },
      onError: (msg) => {
        setFriendlyError(msg);
        setListening(false);
      },
    });
    if (handle) {
      speechRef.current = handle;
      setListening(true);
    }
  };

  const handleClear = () => {
    setMessages([]);
    try {
      window.localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="h-full flex flex-col max-w-3xl mx-auto px-4 sm:px-6">
      {/* Message area */}
      <div className="flex-1 overflow-y-auto py-8 space-y-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-5 py-12">
            <div className="w-20 h-20 rounded-2xl overflow-hidden border border-red-900/60 bg-black shadow-[0_0_40px_rgba(220,38,38,0.22)]">
              <img
                src={TROPA_ICON}
                alt="TROPA AI"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Senhor, o que posso fazer por você?
              </h1>
              <p className="text-sm text-zinc-400">
                Converse por texto ou inicie uma chamada de voz com o {settings.avatar.displayName || 'TROPA'}.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartLiveCall}
              className="px-6 py-2.5 rounded-full bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors"
            >
              Iniciar Live Call
            </button>
          </div>
        ) : (
          <>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClear}
                className="text-xs text-zinc-500 hover:text-red-400 inline-flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar conversa</span>
              </button>
            </div>

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    msg.role === 'user'
                      ? 'bg-red-700 text-white'
                      : 'bg-[#111113] border border-zinc-800/90 text-zinc-100'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}

            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl px-4 py-3 bg-[#111113] border border-zinc-800/90 text-xs text-zinc-400">
                  Pensando...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>

      {friendlyError && (
        <p role="alert" className="mb-3 text-xs text-red-200 bg-red-950/40 border border-red-900/70 rounded-xl px-4 py-2.5 text-center">
          {friendlyError}
        </p>
      )}

      {/* Composer */}
      <form onSubmit={handleSubmit} className="pb-6 pt-2">
        <div className="flex items-end gap-2 bg-[#0E0E10] border border-zinc-800 focus-within:border-red-600/80 rounded-2xl p-2.5 transition-colors">
          <button
            type="button"
            onClick={handleToggleMic}
            className={`p-2.5 rounded-xl transition-colors shrink-0 ${
              listening
                ? 'bg-red-600 text-white'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
            }`}
            aria-label={listening ? 'Parar gravação' : 'Falar'}
            title={listening ? 'Parar gravação' : 'Falar'}
          >
            {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            rows={1}
            placeholder="Envie uma mensagem para o TROPA..."
            className="flex-1 bg-transparent resize-none text-sm text-white placeholder:text-zinc-500 py-2.5 px-1 focus:outline-none max-h-36"
          />

          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="p-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white transition-colors shrink-0"
            aria-label="Enviar"
            title="Enviar"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </form>
    </div>
  );
}
