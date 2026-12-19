import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Search, Send, Save, Sparkles, Mail } from 'lucide-react';
import type { GmailMessageDetail, GmailMessageSummary, PendingConfirmation } from '../types';
import { formatDateShortPtBr } from '../lib/security';

interface GmailPanelProps {
  token: string | null;
  onAuthExpired: () => void;
  onRequestConfirmation: (confirmation: PendingConfirmation) => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

export function GmailPanel({
  token,
  onAuthExpired,
  onRequestConfirmation,
  onAuditLog,
}: GmailPanelProps) {
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [selected, setSelected] = useState<GmailMessageDetail | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Compose state
  const [composeMode, setComposeMode] = useState(false);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [aiDraftPrompt, setAiDraftPrompt] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [composeNotice, setComposeNotice] = useState<string | null>(null);

  const fetchMessages = useCallback(
    async (queryText = '') => {
      if (!token) return;
      setLoadingList(true);
      setError(null);
      try {
        const qs = queryText.trim() ? `?q=${encodeURIComponent(queryText.trim())}` : '';
        const res = await fetch(`/api/gmail/messages${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          onAuthExpired();
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Não foi possível carregar sua caixa de entrada.');
        }
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      } catch (err: any) {
        setError(err?.message || 'Erro ao consultar o Gmail.');
      } finally {
        setLoadingList(false);
      }
    },
    [token, onAuthExpired]
  );

  useEffect(() => {
    fetchMessages('');
  }, [fetchMessages]);

  const handleOpenMessage = async (summary: GmailMessageSummary) => {
    if (!token) return;
    setComposeMode(false);
    setComposeNotice(null);
    setLoadingDetail(true);
    setError(null);
    try {
      const res = await fetch(`/api/gmail/messages/${encodeURIComponent(summary.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Falha ao ler e-mail.');
      }
      setSelected(data as GmailMessageDetail);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar e-mail.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    fetchMessages(searchQuery);
  };

  const handleStartReply = () => {
    if (!selected) return;
    const emailMatch = selected.from.match(/<([^>]+)>/);
    setTo(emailMatch ? emailMatch[1] : selected.from);
    setSubject(selected.subject.startsWith('Re:') ? selected.subject : `Re: ${selected.subject}`);
    setBody('');
    setComposeNotice(null);
    setComposeMode(true);
  };

  const handleGenerateDraftWithAi = async () => {
    if (!aiDraftPrompt.trim()) return;
    setDrafting(true);
    setComposeNotice(null);
    try {
      const emailContext = selected
        ? `De: ${selected.from}\nAssunto: ${selected.subject}\nMensagem:\n${selected.bodyText.slice(0, 1800)}`
        : '';
      const res = await fetch('/api/agent/gmail-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction: aiDraftPrompt.trim(), emailContext }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Falha ao gerar rascunho.');
      }
      if (!subject && data.subject) setSubject(data.subject);
      if (data.body) setBody(data.body);
      onAuditLog('Rascunho gerado com IA', `Assunto: ${data.subject || subject}`, 'info');
    } catch (err: any) {
      setComposeNotice(err?.message || 'Erro ao gerar rascunho.');
    } finally {
      setDrafting(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!token) return;
    setSavingDraft(true);
    setComposeNotice(null);
    try {
      const res = await fetch('/api/gmail/drafts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ to, subject, body }),
      });
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Falha ao salvar rascunho.');
      }
      setComposeNotice('Rascunho salvo no Gmail com sucesso.');
      onAuditLog('Rascunho salvo no Gmail', `Para: ${to || '(não definido)'} · ${subject}`, 'success');
    } catch (err: any) {
      setComposeNotice(err?.message || 'Erro ao salvar rascunho.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleRequestSend = (e: FormEvent) => {
    e.preventDefault();
    if (!to.trim() || !subject.trim()) {
      setComposeNotice('Preencha destinatário e assunto antes de enviar.');
      return;
    }

    onRequestConfirmation({
      id: `gmail-send-${Date.now()}`,
      kind: 'gmail_send',
      title: 'Confirmar envio de e-mail?',
      description:
        'Esta ação enviará a mensagem diretamente pela sua conta Gmail e não poderá ser desfeita.',
      riskLabel: 'Ação externa · Confirmação obrigatória',
      details: [
        { label: 'Para', value: to.trim() },
        { label: 'Assunto', value: subject.trim() },
        { label: 'Mensagem', value: body.trim() || '(Corpo vazio)' },
      ],
      confirmLabel: 'Enviar e-mail',
      onConfirm: async () => {
        if (!token) return;
        const res = await fetch('/api/gmail/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            to: to.trim(),
            subject: subject.trim(),
            body,
            confirmedByUser: true,
          }),
        });
        if (res.status === 401) {
          onAuthExpired();
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          const msg = data?.error || 'Falha ao enviar e-mail.';
          setComposeNotice(msg);
          onAuditLog('Falha ao enviar e-mail', msg, 'error');
          return;
        }
        setComposeNotice('E-mail enviado com sucesso pelo Gmail.');
        onAuditLog('E-mail enviado', `Para: ${to.trim()} · ${subject.trim()}`, 'success');
        setBody('');
        setAiDraftPrompt('');
      },
    });
  };

  return (
    <div className="flex flex-col h-full max-w-[1160px] mx-auto px-5 sm:px-8 py-6 gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">Gmail</h1>
          <p className="text-xs text-slate-400">
            Leitura em tempo real, rascunhos assistidos e envio sempre com sua confirmação.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fetchMessages(searchQuery)}
            disabled={loadingList}
            className="px-3 py-2 rounded-lg border border-slate-800 bg-[#0D131C] hover:border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setTo('');
              setSubject('');
              setBody('');
              setComposeNotice(null);
              setComposeMode(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Novo e-mail</span>
          </button>
        </div>
      </div>

      <form onSubmit={handleSearch} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Pesquisar mensagens no Gmail (ex.: from:suporte OR fatura)..."
            className="w-full bg-[#0D131C] border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 rounded-lg border border-slate-700 bg-[#0D131C] hover:bg-slate-800 text-sm text-slate-200 transition-colors whitespace-nowrap"
        >
          Buscar
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-rose-950/40 border border-rose-900/60 text-sm text-rose-200 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => fetchMessages(searchQuery)}
            className="text-xs font-medium text-rose-100 underline whitespace-nowrap"
          >
            Tentar novamente
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 min-h-[420px]">
        {/* Message list */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0A1017] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-800/80 text-xs font-medium text-slate-400">
            Caixa de entrada ({messages.length})
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70 max-h-[540px]">
            {loadingList ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="space-y-2 py-1">
                    <div className="h-3.5 w-2/3 rounded bg-slate-800/70" />
                    <div className="h-3 w-full rounded bg-slate-800/40" />
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-sm text-slate-300">Nenhuma mensagem encontrada</p>
                <p className="text-xs text-slate-500">
                  Ajuste a busca ou clique em Atualizar para consultar o Gmail novamente.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelected = selected?.id === msg.id && !composeMode;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => handleOpenMessage(msg)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      isSelected ? 'bg-sky-950/35' : 'hover:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`truncate ${
                          msg.unread ? 'font-semibold text-slate-50' : 'text-slate-300'
                        }`}
                      >
                        {msg.from || 'Remetente desconhecido'}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums shrink-0">
                        {formatDateShortPtBr(msg.date)}
                      </span>
                    </div>
                    <p
                      className={`text-sm mt-1 truncate ${
                        msg.unread ? 'font-semibold text-slate-100' : 'text-slate-200'
                      }`}
                    >
                      {msg.subject}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">{msg.snippet}</p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Reading pane or composer */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0D131C] p-5 flex flex-col">
          {composeMode ? (
            <form onSubmit={handleRequestSend} className="space-y-4 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <h2 className="text-sm font-semibold text-slate-100">Redigir e-mail</h2>
                <button
                  type="button"
                  onClick={() => setComposeMode(false)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Fechar
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <input
                  type="email"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="Para (ex.: cliente@empresa.com)"
                  className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Assunto"
                  className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={aiDraftPrompt}
                  onChange={(e) => setAiDraftPrompt(e.target.value)}
                  placeholder="Pedir à IA para redigir ou responder (ex.: confirmar reunião amanhã às 10h)"
                  className="flex-1 bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={handleGenerateDraftWithAi}
                  disabled={drafting || !aiDraftPrompt.trim()}
                  className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                  <span>{drafting ? 'Gerando...' : 'Redigir'}</span>
                </button>
              </div>

              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={8}
                placeholder="Escreva a mensagem..."
                className="flex-1 w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 leading-relaxed resize-y"
              />

              {composeNotice && (
                <p className="text-xs text-sky-300">{composeNotice}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={savingDraft}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingDraft ? 'Salvando...' : 'Salvar rascunho'}</span>
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Revisar e enviar</span>
                </button>
              </div>
            </form>
          ) : loadingDetail ? (
            <div className="space-y-4">
              <div className="h-5 w-2/3 rounded bg-slate-800/70" />
              <div className="h-3.5 w-1/3 rounded bg-slate-800/50" />
              <div className="h-40 w-full rounded bg-slate-800/35" />
            </div>
          ) : selected ? (
            <div className="flex flex-col h-full gap-4">
              <div className="border-b border-slate-800 pb-4 flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <h2 className="text-base font-semibold text-slate-50 break-words">
                    {selected.subject}
                  </h2>
                  <p className="text-xs text-slate-400 break-all">De: {selected.from}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {formatDateShortPtBr(selected.date)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleStartReply}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                >
                  Responder
                </button>
              </div>
              <pre className="flex-1 text-sm text-slate-200 whitespace-pre-wrap break-words leading-relaxed font-sans max-h-[420px] overflow-y-auto">
                {selected.bodyText}
              </pre>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 gap-2">
              <Mail className="w-6 h-6 text-slate-600" />
              <p className="text-sm text-slate-300">Selecione um e-mail para ler</p>
              <p className="text-xs text-slate-500 max-w-xs">
                Ou clique em Novo e-mail para redigir com apoio de IA e revisar antes de enviar.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
