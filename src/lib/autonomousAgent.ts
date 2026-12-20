import type {
  AgentPlan,
  AgentStep,
  BridgeConfig,
  PermissionCapability,
  PermissionResolution,
  ThinkingDepth,
} from '../types';
import { executeBridgeAction } from './bridge';
import { mapActionCategoryToPermission } from './permissions';
import { redactSecrets } from './security';

export interface AutonomousLoopOptions {
  plan: AgentPlan;
  bridgeConfig: BridgeConfig;
  thinkingLevel: ThinkingDepth;
  isStopped: () => boolean;
  onStepUpdate: (stepId: string, patch: Partial<AgentStep>) => void;
  onActiveLabel: (label: string | null) => void;
  onRequestPermission: (
    capability: PermissionCapability,
    reason: string,
    detail?: string,
    requiresElevation?: boolean
  ) => Promise<PermissionResolution>;
  onLog: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
  onSignalRef?: (controller: AbortController | null) => void;
  maxRetriesPerStep?: number;
}

export interface AutonomousLoopResult {
  completed: number;
  failed: number;
  aborted: boolean;
  summary: string;
}

function commandMayNeedElevation(command: string): boolean {
  return /runas|administrator|administrador|set-executionpolicy|netsh|reg\s+(add|delete)|sc\s+(config|delete)|diskpart/i.test(
    command || ''
  );
}

/**
 * 8-step autonomous execution loop:
 * Understand -> Plan -> Identify Tools & Check Narrow Permissions ->
 * Execute -> Observe Result -> Detect Errors -> Recover & Retry -> Report Completion.
 */
export async function runAutonomousPlanLoop(
  opts: AutonomousLoopOptions
): Promise<AutonomousLoopResult> {
  const maxRetries = opts.maxRetriesPerStep ?? 1;
  let completed = 0;
  let failed = 0;
  let aborted = false;

  try {
    for (const step of opts.plan.steps) {
      if (opts.isStopped()) {
        aborted = true;
        break;
      }

      const capability = mapActionCategoryToPermission(step.category);
      const needsAdmin = commandMayNeedElevation(step.command);

      // Narrow persistent permission check (zero dialogs for already-approved ordinary capabilities)
      const perm = await opts.onRequestPermission(
        capability,
        `A etapa "${step.title}" precisa usar ${capability}.`,
        step.command,
        needsAdmin
      );

      if (perm === 'deny') {
        opts.onStepUpdate(step.id, {
          status: 'aborted',
          error: 'Permissão negada pelo usuário.',
        });
        opts.onLog(`Etapa bloqueada: ${step.title}`, `Permissão ${capability} negada.`, 'warning');
        failed++;
        continue;
      }

      if (opts.isStopped()) {
        aborted = true;
        break;
      }

      let currentCommand = step.command;
      let succeeded = false;
      let lastError = '';

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (opts.isStopped()) {
          aborted = true;
          break;
        }

        const label = attempt === 0 ? step.title : `Corrigindo: ${step.title}`;
        opts.onActiveLabel(label);
        opts.onStepUpdate(step.id, {
          status: 'running',
          error: undefined,
        });

        const controller = new AbortController();
        opts.onSignalRef?.(controller);

        try {
          const result = await executeBridgeAction(
            opts.bridgeConfig,
            {
              category: step.category,
              command: currentCommand,
              approvedByUser: true,
            },
            controller.signal
          );

          if (result.ok) {
            succeeded = true;
            opts.onStepUpdate(step.id, {
              status: 'completed',
              output: redactSecrets(result.stdout || 'Etapa concluída com sucesso.'),
              executedAt: new Date().toISOString(),
            });
            opts.onLog(`Etapa concluída: ${step.title}`, result.stdout || 'OK', 'success');
            break;
          }

          lastError = redactSecrets(result.stderr || result.error || 'Erro desconhecido.');
          opts.onLog(
            `Falha (tentativa ${attempt + 1}): ${step.title}`,
            lastError,
            attempt < maxRetries ? 'warning' : 'error'
          );

          // Self-healing retry for recoverable failures (never auto-run high-risk fix without approval)
          if (attempt < maxRetries && !opts.isStopped()) {
            const recRes = await fetch('/api/agent/recover', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                step: { ...step, command: currentCommand },
                errorOutput: lastError,
                originalGoal: opts.plan.goal,
                thinkingLevel: opts.thinkingLevel,
              }),
              signal: controller.signal,
            });
            if (recRes.ok) {
              const recData = await recRes.json();
              if (
                recData?.suggestedFixCommand &&
                !recData.requiresApproval &&
                recData.riskLevel !== 'high' &&
                !commandMayNeedElevation(recData.suggestedFixCommand)
              ) {
                currentCommand = String(recData.suggestedFixCommand);
                opts.onLog(
                  `Autocorreção aplicada: ${step.title}`,
                  String(recData.diagnosis || 'Tentando comando corrigido.'),
                  'info'
                );
                continue;
              }
            }
          }
          break;
        } catch (err: any) {
          if (err?.name === 'AbortError' || opts.isStopped()) {
            aborted = true;
            break;
          }
          lastError = redactSecrets(err?.message || 'Erro de comunicação com a ponte local.');
          break;
        } finally {
          opts.onSignalRef?.(null);
        }
      }

      if (aborted) {
        opts.onStepUpdate(step.id, { status: 'aborted', error: 'Interrompido pelo usuário.' });
        break;
      }

      if (succeeded) {
        completed++;
      } else {
        failed++;
        opts.onStepUpdate(step.id, {
          status: 'failed',
          error: lastError || 'Não foi possível concluir a etapa.',
        });
      }
    }
  } finally {
    opts.onActiveLabel(null);
  }

  const total = opts.plan.steps.length;
  const summary = aborted
    ? `Execução interrompida (${completed}/${total} etapas concluídas).`
    : failed === 0
      ? `Concluído: ${completed}/${total} etapas executadas com sucesso.`
      : `Finalizado com alertas: ${completed} concluídas, ${failed} com falha.`;

  return { completed, failed, aborted, summary };
}

export function looksLikePcActionIntent(text: string): boolean {
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\b(abra|abrir|feche|fechar|pesquise no|procure no|execute|powershell|blender|organize|mover arquivo|criar arquivo|crie uma pasta|configuracoes do windows|open |close |launch |search youtube|play video|create folder)\b/.test(
    norm
  );
}
