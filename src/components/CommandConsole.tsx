import { useState, type FormEvent } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Play,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Volume2,
  VolumeX,
  ShieldAlert,
} from 'lucide-react';
import type {
  AgentPlan,
  AgentStep,
  AutonomyMode,
  RiskLevel,
  ThinkingDepth,
} from '../types';

const CORE_IMAGE = '/src/assets/images/jarvis_core_emblem_1797723645423.jpg';

interface CommandConsoleProps {
  plan: AgentPlan | null;
  isPlanning: boolean;
  isExecuting: boolean;
  isListening: boolean;
  voiceEnabled: boolean;
  thinkingLevel: ThinkingDepth;
  autonomyMode: AutonomyMode;
  bridgeConnected: boolean;
  pendingScreenAttach: string | null;
  instruction: string;
  errorMessage: string | null;
  onInstructionChange: (value: string) => void;
  onThinkingLevelChange: (level: ThinkingDepth) => void;
  onAutonomyModeChange: (mode: AutonomyMode) => void;
  onToggleVoiceInput: () => void;
  onToggleVoiceOutput: () => void;
  onClearScreenAttach: () => void;
  onSubmitInstruction: (text: string) => void;
  onExecuteAllSteps: () => void;
  onExecuteStep: (step: AgentStep) => void;
  onRecoverStep: (step: AgentStep) => void;
  onOpenBridgeTab: () => void;
}

const RISK_LABEL: Record<RiskLevel, string> = {
  low: 'Baixo risco',
  medium: 'Risco moderado',
  high: 'Aprovação obrigatória',
};

const RISK_COLOR: Record<RiskLevel, string> = {
  low: 'text-emerald-400',
  medium: 'text-amber-400',
  high: 'text-rose-400',
};

const STATUS_TEXT: Record<string, string> = {
  pending: 'Pendente',
  awaiting_approval: 'Aguardando aprovação',
  running: 'Executando',
  completed: 'Concluído',
  failed: 'Falhou',
  aborted: 'Interrompido',
  ready_for_bridge: 'Pronto para ponte .EXE',
};

const QUICK_PROMPTS = [
  'Listar os 10 processos que mais usam memória RAM no Windows 11 e sugerir otimizações seguras para 8 GB.',
  'Criar um script PowerShell que organiza Downloads em subpastas por tipo sem apagar nenhum arquivo.',
  'Gerar código Python Blender MCP para criar um estúdio com iluminação de 3 pontos e uma peça metálica minimalista.',
  'Verificar serviços de inicialização pesados e sugerir quais podem ser adiados com segurança.',
];

