import { useState } from 'react';
import { Download, Plug, Unplug, Copy, Check, Box } from 'lucide-react';
import type { BridgeConfig, BridgeTelemetry } from '../types';
import { COMPANION_BRIDGE_FILES } from '../lib/companionTemplates';
import { downloadTextFile, executeBlenderCode } from '../lib/bridge';

interface BridgeSetupPanelProps {
  config: BridgeConfig;
  telemetry: BridgeTelemetry | null;
  connecting: boolean;
  connectError: string | null;
  onConfigChange: (config: BridgeConfig) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

const DEFAULT_BLENDER_CODE = `import bpy
bpy.ops.mesh.primitive_cube_add(size=1.4, location=(0, 0, 0.7))
obj = bpy.context.active_object
obj.name = "Lenovo_Preview_Cube"
print("Objeto criado:", obj.name)`;

export function BridgeSetupPanel({
  config,
  telemetry,
  connecting,
  connectError,
  onConfigChange,
  onConnect,
  onDisconnect,
  onAuditLog,
}: BridgeSetupPanelProps) {
  const [selectedFilename, setSelectedFilename] = useState(COMPANION_BRIDGE_FILES[0].filename);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [blenderCode, setBlenderCode] = useState(DEFAULT_BLENDER_CODE);
  const [blenderResult, setBlenderResult] = useState<string | null>(null);
  const [sendingBlender, setSendingBlender] = useState(false);

  const selectedFile =
    COMPANION_BRIDGE_FILES.find((f) => f.filename === selectedFilename) || COMPANION_BRIDGE_FILES[0];

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopiedFile(selectedFile.filename);
      window.setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadAll = () => {
    COMPANION_BRIDGE_FILES.forEach((file, idx) => {
      window.setTimeout(() => downloadTextFile(file.filename, file.content), idx * 140);
    });
    onAuditLog('Pacote Windows 11 (.EXE) baixado', `${COMPANION_BRIDGE_FILES.length} arquivos exportados.`, 'info');
  };

  const handleSendBlender = async () => {
    if (!telemetry?.connected) return;
    setSendingBlender(true);
    setBlenderResult(null);
    try {
      const res = await executeBlenderCode(config, blenderCode);
      if (res.ok) {
        const text = typeof res.response === 'string' ? res.response : JSON.stringify(res.response, null, 2);
        setBlenderResult(text || 'Comando enviado ao Blender MCP.');
        onAuditLog('Comando Blender MCP executado', 'Código Python enviado para 127.0.0.1:9876.', 'success');
      } else {
        setBlenderResult(res.error || 'Falha ao comunicar com Blender MCP.');
        onAuditLog('Erro no Blender MCP', res.error || 'Falha desconhecida.', 'error');
      }
    } catch (err: any) {
      setBlenderResult(err?.message || 'Erro ao conectar no Blender MCP.');
    } finally {
      setSendingBlender(false);
    }
  };

  return (
    <div className="flex flex-col h-full max-w-[1080px] mx-auto px-5 sm:px-8 py-6 gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">
            Ponte Windows 11 (.EXE) e Blender MCP
          </h1>
          <p className="text-xs text-slate-400">
            Execute o agente local compilado em .EXE para liberar controle real de mouse, teclado, PowerShell, arquivos, serviços e Blender MCP com baixo uso de RAM.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadAll}
          className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Baixar todos os arquivos</span>
        </button>
      </div>

      {/* Connection card */}
      <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-100">Conexão local autenticada</h2>
          <span className={`text-xs font-medium ${telemetry?.connected ? 'text-emerald-400' : 'text-slate-400'}`}>
            {telemetry?.connected ? 'Conectada' : 'Desconectada'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label className="block text-xs text-slate-400 mb-1" htmlFor="bridge-url">
              Endereço local (loopback)
            </label>
            <input
              id="bridge-url"
              type="text"
              value={config.url}
              onChange={(e) => onConfigChange({ ...config, url: e.target.value })}
              placeholder="http://127.0.0.1:8765"
              className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-5">
            <label className="block text-xs text-slate-400 mb-1" htmlFor="bridge-token">
              Token de pareamento (somente em memória)
            </label>
            <input
              id="bridge-token"
              type="password"
              value={config.pairingToken}
              onChange={(e) => onConfigChange({ ...config, pairingToken: e.target.value })}
              placeholder="Cole o token exibido pelo LenovoAIAgent.exe"
              autoComplete="off"
              className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-2 flex items-end">
            {telemetry?.connected ? (
              <button
                type="button"
                onClick={onDisconnect}
                className="w-full px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>Desconectar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onConnect}
                disabled={connecting}
                className="w-full px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plug className="w-3.5 h-3.5" />
                <span>{connecting ? 'Testando...' : 'Conectar'}</span>
              </button>
            )}
          </div>
        </div>

        {connectError && (
          <p className="text-xs text-amber-300">{connectError}</p>
        )}

        {telemetry?.connected && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-800/80 text-xs">
            <div>
              <p className="text-slate-500">Equipamento</p>
              <p className="text-slate-100 font-medium mt-0.5 truncate">{telemetry.hostname}</p>
            </div>
            <div>
              <p className="text-slate-500">Memória RAM</p>
              <p className="text-slate-100 font-mono tabular-nums mt-0.5">
                {telemetry.ramUsedGb} / {telemetry.ramTotalGb} GB ({telemetry.ramPercent}%)
              </p>
            </div>
            <div>
              <p className="text-slate-500">CPU / Processos</p>
              <p className="text-slate-100 font-mono tabular-nums mt-0.5">
                {telemetry.cpuPercent}% · {telemetry.processCount} procs
              </p>
            </div>
            <div>
              <p className="text-slate-500">Blender MCP (:9876)</p>
              <p className={`font-medium mt-0.5 ${telemetry.blenderMcpConnected ? 'text-emerald-400' : 'text-slate-400'}`}>
                {telemetry.blenderMcpConnected ? 'Conectado' : 'Aguardando Blender'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Blender MCP direct runner */}
      {telemetry?.connected && (
        <div className="rounded-xl border border-slate-800 bg-[#0A1017] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Box className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">Execução rápida Blender MCP</h2>
            </div>
            <button
              type="button"
              onClick={handleSendBlender}
              disabled={sendingBlender}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
            >
              {sendingBlender ? 'Enviando...' : 'Enviar para Blender'}
            </button>
          </div>
          <textarea
            value={blenderCode}
            onChange={(e) => setBlenderCode(e.target.value)}
            rows={5}
            className="w-full bg-[#070B10] border border-slate-800 rounded-lg p-3 text-xs font-mono text-sky-200 focus:outline-none focus:border-sky-500"
          />
          {blenderResult && (
            <pre className="text-xs font-mono text-slate-300 bg-[#070B10] border border-slate-800 rounded-lg p-3 whitespace-pre-wrap">
              {blenderResult}
            </pre>
          )}
        </div>
      )}

      {/* Companion source files viewer */}
      <div className="rounded-xl border border-slate-800 bg-[#0A1017] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 overflow-x-auto">
          <div className="flex items-center gap-1.5">
            {COMPANION_BRIDGE_FILES.map((file) => (
              <button
                key={file.filename}
                type="button"
                onClick={() => setSelectedFilename(file.filename)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  selectedFilename === file.filename
                    ? 'bg-slate-800 text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {file.filename}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyFile}
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedFile === selectedFile.filename ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedFile === selectedFile.filename ? 'Copiado' : 'Copiar'}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile(selectedFile.filename, selectedFile.content)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar</span>
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-800/70 bg-[#0D131C]/60">
          <p className="text-xs text-slate-400">{selectedFile.description}</p>
        </div>

        <pre className="p-4 text-xs font-mono text-slate-200 bg-[#070B10] overflow-x-auto max-h-[420px] leading-relaxed">
          {selectedFile.content}
        </pre>
      </div>
    </div>
  );
}
