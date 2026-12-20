import { useCallback, useEffect, useState } from 'react';
import {
  Plug,
  CheckCircle2,
  XCircle,
  Loader2,
  Trash2,
  Edit3,
  Power,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import type { McpConnectionSummary } from '../types';

const EXAMPLE_MCP_JSON = `{
  "mcpServers": {
    "meu-servidor": {
      "command": "npx",
      "args": ["-y", "nome-do-pacote-mcp"]
    }
  }
}`;

export function McpConnectionsPanel() {
  const [connections, setConnections] = useState<McpConnectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [configJson, setConfigJson] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadConnections = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/mcp/connections');
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.connections)) {
        setConnections(data.connections);
      }
    } catch {
      // Ignore transient network error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setConfigJson('');
  };

  const handleSave = async () => {
    setFeedback(null);
    if (!configJson.trim()) {
      setFeedback({ ok: false, text: 'Cole o JSON de configuração MCP antes de salvar.' });
      return;
    }
    try {
      JSON.parse(configJson);
    } catch (err: any) {
      setFeedback({ ok: false, text: `JSON inválido: ${err?.message || 'verifique as chaves e vírgulas.'}` });
      return;
    }

    setSaving(true);
    try {
      const url = editingId ? `/api/mcp/connections/${editingId}` : '/api/mcp/connections';
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), configJson }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ ok: false, text: data?.error || 'Não foi possível salvar a conexão MCP.' });
        return;
      }
      if (Array.isArray(data.connections)) setConnections(data.connections);
      setFeedback({
        ok: true,
        text: editingId
          ? 'Conexão MCP atualizada. Clique em Connect para testar.'
          : 'Conexão MCP salva com segurança. Clique em Connect para descobrir as ferramentas.',
      });
      resetForm();
    } catch {
      setFeedback({ ok: false, text: 'Falha de rede ao salvar a conexão MCP.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id: string, action: 'connect' | 'disconnect' | 'test') => {
    setFeedback(null);
    setBusyId(id);
    try {
      const res = await fetch(`/api/mcp/connections/${id}/${action}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.connections)) setConnections(data.connections);
      if (!res.ok) {
        setFeedback({ ok: false, text: data?.error || `Falha ao executar ${action}.` });
        return;
      }
      setFeedback({
        ok: true,
        text:
          action === 'disconnect'
            ? 'Conexão MCP encerrada.'
            : data?.message ||
              `Conectado! ${(data?.connection?.tools || []).length} ferramenta(s) descoberta(s).`,
      });
    } catch {
      setFeedback({ ok: false, text: 'Erro de comunicação ao falar com o servidor MCP.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleTool = async (id: string, toolName: string, approved: boolean) => {
    try {
      const res = await fetch(
        `/api/mcp/connections/${encodeURIComponent(id)}/tools/${encodeURIComponent(toolName)}/approval`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approved }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.connections)) {
        setConnections(data.connections);
      } else if (!res.ok) {
        setFeedback({ ok: false, text: data?.error || 'Não foi possível alterar permissão.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Falha de rede ao atualizar permissão MCP.' });
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/mcp/connections/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.connections)) setConnections(data.connections);
      setConfirmDeleteId(null);
      if (editingId === id) resetForm();
      setFeedback({ ok: true, text: 'Conexão MCP removida.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-zinc-300">
            Conecte servidores compatíveis com MCP (como Roblox Studio ou outras ferramentas externas) colando o JSON de configuração. Segredos de <code className="text-zinc-200">env</code>/<code className="text-zinc-200">headers</code> ficam criptografados no servidor, e nenhuma ferramenta roda sem sua autorização explícita.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConnections()}
          className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white transition-colors shrink-0"
          title="Atualizar conexões MCP"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Add / Edit form */}
      <div className="rounded-xl bg-black border border-zinc-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-300">
            {editingId ? 'Editando conexão MCP' : 'Nova conexão MCP'}
          </span>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-zinc-400 hover:text-white"
            >
              Cancelar edição
            </button>
          )}
        </div>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome da conexão (ex.: Roblox Studio)"
          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
        />

        <textarea
          value={configJson}
          onChange={(e) => setConfigJson(e.target.value)}
          rows={6}
          spellCheck={false}
          placeholder={EXAMPLE_MCP_JSON}
          className="w-full px-3 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-600 resize-y"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
          >
            {saving ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Save'}
          </button>
          <span className="text-[11px] text-zinc-500">
            Suporta servidores stdio locais (command/args/env) e HTTP/SSE (url/headers).
          </span>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-lg px-3 py-2.5 text-xs border ${
            feedback.ok
              ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-300'
              : 'bg-red-950/30 border-red-800/60 text-red-300'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Existing connections */}
      {loading && connections.length === 0 ? (
        <p className="text-xs text-zinc-500">Carregando conexões MCP...</p>
      ) : connections.length === 0 ? (
        <p className="text-xs text-zinc-500">Nenhuma conexão MCP cadastrada ainda.</p>
      ) : (
        <div className="space-y-3">
          {connections.map((conn) => {
            const isBusy = busyId === conn.id;
            return (
              <div
                key={conn.id}
                className="rounded-xl bg-black border border-zinc-800 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Plug
                      className={`w-4 h-4 shrink-0 ${
                        conn.connected ? 'text-emerald-400' : 'text-zinc-500'
                      }`}
                    />
                    <span className="text-sm font-semibold text-white truncate">{conn.name}</span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full border ${
                        conn.connected
                          ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300'
                          : conn.status === 'error'
                            ? 'bg-red-950/40 border-red-700/60 text-red-300'
                            : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                      }`}
                    >
                      {conn.connected
                        ? 'Conectado'
                        : conn.status === 'error'
                          ? 'Erro'
                          : 'Desconectado'}
                    </span>
                    <span className="text-[11px] text-zinc-500 uppercase">{conn.transport}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!conn.connected ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(conn.id, 'connect')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-[11px] font-medium text-white"
                      >
                        {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Power className="w-3 h-3" />}
                        Connect
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(conn.id, 'disconnect')}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-200"
                      >
                        Disconnect
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAction(conn.id, 'test')}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200"
                    >
                      Test Connection
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(conn.id);
                        setName(conn.name);
                        setConfigJson(conn.rawConfigPreview);
                      }}
                      className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white"
                      title="Editar"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>

                    {confirmDeleteId === conn.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDelete(conn.id)}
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
                        onClick={() => setConfirmDeleteId(conn.id)}
                        className="p-1.5 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-zinc-800 text-zinc-400 hover:text-red-300"
                        title="Remover"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {conn.lastError && (
                  <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/50 rounded-lg px-3 py-2">
                    {conn.lastError}
                  </p>
                )}

                <p className="text-[11px] text-zinc-500 font-mono truncate">
                  {conn.transport === 'http'
                    ? conn.url
                    : `${conn.command} ${(conn.args || []).join(' ')}`}
                  {conn.hasSecrets ? ' · segredos criptografados' : ''}
                </p>

                {/* Discovered tools with per-tool approval */}
                {conn.tools.length > 0 ? (
                  <div className="space-y-1.5 pt-1 border-t border-zinc-900">
                    <p className="text-[11px] font-medium text-zinc-400">
                      Ferramentas descobertas ({conn.tools.length})
                    </p>
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      {conn.tools.map((tool) => (
                        <div
                          key={tool.name}
                          className="flex items-start justify-between gap-3 rounded-lg bg-zinc-950 border border-zinc-900 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-mono text-white truncate">{tool.name}</p>
                            <p className="text-[11px] text-zinc-500 line-clamp-2">
                              {tool.description || 'Sem descrição informada pelo servidor.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleToggleTool(conn.id, tool.name, !tool.approved)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border shrink-0 transition-colors ${
                              tool.approved
                                ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300 hover:bg-red-950/40 hover:border-red-700/60 hover:text-red-300'
                                : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-red-600 hover:text-white'
                            }`}
                          >
                            {tool.approved ? (
                              <>
                                <ShieldCheck className="w-3 h-3" />
                                Autorizada
                              </>
                            ) : (
                              <>
                                <ShieldOff className="w-3 h-3" />
                                Autorizar
                              </>
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-zinc-500 pt-1 border-t border-zinc-900">
                    Clique em Connect ou Test Connection para descobrir as ferramentas deste servidor.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