export function CommandConsole({
  plan,
  isPlanning,
  isExecuting,
  isListening,
  voiceEnabled,
  thinkingLevel,
  autonomyMode,
  bridgeConnected,
  pendingScreenAttach,
  instruction,
  errorMessage,
  onInstructionChange,
  onThinkingLevelChange,
  onAutonomyModeChange,
  onToggleVoiceInput,
  onToggleVoiceOutput,
  onClearScreenAttach,
  onSubmitInstruction,
  onExecuteAllSteps,
  onExecuteStep,
  onRecoverStep,
  onOpenBridgeTab,
}: CommandConsoleProps) {
  const [showReasoning, setShowReasoning] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!instruction.trim() || isPlanning) return;
    onSubmitInstruction(instruction.trim());
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <div className="flex flex-col h-full max-w-[1040px] mx-auto px-5 sm:px-8 py-6 gap-6">
      {/* Compact control bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-full overflow-hidden border border-slate-700 bg-[#0D131C] shrink-0">
            <img
              src={CORE_IMAGE}
              alt="Núcleo TROPA AI"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-slate-50 truncate">
              TROPA AI · Console autônomo
            </h1>
            <p className="text-xs text-slate-400">
              {bridgeConnected
                ? 'Ponte Windows 11 conectada em 127.0.0.1:8765'
                : 'Modo planejamento e scripts · Ponte local desconectada'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-[#0D131C] border border-slate-800 rounded-lg">
            {(['low', 'medium', 'high'] as ThinkingDepth[]).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => onThinkingLevelChange(level)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  thinkingLevel === level
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {level === 'low' ? 'Rápido' : level === 'medium' ? 'Médio' : 'Alto'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0D131C] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => onAutonomyModeChange('supervised')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                autonomyMode === 'supervised'
                  ? 'bg-slate-800 text-slate-50'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Supervisionado
            </button>
            <button
              type="button"
              onClick={() => onAutonomyModeChange('autonomous')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                autonomyMode === 'autonomous'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Autônomo
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleVoiceOutput}
            className="p-2 rounded-lg border border-slate-800 bg-[#0D131C] text-slate-300 hover:text-slate-50 hover:border-slate-700 transition-colors"
            title={voiceEnabled ? 'Desativar voz do assistente' : 'Ativar voz do assistente'}
            aria-label={voiceEnabled ? 'Desativar voz do assistente' : 'Ativar voz do assistente'}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4 text-sky-400" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="space-y-3">
        {pendingScreenAttach && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-sky-950/30 border border-sky-900/60 text-xs text-sky-200">
            <span>Captura de tela anexada para análise multimodal junto à instrução.</span>
            <button
              type="button"
              onClick={onClearScreenAttach}
              className="text-sky-400 hover:text-sky-200 font-medium whitespace-nowrap"
            >
              Remover
            </button>
          </div>
        )}

        <div className="flex items-end gap-2 bg-[#0D131C] border border-slate-800 focus-within:border-sky-500/70 rounded-xl p-3 transition-colors">
          <textarea
            value={instruction}
            onChange={(e) => onInstructionChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (instruction.trim() && !isPlanning) {
                  onSubmitInstruction(instruction.trim());
                }
              }
            }}
            rows={2}
            placeholder="Descreva a tarefa para o Lenovo AI Agent planejar e executar no Windows 11..."
            className="flex-1 bg-transparent resize-none text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none leading-relaxed"
          />

          <button
            type="button"
            onClick={onToggleVoiceInput}
            className={`p-2.5 rounded-lg border transition-colors shrink-0 ${
              isListening
                ? 'border-rose-500/70 bg-rose-500/15 text-rose-300'
                : 'border-slate-700 bg-[#070B10] text-slate-300 hover:text-slate-50'
            }`}
            title={isListening ? 'Parar ditado por voz' : 'Falar instrução por voz'}
            aria-label={isListening ? 'Parar ditado por voz' : 'Falar instrução por voz'}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <button
            type="submit"
            disabled={!instruction.trim() || isPlanning}
            className="px-4 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>{isPlanning ? 'Planejando...' : 'Executar plano'}</span>
          </button>
        </div>

        {!plan && !isPlanning && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onInstructionChange(prompt)}
                className="text-left px-3.5 py-2.5 rounded-lg border border-slate-800/80 bg-[#0A1017] hover:bg-[#0D131C] hover:border-slate-700 text-xs text-slate-300 leading-relaxed transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}
      </form>

      {errorMessage && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-rose-950/40 border border-rose-900/60 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {/* Planning skeleton */}
      {isPlanning && (
        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-6 space-y-4">
          <p className="text-sm text-sky-300 font-medium">
            Analisando objetivo e estruturando etapas seguras...
          </p>
          <div className="space-y-3">
            <div className="h-4 w-3/4 rounded bg-slate-800/70" />
            <div className="h-4 w-1/2 rounded bg-slate-800/50" />
            <div className="h-16 w-full rounded bg-slate-800/40" />
          </div>
        </div>
      )}

      {/* Plan output */}
      {plan && !isPlanning && (
        <section className="space-y-5">
          <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{plan.modelUsed}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Raciocínio {plan.thinkingLevel === 'high' ? 'alto' : plan.thinkingLevel === 'medium' ? 'médio' : 'rápido'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{plan.steps.length} etapas</span>
                </div>
                <p className="text-sm text-slate-100 leading-relaxed">{plan.assistantMessage}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!bridgeConnected ? (
                  <button
                    type="button"
                    onClick={onOpenBridgeTab}
                    className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-sky-500/60 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                  >
                    Conectar ponte .EXE
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onExecuteAllSteps}
                    disabled={isExecuting}
                    className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{isExecuting ? 'Executando...' : 'Executar plano'}</span>
                  </button>
                )}
              </div>
            </div>

            {plan.needsUserApproval && (
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-amber-950/30 border border-amber-900/60 text-xs text-amber-200">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Este plano contém ações que exigem sua confirmação explícita antes da execução.
                </span>
              </div>
            )}

            {plan.reasoningSummary && (
              <div className="border-t border-slate-800/80 pt-3">
                <button
                  type="button"
                  onClick={() => setShowReasoning((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
                >
                  {showReasoning ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  <span>{showReasoning ? 'Ocultar raciocínio interno' : 'Ver raciocínio interno'}</span>
                </button>
                {showReasoning && (
                  <pre className="mt-2.5 text-xs font-mono text-slate-300 bg-[#070B10] border border-slate-800 rounded-lg p-3.5 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                    {plan.reasoningSummary}
                  </pre>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            {plan.steps.map((step, index) => (
              <div
                key={step.id}
                className="rounded-xl border border-slate-800 bg-[#0A1017] p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-slate-500 tabular-nums">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="text-slate-400">{step.tool}</span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className={`font-medium ${RISK_COLOR[step.riskLevel]}`}>
                        {RISK_LABEL[step.riskLevel]}
                      </span>
                      {step.status && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="text-slate-300">{STATUS_TEXT[step.status] || step.status}</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-100">{step.title}</h3>
                    <p className="text-xs text-slate-400 leading-relaxed">{step.description}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopy(step.id, step.command)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-800 hover:border-slate-700 text-xs text-slate-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      {copiedId === step.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === step.id ? 'Copiado' : 'Copiar'}</span>
                    </button>

                    {bridgeConnected && (
                      <button
                        type="button"
                        onClick={() => onExecuteStep(step)}
                        disabled={isExecuting || step.status === 'running'}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Executar</span>
                      </button>
                    )}

                    {step.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => onRecoverStep(step)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-xs font-medium text-amber-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Corrigir erro</span>
                      </button>
                    )}
                  </div>
                </div>

                {step.command && (
                  <pre className="text-xs font-mono text-sky-200/90 bg-[#070B10] border border-slate-800/90 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-words">
                    {step.command}
                  </pre>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400">
                  <span>Resultado esperado: {step.expectedOutcome}</span>
                  {!step.reversible && (
                    <span className="text-amber-300 font-medium shrink-0">Ação irreversível</span>
                  )}
                </div>

                {step.output && (
                  <pre className="text-xs font-mono text-emerald-300 bg-emerald-950/20 border border-emerald-900/50 rounded-lg p-3 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                    {step.output}
                  </pre>
                )}

                {step.error && (
                  <pre className="text-xs font-mono text-rose-300 bg-rose-950/25 border border-rose-900/50 rounded-lg p-3 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                    {step.error}
                  </pre>
                )}
              </div>
            ))}
          </div>

          {plan.errorRecoveryNote && (
            <p className="text-xs text-slate-400 px-1">
              Contingência: {plan.errorRecoveryNote}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
