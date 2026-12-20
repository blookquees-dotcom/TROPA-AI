import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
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
  Upload,
  Play,
  Square,
  Camera,
  Terminal,
  AlertTriangle,
  RotateCw,
} from 'lucide-react';
import type { McpConnectionSummary } from '../types';

const EXAMPLE_ROBLOX_JSON = `{
  "mcpServers": {
    "Roblox_Studio": {
      "command": "cmd.exe",
      "args": ["/c", "cd /d %LOCALAPPDATA%\\\\Roblox && .\\\\mcp.bat"]
    }
  }
}`;

const EXAMPLE_GENERIC_JSON = `{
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text);
      setConfigJson(text);
      if (!name.trim()) {
        setName(file.name.replace(/\.json$/i, ''));
      }
      setFeedback({
        ok: true,
        text: `Arquivo "${file.name}" carregado. Revise e clique em "Importar JSON" ou "Salvar".`,
      });
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: `O arquivo "${file.name}" não contém JSON válido: ${err?.message || 'verifique o formato.'}`,
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveOrImport = async () => {
    setFeedback(null);
    if (!configJson.trim()) {
      setFeedback({ ok: false, text: 'Cole o JSON ou importe um arquivo .json antes de continuar.' });
      return;
    }
    let parsed: any;
    try {
      parsed = JSON.parse(configJson);
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: `JSON inválido: ${err?.message || 'verifique as chaves e vírgulas.'}`,
      });
      return;
    }

    setSaving(true);
    try {
      // Use batch import when adding new multi-server or mcpServers config
      const isBatchImport = !editingId && parsed && typeof parsed.mcpServers === 'object';
      if (isBatchImport) {
        const res = await fetch('/api/mcp/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ configJson }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ ok: false, text: data?.error || 'Não foi possível importar o JSON MCP.' });
          return;
        }
        if (Array.isArray(data.connections)) setConnections(data.connections);
        const importedCount = Array.isArray(data.imported) ? data.imported.length : 0;
        const skippedCount = Array.isArray(data.errors) ? data.errors.length : 0;
        setFeedback({
          ok: importedCount > 0,
          text:
            importedCount > 0
              ? `${importedCount} servidor(es) importado(s) como desconectado(s)${skippedCount ? ` (${skippedCount} erro(s))` : ''}. Clique em "Connect" ou "Test" para validar.`
              : `Nenhum servidor importado: ${(data.errors || []).map((x: any) => x.error).join('; ')}`,
        });
        if (importedCount > 0) resetForm();
        return;
      }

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
          : 'Conexão MCP salva como desconectada. Clique em Connect para descobrir as ferramentas reais.',
      });
      resetForm();
    } catch {
      setFeedback({ ok: false, text: 'Falha de rede ao salvar/importar a conexão MCP.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (
    id: string,
    action: 'connect' | 'reconnect' | 'disconnect' | 'test'
  ) => {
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

  const handleCallControl = async (connId: string, toolName: string, label: string) => {
    setBusyId(connId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/mcp/connections/${encodeURIComponent(connId)}/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolName, args: {} }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data?.error || `Falha ao executar ${label} (${toolName}).` });
        return;
      }
      setFeedback({
        ok: true,
        text: data?.text ? `${label}: ${String(data.text).slice(0, 320)}` : `${label} concluído (${toolName}).`,
      });
    } catch {
      setFeedback({ ok: false, text: `Erro ao chamar ${label} no servidor MCP.` });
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
            Importe qualquer servidor compatível com MCP colando JSON (inclusive múltiplos em <code className="text-zinc-200">mcpServers</code>) ou carregando um arquivo <code className="text-zinc-200">.json</code>. Segredos em <code className="text-zinc-200">env</code>/<code className="text-zinc-200">headers</code> ficam criptografados e nenhuma conexão é marcada como conectada antes de testar.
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

      {/* Add / Edit / Batch Import form */}
      <div className="rounded-xl bg-black border border-zinc-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-300">
            {editingId ? 'Editando conexão MCP' : 'Nova conexão ou importação em lote'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setName('Roblox_Studio');
                setConfigJson(EXAMPLE_ROBLOX_JSON);
              }}
              className="text-[11px] px-2 py-1 rounded border border-zinc-700 text-zinc-300 hover:text-white hover:border-red-600/80"
            >
              Inserir exemplo Roblox Studio
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFileImport(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-[11px] px-2.5 py-1 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 inline-flex items-center gap-1"
            >
              <Upload className="w-3 h-3" /> Importar .json
            </button>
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
        </div>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome (opcional para JSON com múltiplos mcpServers)"
          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
        />

        <textarea
          value={configJson}
          onChange={(e) => setConfigJson(e.target.value)}
          rows={7}
          spellCheck={false}
          placeholder={EXAMPLE_GENERIC_JSON}
          className="w-full px-3 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-600 resize-y"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveOrImport()}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
          >
            {saving ? 'Processando...' : editingId ? 'Salvar alterações' : 'Importar / Salvar JSON'}
          </button>
          <span className="text-[11px] text-zinc-500">
            Suporta STDIO local (command/args/cwd/env, expansão segura de %LOCALAPPDATA% e wrappers cmd.exe /c &quot;cd /d ... &amp;&amp; .\\mcp.bat&quot;) e HTTP/SSE (url/headers).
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
            const caps = conn.capabilities;
            const hasControls =
              conn.connected &&
              caps &&
              (caps.hasPlayTest || caps.hasStopTest || caps.hasScreenshot || caps.hasLogs);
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
                      onClick={() => void handleAction(conn.id, 'reconnect')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200"
                    >
                      <RotateCw className="w-3 h-3" />
                      Reconnect
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAction(conn.id, 'test')}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200"
                    >
                      Test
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
                  <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/50 rounded-lg px-3 py-2 break-words">
                    {conn.lastError}
                  </p>
                )}

                <div className="space-y-0.5 text-[11px] text-zinc-500 font-mono">
                  <p className="truncate">
                    {conn.transport === 'http'
                      ? conn.url
                      : `${conn.command} ${(conn.args || []).join(' ')}`}
                    {conn.cwd ? ` · cwd: ${conn.cwd}` : ''}
                    {conn.hasSecrets ? ' · segredos criptografados' : ''}
                  </p>
                  {conn.expandedPreview && conn.expandedPreview !== conn.command && (
                    <p className="truncate text-zinc-400">
                      Caminho resolvido: {conn.expandedPreview}
                    </p>
                  )}
                </div>

                {/* Real conditional Play/Stop/Screenshot/Logs controls */}
                {hasControls && caps && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-900">
                    <span className="text-[10px] uppercase tracking-wider text-zinc-400 mr-1">
                      Controles reais expostos:
                    </span>
                    {caps.hasPlayTest && caps.playToolName && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCallControl(conn.id, caps.playToolName!, 'Play')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 text-white text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Play
                      </button>
                    )}
                    {caps.hasStopTest && caps.stopToolName && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCallControl(conn.id, caps.stopToolName!, 'Stop')}
                        className="px-2.5 py-1 rounded-lg bg-red-700/80 hover:bg-red-600 text-white text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Square className="w-3 h-3" /> Stop
                      </button>
                    )}
                    {caps.hasScreenshot && caps.screenshotToolName && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleCallControl(conn.id, caps.screenshotToolName!, 'Screenshot')
                        }
                        className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Camera className="w-3 h-3" /> Screenshot
                      </button>
                    )}
                    {caps.hasLogs && caps.logsToolName && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCallControl(conn.id, caps.logsToolName!, 'Logs')}
                        className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Terminal className="w-3 h-3" /> Logs
                      </button>
                    )}
                  </div>
                )}

                {/* Collapsible Error History */}
                {conn.errorHistory && conn.errorHistory.length > 0 && (
                  <details className="text-[11px] pt-1 border-t border-zinc-900">
                    <summary className="cursor-pointer text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 select-none">
                      <AlertTriangle className="w-3 h-3" />
                      Histórico de erros ({conn.errorHistory.length})
                    </summary>
                    <ul className="mt-2 space-y-1 max-h-36 overflow-y-auto pr-1">
                      {conn.errorHistory.map((entry, idx) => (
                        <li
                          key={`${entry.at}-${idx}`}
                          className="rounded bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-zinc-300"
                        >
                          <span className="text-[10px] font-mono text-zinc-500 mr-1.5">
                            {new Date(entry.at).toLocaleString('pt-BR')}
                            {entry.context ? ` · ${entry.context}` : ''}
                          </span>
                          <span className="break-words">{entry.message}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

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
                    Clique em Connect ou Test para descobrir as ferramentas reais deste servidor.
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
