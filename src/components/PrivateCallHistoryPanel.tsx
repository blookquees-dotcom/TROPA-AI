import { useCallback, useEffect, useState } from 'react';
import { Lock, Unlock, Trash2, ShieldCheck, KeyRound } from 'lucide-react';
import type { PrivateCallEntry, PrivateCallStatus } from '../types';

export function PrivateCallHistoryPanel() {
  const [status, setStatus] = useState<PrivateCallStatus>({
    configured: false,
    unlocked: false,
    retentionDays: 30,
    count: 0,
  });
  // Session token stays strictly in React memory (never persisted in localStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [entries, setEntries] = useState<PrivateCallEntry[]>([]);
  const [passkey, setPasskey] = useState('');
  const [confirmPasskey, setConfirmPasskey] = useState('');
  const [retentionDays, setRetentionDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fetchStatus = useCallback(
    async (token?: string | null) => {
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch('/api/live-history/status', { headers });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setStatus(data);
          setRetentionDays(typeof data.retentionDays === 'number' ? data.retentionDays : 30);
        }
      } catch {
        // Ignore
      }
    },
    []
  );

  useEffect(() => {
    void fetchStatus(sessionToken);
  }, [fetchStatus, sessionToken]);

  const handleSetup = async () => {
    setError(null);
    setNotice(null);
    if (passkey.trim().length < 4) {
      setError('A chave de acesso deve ter pelo menos 4 caracteres.');
      return;
    }
    if (passkey !== confirmPasskey) {
      setError('As chaves digitadas não coincidem.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/live-history/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey, retentionDays }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Não foi possível criar a chave privada.');
        return;
      }
      setSessionToken(data.token || null);
      setStatus(data.status);
      setEntries([]);
      setPasskey('');
      setConfirmPasskey('');
      setNotice('Cofre privado do Live Call ativado com criptografia local.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async () => {
    setError(null);
    setNotice(null);
    if (!passkey.trim()) {
      setError('Digite sua chave de acesso.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/live-history/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Chave de acesso incorreta.');
        return;
      }
      setSessionToken(data.token || null);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setRetentionDays(typeof data.retentionDays === 'number' ? data.retentionDays : 30);
      setPasskey('');
      void fetchStatus(data.token || null);
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    if (sessionToken) {
      await fetch('/api/live-history/lock', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
    setSessionToken(null);
    setEntries([]);
    setConfirmClearAll(false);
    setConfirmDeleteId(null);
    setNotice('Histórico privado bloqueado.');
    void fetchStatus(null);
  };

  const handleRetentionChange = async (days: number) => {
    setRetentionDays(days);
    if (!sessionToken) return;
    setError(null);
    const res = await fetch('/api/live-history/retention', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ retentionDays: days }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setNotice(
        days === 0
          ? 'Exclusão automática desativada.'
          : `Registros com mais de ${days} dias serão removidos automaticamente.`
      );
      void fetchStatus(sessionToken);
    } else {
      setError(data?.error || 'Falha ao salvar retenção.');
    }
  };

  const handleDeleteEntry = async (id: string) => {
    if (!sessionToken) return;
    const res = await fetch(`/api/live-history/entry/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ confirmedByUser: true }),
    });
    if (res.ok) {
      setEntries((prev) => prev.filter((e) => e.id !== id));
      setConfirmDeleteId(null);
      void fetchStatus(sessionToken);
    }
  };

  const handleClearAll = async () => {
    if (!sessionToken) return;
    const res = await fetch('/api/live-history/clear', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ confirmedByUser: true }),
    });
    if (res.ok) {
      setEntries([]);
      setConfirmClearAll(false);
      setNotice('Todos os registros privados foram apagados.');
      void fetchStatus(sessionToken);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-zinc-300">
          As conversas do Live Call ficam <strong>totalmente separadas do Chat</strong> e protegidas por criptografia local e chave de acesso (nunca salva em texto simples).
        </p>
        {status.unlocked && (
          <button
            type="button"
            onClick={() => void handleLock()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 shrink-0"
          >
            <Lock className="w-3.5 h-3.5" />
            Bloquear
          </button>
        )}
      </div>

      {error && (
        <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/60 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-800/60 rounded-lg px-3 py-2">
          {notice}
        </p>
      )}

      {!status.configured ? (
        <div className="rounded-xl bg-black border border-zinc-800 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-white">
            <KeyRound className="w-4 h-4 text-red-400" />
            Definir chave de acesso do histórico privado
          </div>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <input
              type="password"
              value={passkey}
              onChange={(e) => setPasskey(e.target.value)}
              placeholder="Nova chave (mín. 4 caracteres)"
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
            />
            <input
              type="password"
              value={confirmPasskey}
              onChange={(e) => setConfirmPasskey(e.target.value)}
              placeholder="Confirme a chave"
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-zinc-400 flex items-center gap-2">
              Retenção automática:
              <select
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
              >
                <option value={7}>7 dias</option>
                <option value={30}>30 dias</option>
                <option value={90}>90 dias</option>
                <option value={0}>Manual</option>
              </select>
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSetup()}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {busy ? 'Ativando...' : 'Ativar histórico privado'}
            </button>
          </div>
        </div>
      ) : !status.unlocked ? (
        <div className="rounded-xl bg-black border border-zinc-800 p-4 space-y-3">
          <div className="flex items-center justify-between text-xs text-zinc-300">
            <span className="inline-flex items-center gap-1.5 font-medium text-white">
              <ShieldCheck className="w-4 h-4 text-red-400" />
              Histórico protegido ({status.count} registro(s) criptografado(s))
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={passkey}
              onChange={(e) => setPasskey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleUnlock();
              }}
              placeholder="Digite sua chave de acesso"
              className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUnlock()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              <Unlock className="w-3.5 h-3.5" />
              {busy ? 'Abrindo...' : 'Desbloquear'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black border border-zinc-800 p-3">
            <label className="text-xs text-zinc-400 flex items-center gap-2">
              Exclusão automática:
              <select
                value={retentionDays}
                onChange={(e) => void handleRetentionChange(Number(e.target.value))}
                className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
              >
                <option value={7}>7 dias</option>
                <option value={30}>30 dias</option>
                <option value={90}>90 dias</option>
                <option value={0}>Manual (nunca apagar sozinho)</option>
              </select>
            </label>

            {confirmClearAll ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-300">Apagar todos os registros?</span>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="px-2.5 py-1 rounded bg-red-600 text-[11px] font-medium text-white"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-1 rounded bg-zinc-800 text-[11px] text-zinc-300"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={entries.length === 0}
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-zinc-800 disabled:opacity-40 text-xs text-zinc-300 hover:text-red-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Apagar tudo
              </button>
            )}
          </div>

          {entries.length === 0 ? (
            <p className="text-xs text-zinc-500">Nenhuma ligação privada gravada ainda.</p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl bg-black border border-zinc-800 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{entry.summary}</p>
                      <p className="text-[11px] text-zinc-500">
                        {new Date(entry.startedAt).toLocaleString('pt-BR')} · {entry.messages.length} fala(s)
                      </p>
                    </div>
                    {confirmDeleteId === entry.id ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDeleteEntry(entry.id)}
                          className="px-2 py-1 rounded bg-red-600 text-[11px] text-white"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded bg-zinc-800 text-[11px] text-zinc-300"
                        >
                          Não
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(entry.id)}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-red-300 hover:bg-red-950/40"
                        title="Excluir ligação"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-1 border-t border-zinc-900 pt-2">
                    {entry.messages.slice(0, 12).map((m, idx) => (
                      <p key={idx} className="text-xs text-zinc-300 leading-relaxed">
                        <span className={m.role === 'user' ? 'text-zinc-500' : 'text-red-400'}>
                          {m.role === 'user' ? 'Você:' : 'TROPA:'}
                        </span>{' '}
                        {m.text}
                      </p>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
