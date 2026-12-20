import { useCallback, useEffect, useState } from 'react';
import {
  X,
  OctagonX,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  AlertTriangle,
  FilePlus2,
  FileEdit,
  Archive,
  Camera,
  Download,
  Play,
  Square,
  Terminal,
  ZoomIn,
  Coins,
  AppWindow,
  ShieldAlert,
  FileArchive,
} from 'lucide-react';
import type { BackgroundTask, McpConnectionSummary, TaskScreenshot } from '../types';

interface TaskCenterPanelProps {
  open: boolean;
  tasks: BackgroundTask[];
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  onClose: () => void;
  onStopTask: (id: string) => void;
  onStopAll: () => void;
}

function formatDuration(startedAt: string, finishedAt?: string): string {
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const diffSec = Math.max(0, Math.round((end - start) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return `${min}m ${sec}s`;
}

function formatUsd(value: number): string {
  if (!value || value <= 0) return '$0.0000';
  if (value < 0.001) return `$${value.toFixed(5)}`;
  return `$${value.toFixed(4)}`;
}

export function TaskCenterPanel({
  open,
  tasks,
  selectedTaskId,
  onSelectTask,
  onClose,
  onStopTask,
  onStopAll,
}: TaskCenterPanelProps) {
  const [lightboxShot, setLightboxShot] = useState<TaskScreenshot | null>(null);
  const [mcpConnections, setMcpConnections] = useState<McpConnectionSummary[]>([]);
  const [mcpFeedback, setMcpFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [mcpBusy, setMcpBusy] = useState<string | null>(null);
  const [zipLoading, setZipLoading] = useState(false);

  const loadMcp = useCallback(async () => {
    try {
      const res = await fetch('/api/mcp/connections');
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.connections)) {
        setMcpConnections(data.connections);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMcp();
    }
  }, [open, loadMcp]);

  if (!open) return null;

  const activeTask =
    tasks.find((t) => t.id === selectedTaskId) ||
    tasks.find((t) => t.status === 'running') ||
    tasks[0] ||
    null;

  const runningCount = tasks.filter((t) => t.status === 'running').length;

  const connectedMcpWithControls = mcpConnections.filter(
    (c) =>
      c.connected &&
      c.capabilities &&
      (c.capabilities.hasPlayTest ||
        c.capabilities.hasStopTest ||
        c.capabilities.hasScreenshot ||
        c.capabilities.hasLogs)
  );

  const runMcpControl = async (connId: string, toolName: string, label: string) => {
    setMcpBusy(`${connId}:${toolName}`);
    setMcpFeedback(null);
    try {
      const res = await fetch(`/api/mcp/connections/${encodeURIComponent(connId)}/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolName, args: {} }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setMcpFeedback({
          ok: false,
          text: data?.error || `Falha ao executar ${label} (${toolName}).`,
        });
        return;
      }
      setMcpFeedback({
        ok: true,
        text: data?.text ? `${label}: ${String(data.text).slice(0, 260)}` : `${label} executado via ${toolName}.`,
      });
    } catch {
      setMcpFeedback({ ok: false, text: `Erro de rede ao acionar ${label}.` });
    } finally {
      setMcpBusy(null);
    }
  };

  const handleDownloadDeliveryZip = async (task: BackgroundTask) => {
    const existingZip = task.artifacts.find((a) => a.kind === 'zip');
    if (existingZip?.downloadUrl) {
      const a = document.createElement('a');
      a.href = existingZip.downloadUrl;
      a.download = existingZip.name;
      a.click();
      return;
    }
    const sources = Array.from(new Set([...task.createdFiles, ...task.modifiedFiles]));
    if (sources.length === 0) return;
    setZipLoading(true);
    try {
      const res = await fetch('/api/workspace/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourcePaths: sources,
          outputName: `tropa-entrega-${task.id.slice(-5)}.zip`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.artifact?.downloadUrl) {
        const a = document.createElement('a');
        a.href = data.artifact.downloadUrl;
        a.download = data.artifact.name;
        a.click();
      }
    } finally {
      setZipLoading(false);
    }
  };

  const completedSteps = activeTask
    ? activeTask.steps.filter((s) => s.status === 'completed').length
    : 0;
  const totalSteps = activeTask ? activeTask.steps.length : 0;
  const progressPct = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : activeTask?.status === 'completed' ? 100 : 12;

  const statusBadge = (status: BackgroundTask['status']) => {
    switch (status) {
      case 'running':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-950/60 border border-red-700/70 text-red-200">
            <Loader2 className="w-3 h-3 animate-spin" />
            Executando
          </span>
        );
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-950/50 border border-emerald-700/60 text-emerald-300">
            <CheckCircle2 className="w-3 h-3" />
            Concluída
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-950/60 border border-red-800 text-red-300">
            <XCircle className="w-3 h-3" />
            Falhou
          </span>
        );
      case 'aborted':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-700 text-zinc-300">
            <Square className="w-3 h-3" />
            Interrompida
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-950/50 border border-amber-700/60 text-amber-200">
            <ShieldAlert className="w-3 h-3" />
            Aguardando aprovação
          </span>
        );
    }
  };

  const renderStepIcon = (status: BackgroundTask['steps'][number]['status']) => {
    switch (status) {
      case 'completed':
        return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />;
      case 'running':
        return <Loader2 className="w-4 h-4 text-red-400 animate-spin shrink-0 mt-0.5" />;
      case 'failed':
        return <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />;
      case 'aborted':
        return <Square className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-1" />;
      case 'awaiting_confirmation':
        return <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />;
      default:
        return <Clock className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
      <div className="w-full max-w-4xl h-full bg-[#070709] border-l border-zinc-800 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-800 bg-[#0B0B0D] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white tracking-tight">Central de Trabalho</h2>
              {runningCount > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-600/25 border border-red-700/60 text-red-200">
                  {runningCount} ativa(s)
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400">
              Execução em segundo plano — o Chat continua livre enquanto tarefas rodam.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {runningCount > 1 && (
              <button
                type="button"
                onClick={onStopAll}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <OctagonX className="w-3.5 h-3.5" />
                Parar todas
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-900"
              aria-label="Fechar Central de Trabalho"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* Task list sidebar */}
          <aside className="md:w-64 border-b md:border-b-0 md:border-r border-zinc-800 bg-[#0A0A0C] overflow-y-auto shrink-0 max-h-40 md:max-h-none">
            {tasks.length === 0 ? (
              <p className="p-4 text-xs text-zinc-500">Nenhuma tarefa registrada ainda.</p>
            ) : (
              <div className="divide-y divide-zinc-900">
                {tasks.map((t) => {
                  const selected = activeTask?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTask(t.id)}
                      className={`w-full text-left px-3.5 py-3 space-y-1 transition-colors ${
                        selected ? 'bg-red-950/30 border-l-2 border-red-600' : 'hover:bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white truncate">{t.title}</span>
                        {t.status === 'running' ? (
                          <Loader2 className="w-3 h-3 text-red-400 animate-spin shrink-0" />
                        ) : t.status === 'completed' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        ) : t.status === 'failed' ? (
                          <XCircle className="w-3 h-3 text-red-400 shrink-0" />
                        ) : (
                          <Square className="w-3 h-3 text-zinc-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 truncate">{t.goal}</p>
                      <div className="flex items-center justify-between text-[10px] text-zinc-500">
                        <span>{t.steps.length} etapa(s)</span>
                        <span>{formatDuration(t.startedAt, t.finishedAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Detail pane */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {!activeTask ? (
              <div className="h-full flex items-center justify-center text-center text-sm text-zinc-500">
                Selecione uma tarefa ou peça uma ação no Chat para acompanhar o progresso real aqui.
              </div>
            ) : (
              <>
                {/* Top Summary */}
                <div className="rounded-2xl border border-zinc-800 bg-[#0E0E11] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-white">{activeTask.title}</h3>
                        {statusBadge(activeTask.status)}
                      </div>
                      <p className="text-xs text-zinc-400">{activeTask.goal}</p>
                    </div>
                    {activeTask.status === 'running' && (
                      <button
                        type="button"
                        onClick={() => onStopTask(activeTask.id)}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                      >
                        <OctagonX className="w-3.5 h-3.5" />
                        STOP
                      </button>
                    )}
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>
                        Progresso: {completedSteps}/{totalSteps || 0} etapa(s)
                      </span>
                      <span>{progressPct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          activeTask.status === 'failed'
                            ? 'bg-red-600'
                            : activeTask.status === 'completed'
                              ? 'bg-emerald-500'
                              : 'bg-red-500'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                      />
                    </div>
                  </div>

                  {/* Meta badges */}
                  <div className="flex flex-wrap gap-3 text-[11px] text-zinc-400 pt-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" />
                      {formatDuration(activeTask.startedAt, activeTask.finishedAt)}
                    </span>
                    {activeTask.currentApp && (
                      <span className="inline-flex items-center gap-1 text-zinc-200">
                        <AppWindow className="w-3.5 h-3.5 text-red-400" />
                        App ativo: {activeTask.currentApp}
                      </span>
                    )}
                    {activeTask.tokenUsage && (
                      <span className="inline-flex items-center gap-1 text-zinc-200 font-mono">
                        <Coins className="w-3.5 h-3.5 text-amber-400" />
                        {activeTask.tokenUsage.totalTokens.toLocaleString('pt-BR')} tokens ·{' '}
                        {formatUsd(activeTask.tokenUsage.estimatedCostUsd)} ({activeTask.tokenUsage.tier === 'free_tier' ? 'Free Tier' : activeTask.tokenUsage.tier === 'paid' ? 'Pago' : 'Personalizado'})
                      </span>
                    )}
                  </div>
                </div>

                {/* Real Conditional MCP Test Controls */}
                {connectedMcpWithControls.length > 0 && (
                  <div className="rounded-2xl border border-zinc-800 bg-[#0E0E11] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                        Controles reais de servidores MCP conectados
                      </h4>
                      <span className="text-[10px] text-zinc-500">
                        Exibidos apenas porque o servidor expôs essas ferramentas
                      </span>
                    </div>
                    <div className="space-y-2">
                      {connectedMcpWithControls.map((conn) => {
                        const caps = conn.capabilities!;
                        return (
                          <div
                            key={conn.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black border border-zinc-800 px-3 py-2"
                          >
                            <span className="text-xs font-semibold text-white">{conn.name}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {caps.hasPlayTest && caps.playToolName && (
                                <button
                                  type="button"
                                  disabled={mcpBusy !== null}
                                  onClick={() => void runMcpControl(conn.id, caps.playToolName!, 'Play')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 text-white text-[11px] font-medium inline-flex items-center gap-1"
                                >
                                  <Play className="w-3 h-3" /> Play
                                </button>
                              )}
                              {caps.hasStopTest && caps.stopToolName && (
                                <button
                                  type="button"
                                  disabled={mcpBusy !== null}
                                  onClick={() => void runMcpControl(conn.id, caps.stopToolName!, 'Stop')}
                                  className="px-2.5 py-1 rounded-lg bg-red-700/80 hover:bg-red-600 text-white text-[11px] font-medium inline-flex items-center gap-1"
                                >
                                  <Square className="w-3 h-3" /> Stop
                                </button>
                              )}
                              {caps.hasScreenshot && caps.screenshotToolName && (
                                <button
                                  type="button"
                                  disabled={mcpBusy !== null}
                                  onClick={() =>
                                    void runMcpControl(conn.id, caps.screenshotToolName!, 'Screenshot')
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium inline-flex items-center gap-1"
                                >
                                  <Camera className="w-3 h-3" /> Screenshot
                                </button>
                              )}
                              {caps.hasLogs && caps.logsToolName && (
                                <button
                                  type="button"
                                  disabled={mcpBusy !== null}
                                  onClick={() => void runMcpControl(conn.id, caps.logsToolName!, 'Logs')}
                                  className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium inline-flex items-center gap-1"
                                >
                                  <Terminal className="w-3 h-3" /> Logs
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {mcpFeedback && (
                      <p
                        className={`text-xs rounded-lg px-3 py-2 border ${
                          mcpFeedback.ok
                            ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-300'
                            : 'bg-red-950/30 border-red-800/50 text-red-300'
                        }`}
                      >
                        {mcpFeedback.text}
                      </p>
                    )}
                  </div>
                )}

                {/* Steps List */}
                <section className="rounded-2xl border border-zinc-800 bg-[#0E0E11] p-4 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Etapas da tarefa
                  </h4>
                  {activeTask.steps.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      {activeTask.status === 'running'
                        ? 'Planejando etapas reais...'
                        : 'Resposta direta sem ferramentas externas executadas.'}
                    </p>
                  ) : (
                    <ul className="space-y-2.5">
                      {activeTask.steps.map((step) => (
                        <li
                          key={step.id}
                          className="rounded-xl bg-black border border-zinc-800/90 p-3 flex items-start gap-2.5"
                        >
                          {renderStepIcon(step.status)}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white">{step.title}</span>
                              <span className="text-[10px] font-mono text-zinc-500">{step.toolLabel}</span>
                            </div>
                            {step.detail && (
                              <p className="text-[11px] text-zinc-300 break-words">{step.detail}</p>
                            )}
                            {step.error && (
                              <p className="text-[11px] text-red-300 bg-red-950/30 border border-red-900/50 rounded-md px-2 py-1 break-words">
                                {step.error}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Files & Backups */}
                {(activeTask.createdFiles.length > 0 ||
                  activeTask.modifiedFiles.length > 0 ||
                  activeTask.backups.length > 0) && (
                  <section className="rounded-2xl border border-zinc-800 bg-[#0E0E11] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-emerald-400 inline-flex items-center gap-1">
                        <FilePlus2 className="w-3.5 h-3.5" /> Criados ({activeTask.createdFiles.length})
                      </p>
                      {activeTask.createdFiles.length === 0 ? (
                        <p className="text-[11px] text-zinc-600">Nenhum</p>
                      ) : (
                        activeTask.createdFiles.map((f) => (
                          <p key={f} className="text-[11px] font-mono text-zinc-300 truncate" title={f}>
                            {f}
                          </p>
                        ))
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-amber-400 inline-flex items-center gap-1">
                        <FileEdit className="w-3.5 h-3.5" /> Modificados ({activeTask.modifiedFiles.length})
                      </p>
                      {activeTask.modifiedFiles.length === 0 ? (
                        <p className="text-[11px] text-zinc-600">Nenhum</p>
                      ) : (
                        activeTask.modifiedFiles.map((f) => (
                          <p key={f} className="text-[11px] font-mono text-zinc-300 truncate" title={f}>
                            {f}
                          </p>
                        ))
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-zinc-300 inline-flex items-center gap-1">
                        <Archive className="w-3.5 h-3.5" /> Backups ({activeTask.backups.length})
                      </p>
                      {activeTask.backups.length === 0 ? (
                        <p className="text-[11px] text-zinc-600">Nenhum</p>
                      ) : (
                        activeTask.backups.map((f) => (
                          <p key={f} className="text-[11px] font-mono text-zinc-400 truncate" title={f}>
                            {f}
                          </p>
                        ))
                      )}
                    </div>
                  </section>
                )}

                {/* Screenshots Gallery */}
                {activeTask.screenshots.length > 0 && (
                  <section className="rounded-2xl border border-zinc-800 bg-[#0E0E11] p-4 space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 inline-flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5 text-red-400" />
                      Capturas de tela ({activeTask.screenshots.length})
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activeTask.screenshots.map((shot) => {
                        const src = shot.url || shot.dataUrl || '';
                        return (
                          <button
                            key={shot.id}
                            type="button"
                            onClick={() => setLightboxShot(shot)}
                            className="group text-left rounded-xl overflow-hidden border border-zinc-800 bg-black hover:border-red-600/80 transition-colors"
                          >
                            {src && (
                              <div className="relative aspect-video bg-zinc-950 overflow-hidden">
                                <img src={src} alt={shot.label} className="w-full h-full object-cover" />
                                <span className="absolute top-2 left-2 text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-black/80 text-white border border-zinc-700">
                                  {shot.phase === 'before'
                                    ? 'Antes'
                                    : shot.phase === 'after'
                                      ? 'Depois'
                                      : 'Captura'}
                                </span>
                                <span className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-black/80 text-zinc-200 opacity-0 group-hover:opacity-100 transition-opacity">
                                  <ZoomIn className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            )}
                            <div className="px-3 py-2">
                              <p className="text-xs font-medium text-white truncate">{shot.label}</p>
                              <p className="text-[10px] text-zinc-500">
                                {shot.relativePath || new Date(shot.capturedAt).toLocaleTimeString('pt-BR')}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Errors with exact step */}
                {activeTask.errors.length > 0 && (
                  <section className="rounded-2xl border border-red-900/70 bg-red-950/25 p-4 space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-red-300 inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Erros encontrados ({activeTask.errors.length})
                    </h4>
                    <ul className="space-y-1.5">
                      {activeTask.errors.map((err, idx) => (
                        <li key={`${err.stepTitle}-${idx}`} className="text-xs text-red-200">
                          <span className="font-semibold text-white">{err.stepTitle}:</span> {err.message}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Final Delivery Report */}
                {activeTask.status !== 'running' && (
                  <section className="rounded-2xl border border-zinc-700 bg-[#0B0B0F] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                        Entrega Final
                      </h4>
                      {(activeTask.artifacts.some((a) => a.kind === 'zip') ||
                        activeTask.createdFiles.length > 0 ||
                        activeTask.modifiedFiles.length > 0) && (
                        <button
                          type="button"
                          disabled={zipLoading}
                          onClick={() => void handleDownloadDeliveryZip(activeTask)}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          {zipLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileArchive className="w-3.5 h-3.5" />
                          )}
                          <span>Baixar ZIP da entrega</span>
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {activeTask.summary || activeTask.assistantMessage || 'Tarefa finalizada.'}
                    </p>

                    {(activeTask.testsPassed.length > 0 || activeTask.testsFailed.length > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div className="rounded-xl bg-black border border-zinc-800 p-2.5">
                          <p className="text-emerald-400 font-semibold text-[11px] mb-1">
                            Testes aprovados ({activeTask.testsPassed.length})
                          </p>
                          {activeTask.testsPassed.length === 0 ? (
                            <p className="text-zinc-600 text-[11px]">Nenhum teste reportado.</p>
                          ) : (
                            activeTask.testsPassed.map((t, i) => (
                              <p key={i} className="text-zinc-300 text-[11px]">
                                • {t}
                              </p>
                            ))
                          )}
                        </div>
                        <div className="rounded-xl bg-black border border-zinc-800 p-2.5">
                          <p className="text-red-400 font-semibold text-[11px] mb-1">
                            Testes com falha ({activeTask.testsFailed.length})
                          </p>
                          {activeTask.testsFailed.length === 0 ? (
                            <p className="text-zinc-600 text-[11px]">Nenhuma falha de teste.</p>
                          ) : (
                            activeTask.testsFailed.map((t, i) => (
                              <p key={i} className="text-red-200 text-[11px]">
                                • {t}
                              </p>
                            ))
                          )}
                        </div>
                      </div>
                    )}

                    {activeTask.pendingUserActions.length > 0 && (
                      <div className="rounded-xl border border-amber-800/60 bg-amber-950/25 p-3 space-y-1">
                        <p className="text-[11px] font-semibold text-amber-300">
                          Ações pendentes para você
                        </p>
                        {activeTask.pendingUserActions.map((note, idx) => (
                          <p key={idx} className="text-xs text-amber-100">
                            • {note}
                          </p>
                        ))}
                      </div>
                    )}

                    {activeTask.artifacts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {activeTask.artifacts.map((art) => (
                          <a
                            key={art.id}
                            href={art.downloadUrl}
                            download={art.name}
                            className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:border-red-600 bg-black text-xs text-zinc-200 inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5 text-red-400" />
                            <span>{art.name}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Screenshot zoom lightbox */}
      {lightboxShot && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxShot(null)}
        >
          <div
            className="max-w-5xl w-full max-h-[90vh] bg-[#0B0B0D] border border-zinc-700 rounded-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">{lightboxShot.label}</p>
                <p className="text-[11px] text-zinc-400">
                  {lightboxShot.sourceTitle || lightboxShot.relativePath || new Date(lightboxShot.capturedAt).toLocaleString('pt-BR')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-black flex items-center justify-center p-3">
              <img
                src={lightboxShot.url || lightboxShot.dataUrl || ''}
                alt={lightboxShot.label}
                className="max-w-full max-h-[78vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
