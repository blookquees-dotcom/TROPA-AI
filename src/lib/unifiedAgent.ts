import type {
  ActionCategory,
  AuthorizedFolderEntry,
  BridgeConfig,
  GeneratedArtifact,
  PendingConfirmation,
  PermissionCapability,
  PermissionResolution,
  TaskProgressStep,
  TaskScreenshot,
  TokenUsageBadge,
  TropaPersistentSettings,
  UnifiedActionItem,
  UnifiedAgentResponse,
  UnifiedExecutionResult,
  YouTubeSearchResult,
} from '../types';
import { executeBridgeAction } from './bridge';
import { createOrSyncAlarm, parseAlarmIntentPtBr, type AlarmRepeatMode } from './alarmEngine';
import { redactSecrets } from './security';

export interface UnifiedAgentContext {
  message: string;
  attachedPaths?: string[];
  conversationId?: string;
  taskId?: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  settings: TropaPersistentSettings;
  bridgeConfig: BridgeConfig;
  bridgeConnected: boolean;
  authorizedFolders: AuthorizedFolderEntry[];
  isStopped: () => boolean;
  signal?: AbortSignal;
  onActiveLabel: (label: string | null) => void;
  onStepsUpdate?: (steps: TaskProgressStep[]) => void;
  onTaskTitle?: (title: string) => void;
  onAppChange?: (appName: string) => void;
  onFileModified?: (filePath: string) => void;
  onCreatedFile?: (filePath: string) => void;
  onBackup?: (backupPath: string) => void;
  onScreenshot?: (shot: TaskScreenshot) => void;
  onArtifact?: (artifact: GeneratedArtifact) => void;
  onTokenUsage?: (usage: TokenUsageBadge) => void;
  onTestResult?: (passed: boolean, label: string) => void;
  onPendingUserAction?: (note: string) => void;
  acquireFileLock?: (filePath: string, ownerTaskId: string) => boolean;
  releaseFileLock?: (filePath: string, ownerTaskId: string) => void;
  onRequestPermission: (
    capability: PermissionCapability,
    reason: string,
    detail?: string,
    requiresElevation?: boolean
  ) => Promise<PermissionResolution>;
  onConfirmAction?: (confirmation: Omit<PendingConfirmation, 'onConfirm' | 'onCancel'>) => Promise<boolean>;
  onLog: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

function getDesktopBridge(): any {
  if (typeof window === 'undefined') return null;
  const d = (window as any).tropaDesktop;
  return d?.isDesktopApp ? d : null;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function mapActionToCapability(action: UnifiedActionItem): PermissionCapability | null {
  switch (action.type) {
    case 'create_folder':
    case 'write_file':
    case 'edit_file':
    case 'read_file':
    case 'list_files':
    case 'copy_file':
    case 'move_file':
    case 'rename_file':
    case 'delete_file':
    case 'create_zip':
    case 'extract_zip':
    case 'create_project':
    case 'analyze_files':
    case 'compare_versions':
      return 'file_access';
    case 'capture_screenshot':
      return 'screen_capture';
    case 'open_url':
    case 'read_webpage':
    case 'web_search':
    case 'youtube_search_play':
    case 'list_tabs':
    case 'switch_tab':
    case 'inspect_tab':
    case 'interact_tab':
      return 'browser_automation';
    case 'launch_app':
    case 'close_app':
    case 'open_editor':
    case 'media_control':
    case 'system_power':
    case 'list_windows':
    case 'focus_window':
      return 'app_launching';
    case 'run_command':
    case 'mcp_call_tool':
      return 'powershell';
    case 'bridge_step': {
      const cat = String(action.params?.category || '');
      if (cat === 'mouse_keyboard') return 'mouse_keyboard';
      if (cat === 'browser') return 'browser_automation';
      if (cat === 'files') return 'file_access';
      if (cat === 'apps') return 'app_launching';
      return 'powershell';
    }
    default:
      return null;
  }
}

export function looksLikeUnifiedActionIntent(text: string): boolean {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // Questions asking for explanations/memory should stay on the ultra-fast streaming chat path
  if (/^(o que|qual|quais|quem|quando|onde|por que|como|voce lembra|lembra|me explica|explique)\b/.test(norm)) {
    if (!/\b(youtube|pasta|arquivo|zip|janela|janelas|aba|abas|powershell|cmd|terminal|notepad|chrome|edge|vscode|brackets|roblox|spotify|calculadora|mcp)\b/.test(norm)) {
      return false;
    }
  }

  return /\b(abra|abrir|abre|feche|fechar|fecha|toque|tocar|toca|reproduza|reproduzir|coloca|coloque|pausa|pausar|pause|retoma|retomar|continua|continuar|proxima musica|proxima faixa|musica anterior|faixa anterior|avanca|voltar musica|volume|aumenta o som|abaixa o som|muta|silencia|youtube|musica|spotify|github|alarme|alarm|despertador|acordar|pesquise no|pesquisa no|procure no|procura no|busque no|busca no|leia a pagina|ler pagina|leia esse site|leia este site|ler site|resuma o site|resuma esse site|resuma este site|inspecione a aba|inspecionar aba|inspecione a pagina|clique no|clicar no|preencha o|preencher o|execute|executar|rode|rodar|powershell|terminal|cmd|vscode|vs code|brackets|cursor|roblox|chrome|edge|firefox|brave|discord|notepad|bloco de notas|calculadora|explorer|organize|organizar|organiza|copia o arquivo|copie o arquivo|copiar arquivo|mova o arquivo|move o arquivo|mover arquivo|renomeia|renomeie|renomear|crie uma pasta|cria uma pasta|criar pasta|crie um arquivo|cria um arquivo|criar arquivo|crie um projeto|cria um projeto|criar projeto|crie uma ilha|cria uma ilha|desligue o|desliga o|desligar o|reinicie o|reinicia o|reiniciar o|bloqueie o pc|bloqueia o pc|compacte|compactar|compacta|extraia|extrair|extrai|descompacte|descompacta|gerar zip|gera zip|criar zip|cria zip|liste os arquivos|lista os arquivos|listar arquivos|liste as abas|lista as abas|listar abas|troca de aba|troque de aba|trocar de aba|muda de aba|mude de aba|mudar de aba|janelas abertas|apague o arquivo|apaga o arquivo|exclua o arquivo|exclui o arquivo|delete o arquivo|deleta o arquivo|print|screenshot|captura de tela|capture a tela|tirar print|tira print|comparar versoes|compare as versoes|diff|backup|restaurar backup|mcp|open |close |play |pause |resume |next track|previous track|volume |launch |shutdown|restart|search youtube|create folder|create file|create project|create zip|extract zip|list windows|focus window|list tabs|switch tab|read webpage|inspect tab|interact tab|screenshot|compare versions)\b/.test(
    norm
  );
}

/**
 * Single centralized AI + tool executor shared by BOTH Chat AND Live Call.
 */
export async function runUnifiedAgentRequest(
  ctx: UnifiedAgentContext
): Promise<UnifiedExecutionResult> {
  const desktop = getDesktopBridge();
  const isDesktopApp = Boolean(desktop);

  // Strict local-only path: never calls external cloud APIs!
  if (ctx.settings.selectedAiProvider === 'local') {
    const modelId = ctx.settings.selectedAiModel;
    ctx.onActiveLabel('Processando localmente...');
    const res = await fetch('/api/agent/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: ctx.message,
        aiProvider: 'local',
        aiModel: modelId,
        attachedPaths: ctx.attachedPaths || [],
        history: ctx.history,
        language: ctx.settings.language,
      }),
      signal: ctx.signal,
    });
    if (!res.ok || !res.body) {
      const errData = await res.json().catch(() => ({}));
      const err: any = new Error(errData?.error || 'Erro ao comunicar com o runtime local (Ollama).');
      if (errData?.code) err.code = errData.code;
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let reply = '';
    let usedModel = modelId;
    let warningMsg: string | undefined;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split(/\r?\n/);
      sseBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        try {
          const evt = JSON.parse(trimmed.slice(5).trim());
          if (evt.type === 'error') {
            const err: any = new Error(evt.error || 'Erro no modelo local.');
            if (evt.code) err.code = evt.code;
            throw err;
          }
          if (evt.type === 'warning' && typeof evt.text === 'string') {
            warningMsg = warningMsg ? `${warningMsg} · ${evt.text}` : evt.text;
          }
          if (evt.type === 'delta' && typeof evt.text === 'string') reply += evt.text;
          if (evt.type === 'done') {
            if (evt.model) usedModel = String(evt.model);
            if (typeof evt.warning === 'string' && !warningMsg) warningMsg = evt.warning;
          }
        } catch (parseErr: any) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
    }
    const finalMsg = reply.trim() || 'Resposta vazia recebida do modelo local.';
    return {
      assistantMessage: finalMsg,
      spokenSummary: finalMsg.slice(0, 220),
      mode: 'chat',
      steps: [],
      artifacts: [],
      screenshots: [],
      modifiedFiles: [],
      createdFiles: [],
      backups: [],
      testsPassed: [],
      testsFailed: [],
      pendingUserActions: [],
      youtubeResult: null,
      openedUrls: [],
      aborted: false,
      summary: 'Processado localmente no computador.',
      ...(warningMsg ? { warning: warningMsg } : {}),
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        tier: 'local',
        modelUsed: usedModel,
        provider: 'local',
      },
    };
  }

  ctx.onActiveLabel('Analisando solicitação...');
  const res = await fetch('/api/agent/execute-unified', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: ctx.message,
      attachedPaths: ctx.attachedPaths || [],
      history: ctx.history.slice(-16),
      aiProvider: ctx.settings.selectedAiProvider,
      aiModel: ctx.settings.selectedAiModel,
      autoModelRouting: ctx.settings.autoModelRouting,
      economyAiProvider: ctx.settings.economyAiProvider,
      economyAiModel: ctx.settings.economyAiModel,
      codingAiProvider: ctx.settings.codingAiProvider,
      codingAiModel: ctx.settings.codingAiModel,
      fallbackAiProvider: ctx.settings.fallbackAiProvider,
      fallbackAiModel: ctx.settings.fallbackAiModel,
      conversationId: ctx.conversationId,
      taskId: ctx.taskId,
      thinkingLevel: ctx.settings.thinkingLevel,
      language: ctx.settings.language,
      isDesktopApp,
      bridgeConnected: ctx.bridgeConnected,
      authorizedFolders: ctx.authorizedFolders.map((f) => f.path),
    }),
    signal: ctx.signal,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    ctx.onActiveLabel(null);
    const err: any = new Error(
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Erro do servidor (HTTP ${res.status}). Verifique a chave de IA em Configurações.`
    );
    err.code = data?.code || 'REQUEST_FAILED';
    err.status = res.status;
    throw err;
  }

  const plan = data as UnifiedAgentResponse;
  const actions: UnifiedActionItem[] = Array.isArray(plan.actions) ? plan.actions : [];
  const artifacts: GeneratedArtifact[] = [];
  const screenshots: TaskScreenshot[] = [];
  const modifiedFiles: string[] = [];
  const createdFiles: string[] = [];
  const backups: string[] = [];
  const testsPassed: string[] = [];
  const testsFailed: string[] = [];
  const pendingUserActions: string[] = [];
  const openedUrls: string[] = [];
  const heldLocks: string[] = [];
  let currentApp: string | undefined;
  let youtubeResult: YouTubeSearchResult | null = null;
  let aborted = false;

  const taskTitle = plan.taskTitle || undefined;
  if (taskTitle) ctx.onTaskTitle?.(taskTitle);

  const rawUsage = (data as any)?.usage;
  const usage: TokenUsageBadge | undefined =
    rawUsage && typeof rawUsage.totalTokens === 'number'
      ? {
          promptTokens: Number(rawUsage.promptTokens || 0),
          completionTokens: Number(rawUsage.completionTokens || 0),
          totalTokens: Number(rawUsage.totalTokens || 0),
          estimatedCostUsd: Number(rawUsage.estimatedCostUsd || 0),
          tier: rawUsage.tier === 'paid' || rawUsage.tier === 'custom' ? rawUsage.tier : 'free_tier',
          modelUsed: String(plan.modelUsed || ctx.settings.selectedAiModel),
          provider: String(plan.provider || ctx.settings.selectedAiProvider),
          warning: typeof data?.warning === 'string' ? data.warning : undefined,
          fallbackFrom: typeof data?.fallbackFrom === 'string' ? data.fallbackFrom : undefined,
        }
      : undefined;
  if (usage) ctx.onTokenUsage?.(usage);

  const steps: TaskProgressStep[] = actions.map((act) => ({
    id: act.id,
    title: act.title,
    toolLabel: act.toolLabel || act.type,
    status: 'pending',
  }));
  if (steps.length > 0) ctx.onStepsUpdate?.([...steps]);

  const setStep = (idx: number, patch: Partial<TaskProgressStep>) => {
    const prev = steps[idx];
    const now = new Date().toISOString();
    steps[idx] = {
      ...prev,
      ...patch,
      startedAt: patch.status === 'running' && !prev.startedAt ? now : prev.startedAt,
      finishedAt:
        patch.status === 'completed' || patch.status === 'failed' || patch.status === 'aborted'
          ? now
          : prev.finishedAt,
    };
    ctx.onStepsUpdate?.([...steps]);
  };

  const trackApp = (appName: string) => {
    currentApp = appName;
    ctx.onAppChange?.(appName);
  };
  const trackCreated = (p: string) => {
    if (!p) return;
    if (!createdFiles.includes(p)) createdFiles.push(p);
    ctx.onCreatedFile?.(p);
  };
  const trackModified = (p: string) => {
    if (!p) return;
    if (!modifiedFiles.includes(p)) modifiedFiles.push(p);
    ctx.onFileModified?.(p);
  };
  const trackBackup = (p: string) => {
    if (!p) return;
    if (!backups.includes(p)) backups.push(p);
    ctx.onBackup?.(p);
  };
  const trackShot = (shot: TaskScreenshot) => {
    screenshots.push(shot);
    ctx.onScreenshot?.(shot);
  };
  const trackArtifact = (art: GeneratedArtifact) => {
    artifacts.push(art);
    ctx.onArtifact?.(art);
  };
  const trackPending = (note: string) => {
    if (!note) return;
    if (!pendingUserActions.includes(note)) pendingUserActions.push(note);
    ctx.onPendingUserAction?.(note);
  };

  const ownerTaskId = ctx.taskId || `task-${Date.now()}`;
  const ensureLock = (filePath: string) => {
    if (!filePath || !ctx.acquireFileLock) return;
    if (heldLocks.includes(filePath)) return;
    const locked = ctx.acquireFileLock(filePath, ownerTaskId);
    if (!locked) {
      throw new Error(
        `O arquivo "${filePath}" está sendo modificado por outra tarefa em andamento. Aguarde concluir ou pare a outra tarefa.`
      );
    }
    heldLocks.push(filePath);
  };

  let completedCount = 0;
  let failedCount = 0;
  const extraReportLines: string[] = [];

  try {
    for (let i = 0; i < actions.length; i++) {
      if (ctx.isStopped() || ctx.signal?.aborted) {
        aborted = true;
        setStep(i, { status: 'aborted', error: 'Interrompido pelo usuário.' });
        continue;
      }

      const action = actions[i];
      ctx.onActiveLabel(`${action.title} (${action.toolLabel})`);

      // Permission check
      const cap = mapActionToCapability(action);
      if (cap) {
        const perm = await ctx.onRequestPermission(
          cap,
          `A etapa "${action.title}" solicitou acesso a ${cap}.`,
          action.description || action.target || JSON.stringify(action.params).slice(0, 200),
          action.riskLevel === 'high'
        );
        if (perm === 'deny') {
          setStep(i, { status: 'aborted', error: 'Permissão negada pelo usuário.' });
          ctx.onLog(`Ação bloqueada: ${action.title}`, `Permissão ${cap} negada.`, 'warning');
          failedCount++;
          continue;
        }
      }

      // Mandatory explicit confirmation for destructive/irreversible/high-risk steps
      if (action.requiresConfirmation && ctx.onConfirmAction) {
        setStep(i, { status: 'awaiting_confirmation' });
        const confirmed = await ctx.onConfirmAction({
          id: `confirm-${action.id}-${Date.now()}`,
          kind: 'step',
          title: `Confirmar ação: ${action.title}`,
          description: action.description || 'Esta ação exige sua autorização explícita.',
          riskLabel: action.riskLevel === 'high' ? 'Ação crítica / irreversível' : 'Requer confirmação',
          details: [
            { label: 'Ferramenta', value: action.toolLabel || action.type },
            { label: 'Detalhes', value: redactSecrets(JSON.stringify(action.params).slice(0, 400)) },
          ],
          confirmLabel: 'Confirmar e executar',
        });
        if (!confirmed) {
          setStep(i, { status: 'aborted', error: 'Cancelado pelo usuário.' });
          ctx.onLog(`Ação cancelada: ${action.title}`, 'Confirmação recusada.', 'security');
          failedCount++;
          continue;
        }
      }

      if (ctx.isStopped() || ctx.signal?.aborted) {
        aborted = true;
        setStep(i, { status: 'aborted', error: 'Interrompido pelo usuário.' });
        continue;
      }

      setStep(i, { status: 'running', error: undefined });

      try {
        switch (action.type) {
          case 'create_folder': {
            const p = String(action.params.path || action.target || '').trim();
            const r = await fetch('/api/workspace/folder', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao criar pasta.');
            setStep(i, { status: 'completed', detail: `Pasta criada: ${d.folder?.relativePath || p}` });
            ctx.onLog('Pasta criada', d.folder?.relativePath || p, 'success');
            completedCount++;
            break;
          }

          case 'write_file':
          case 'edit_file': {
            const p = String(action.params.path || action.target || '').trim();
            ensureLock(p);
            const content = String(action.params.content ?? '');
            const r = await fetch('/api/workspace/file', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p, content, backupOnOverwrite: true }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao salvar arquivo.');
            if (d.artifact) trackArtifact(d.artifact);
            if (d.backupPath) {
              trackBackup(String(d.backupPath));
              trackModified(p);
            } else {
              trackCreated(p);
            }
            const note = d.backupPath ? ` (backup salvo em ${d.backupPath})` : '';
            setStep(i, { status: 'completed', detail: `Salvo: ${p}${note}` });
            ctx.onLog('Arquivo salvo', `${p}${note}`, 'success');
            completedCount++;
            break;
          }

          case 'read_file': {
            const p = String(action.params.path || action.target || '').trim();
            const r = await fetch('/api/workspace/read', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao ler arquivo.');
            const snippet = d.file?.textContent
              ? d.file.textContent.slice(0, 1200)
              : d.file?.note || 'Arquivo lido.';
            setStep(i, { status: 'completed', detail: `${d.file?.name || p} (${d.file?.size || 0} bytes)` });
            extraReportLines.push(`Conteúdo de \`${p}\`: ${snippet.slice(0, 320)}${snippet.length > 320 ? '…' : ''}`);
            completedCount++;
            break;
          }

          case 'list_files': {
            const p = String(action.params.path || '');
            const r = await fetch(`/api/workspace/files?path=${encodeURIComponent(p)}`, {
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao listar arquivos.');
            const list = Array.isArray(d.files) ? d.files : [];
            setStep(i, { status: 'completed', detail: `${list.length} item(ns) no workspace` });
            if (list.length > 0) {
              extraReportLines.push(
                `Arquivos no workspace (${list.length}): ${list
                  .slice(0, 15)
                  .map((f: any) => f.relativePath)
                  .join(', ')}`
              );
            }
            completedCount++;
            break;
          }

          case 'delete_file': {
            const p = String(action.params.path || action.target || '').trim();
            const permanent = action.params.permanent === true;
            const r = await fetch('/api/workspace/delete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p, permanent, confirmedByUser: permanent }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao excluir item.');
            setStep(i, {
              status: 'completed',
              detail: d.mode === 'trash' ? `Movido para lixeira recuperável (${d.trashedPath})` : `Excluído permanentemente: ${p}`,
            });
            ctx.onLog('Item removido', `${p} (${d.mode})`, 'warning');
            completedCount++;
            break;
          }

          case 'create_zip': {
            const sourcePaths = Array.isArray(action.params.sourcePaths)
              ? action.params.sourcePaths
              : action.target
                ? [action.target]
                : [];
            const outputName = action.params.outputName ? String(action.params.outputName) : undefined;
            const r = await fetch('/api/workspace/zip', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourcePaths, outputName }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao criar ZIP.');
            if (d.artifact) artifacts.push(d.artifact);
            setStep(i, {
              status: 'completed',
              detail: `ZIP criado: ${d.artifact?.name} (${d.fileCount || 0} arquivo(s))`,
            });
            ctx.onLog('ZIP gerado', d.artifact?.name || 'arquivo.zip', 'success');
            completedCount++;
            break;
          }

          case 'extract_zip': {
            const zipPath = String(action.params.zipPath || action.target || '').trim();
            const destinationFolder = action.params.destinationFolder
              ? String(action.params.destinationFolder)
              : undefined;
            const r = await fetch('/api/workspace/extract', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ zipPath, destinationFolder }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao extrair ZIP.');
            setStep(i, {
              status: 'completed',
              detail: `${d.extractedFiles?.length || 0} arquivo(s) extraídos em ${d.destinationPath}`,
            });
            ctx.onLog('ZIP extraído com segurança', d.destinationPath, 'success');
            completedCount++;
            break;
          }

          case 'create_project': {
            const projectName = String(action.params.projectName || action.target || `projeto-${Date.now()}`);
            const files = Array.isArray(action.params.files) ? action.params.files : [];
            const zipOutput = action.params.zipOutput !== false;
            const r = await fetch('/api/workspace/project', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ projectName, files, zipOutput }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao criar projeto.');
            if (d.zipArtifact) {
              trackArtifact(d.zipArtifact);
            } else if (Array.isArray(d.createdFiles)) {
              d.createdFiles.slice(0, 4).forEach((art: GeneratedArtifact) => trackArtifact(art));
            }
            if (Array.isArray(d.createdFiles)) {
              d.createdFiles.forEach((f: any) => {
                if (f?.relativePath) trackCreated(String(f.relativePath));
              });
            }
            if (Array.isArray(d.backups)) {
              d.backups.forEach((b: any) => trackBackup(String(b)));
            }
            const bakNote = d.backupCount ? ` · ${d.backupCount} backup(s) criado(s)` : '';
            setStep(i, {
              status: 'completed',
              detail: `Projeto "${projectName}" criado com ${d.createdFiles?.length || 0} arquivo(s)${bakNote}`,
            });
            ctx.onLog('Projeto criado', projectName, 'success');
            completedCount++;
            break;
          }

          case 'analyze_files': {
            const paths = Array.isArray(action.params.paths)
              ? action.params.paths
              : ctx.attachedPaths || [];
            const r = await fetch('/api/workspace/analyze', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                paths,
                prompt: action.params.prompt || ctx.message,
                aiProvider: ctx.settings.selectedAiProvider,
                aiModel: ctx.settings.selectedAiModel,
              }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao analisar arquivos.');
            if (d.analysis) extraReportLines.push(String(d.analysis));
            setStep(i, { status: 'completed', detail: `${paths.length} arquivo(s) analisado(s)` });
            completedCount++;
            break;
          }

          case 'copy_file': {
            const sourcePath = String(action.params.sourcePath || action.params.from || '').trim();
            const destinationPath = String(action.params.destinationPath || action.params.to || '').trim();
            const r = await fetch('/api/workspace/copy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourcePath, destinationPath }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao copiar item.');
            if (d.artifact) artifacts.push(d.artifact);
            setStep(i, { status: 'completed', detail: `Copiado para ${destinationPath}` });
            completedCount++;
            break;
          }

          case 'move_file': {
            const sourcePath = String(action.params.sourcePath || action.params.from || '').trim();
            const destinationPath = String(action.params.destinationPath || action.params.to || '').trim();
            const r = await fetch('/api/workspace/move', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourcePath, destinationPath }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao mover item.');
            if (d.artifact) artifacts.push(d.artifact);
            setStep(i, { status: 'completed', detail: `Movido para ${destinationPath}` });
            completedCount++;
            break;
          }

          case 'rename_file': {
            const sourcePath = String(action.params.sourcePath || action.params.path || '').trim();
            const newName = String(action.params.newName || action.params.name || '').trim();
            const r = await fetch('/api/workspace/rename', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourcePath, newName }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao renomear item.');
            if (d.artifact) artifacts.push(d.artifact);
            setStep(i, { status: 'completed', detail: `Renomeado para ${d.to || newName}` });
            completedCount++;
            break;
          }

          case 'youtube_search_play': {
            const query = String(action.params.query || action.target || '').trim();
            const artist = action.params.artist ? String(action.params.artist).trim() : undefined;
            const version = action.params.version ? String(action.params.version).trim() : undefined;
            const newTab = Boolean(action.params.newTab === true);
            const r = await fetch('/api/tools/youtube-search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query, artist, version }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.result) throw new Error(d?.error || 'Falha ao buscar no YouTube.');
            youtubeResult = d.result as YouTubeSearchResult;
            const targetUrl = youtubeResult.bestMatch?.url || youtubeResult.searchUrl;
            if (desktop?.openExternalUrl && isSafeHttpUrl(targetUrl)) {
              const openRes = await desktop.openExternalUrl(targetUrl, {
                newTab,
                tabKey: 'youtube',
              });
              if (openRes?.ok) {
                openedUrls.push(targetUrl);
                setStep(i, {
                  status: 'completed',
                  detail: youtubeResult.bestMatch
                    ? `${openRes.reused ? 'Mesma aba atualizada' : 'Aberto'}: ${youtubeResult.bestMatch.title}`
                    : `${openRes.reused ? 'Busca na mesma aba' : 'Busca aberta'}: ${youtubeResult.query}`,
                });
              } else {
                setStep(i, {
                  status: 'completed',
                  detail: youtubeResult.bestMatch
                    ? `Encontrado: ${youtubeResult.bestMatch.title} (clique para abrir)`
                    : 'Link de busca pronto abaixo',
                });
              }
            } else {
              // Web fallback: reuse a named browser window/tab ('tropa_youtube') unless user requested a new tab
              openedUrls.push(targetUrl);
              setStep(i, {
                status: 'completed',
                detail: youtubeResult.bestMatch
                  ? `Encontrado: ${youtubeResult.bestMatch.title} (${youtubeResult.bestMatch.matchScore}% compatibilidade)`
                  : 'Link de busca do YouTube pronto abaixo',
              });
            }
            ctx.onLog('YouTube pesquisado', youtubeResult.query, 'success');
            completedCount++;
            break;
          }

          case 'open_url':
          case 'web_search': {
            const url =
              action.type === 'web_search'
                ? `https://www.google.com/search?q=${encodeURIComponent(String(action.params.query || action.target || ''))}`
                : String(action.params.url || action.target || '').trim();
            const newTab = Boolean(action.params.newTab === true);
            if (!isSafeHttpUrl(url)) throw new Error(`URL inválida ou não permitida: ${url}`);
            if (desktop?.openExternalUrl) {
              const openRes = await desktop.openExternalUrl(url, { newTab });
              if (!openRes?.ok) throw new Error(openRes?.error || 'Falha ao abrir URL.');
              openedUrls.push(url);
              setStep(i, {
                status: 'completed',
                detail: `${openRes.reused ? 'Mesma aba atualizada' : 'Aberto'}: ${url}`,
              });
            } else {
              openedUrls.push(url);
              setStep(i, { status: 'completed', detail: `Link pronto: ${url}` });
            }
            ctx.onLog('Navegação web', url, 'info');
            completedCount++;
            break;
          }

          case 'read_webpage': {
            const url = String(action.params.url || action.target || '').trim();
            if (desktop?.readActiveTab && (!url || url === 'active')) {
              const tabRes = await desktop.readActiveTab();
              if (!tabRes?.ok) throw new Error(tabRes?.error || 'Nenhuma aba ativa para ler.');
              setStep(i, { status: 'completed', detail: `Aba lida: ${tabRes.title || tabRes.url}` });
              extraReportLines.push(`### ${tabRes.title || tabRes.url}\n${String(tabRes.text || '').slice(0, 2200)}`);
              completedCount++;
              break;
            }
            const r = await fetch('/api/web/read', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Falha ao ler a página web.');
            setStep(i, { status: 'completed', detail: `Página lida: ${d.title || url}` });
            extraReportLines.push(`### ${d.title || url}\n${String(d.text || '').slice(0, 2200)}`);
            completedCount++;
            break;
          }

          case 'list_tabs': {
            if (!desktop?.listTabs) {
              throw new Error('O gerenciamento de abas internas está disponível no app desktop TROPA AI (.EXE).');
            }
            const tr = await desktop.listTabs();
            const list = Array.isArray(tr?.tabs) ? tr.tabs : [];
            setStep(i, { status: 'completed', detail: `${list.length} aba(s) aberta(s)` });
            if (list.length > 0) {
              extraReportLines.push(
                `Abas abertas:\n${list
                  .map((t: any) => `- **${t.title || 'Sem título'}** (${t.id})${t.active ? ' — ativa' : ''}`)
                  .join('\n')}`
              );
            }
            completedCount++;
            break;
          }

          case 'switch_tab': {
            const tabId = String(action.params.tabId || action.target || '').trim();
            if (!desktop?.switchTab) {
              throw new Error('Alternar abas gerenciadas está disponível no app desktop TROPA AI (.EXE).');
            }
            const sr = await desktop.switchTab(tabId);
            if (!sr?.ok) throw new Error(sr?.error || 'Aba não encontrada.');
            trackApp('Navegador interno');
            setStep(i, { status: 'completed', detail: `Aba ativa: ${sr.title || tabId}` });
            completedCount++;
            break;
          }

          case 'inspect_tab': {
            if (!desktop?.inspectTab) {
              throw new Error('Inspecionar elementos da aba exige o app desktop TROPA AI (.EXE).');
            }
            const tabId = action.params.tabId ? String(action.params.tabId) : undefined;
            const ir = await desktop.inspectTab(tabId);
            if (!ir?.ok) throw new Error(ir?.error || 'Não foi possível inspecionar a aba.');
            trackApp('Navegador interno');
            const buttons = Array.isArray(ir.buttons) ? ir.buttons.length : 0;
            const links = Array.isArray(ir.links) ? ir.links.length : 0;
            const inputs = Array.isArray(ir.inputs) ? ir.inputs.length : 0;
            const media = Array.isArray(ir.media) ? ir.media.length : 0;
            setStep(i, {
              status: 'completed',
              detail: `${ir.title || ir.url || 'Aba'}: ${buttons} botão(ões), ${links} link(s), ${inputs} campo(s), ${media} mídia(s)`,
            });
            extraReportLines.push(
              `Inspeção da aba **${ir.title || ir.url}**: ${buttons} botão(ões), ${links} link(s), ${inputs} campo(s) (senhas omitidas por segurança), ${media} elemento(s) de mídia.`
            );
            completedCount++;
            break;
          }

          case 'interact_tab': {
            if (!desktop?.interactTab) {
              throw new Error('Interagir com elementos da aba exige o app desktop TROPA AI (.EXE).');
            }
            const interaction = String(action.params.action || action.params.interaction || '').trim();
            const selector = action.params.selector ? String(action.params.selector) : undefined;
            const text = action.params.text ? String(action.params.text) : undefined;
            const value = action.params.value !== undefined ? String(action.params.value) : undefined;
            const url = action.params.url ? String(action.params.url) : undefined;
            const tabId = action.params.tabId ? String(action.params.tabId) : undefined;
            const ir = await desktop.interactTab({
              tabId,
              action: interaction,
              selector,
              text,
              value,
              url,
            });
            if (!ir?.ok) throw new Error(ir?.error || 'Falha ao interagir com a aba.');
            trackApp('Navegador interno');
            setStep(i, {
              status: 'completed',
              detail: ir.message || `Interação "${interaction}" concluída${ir.url ? ` (${ir.url})` : ''}`,
            });
            if (ir.url) openedUrls.push(String(ir.url));
            completedCount++;
            break;
          }

          case 'capture_screenshot': {
            if (!desktop?.captureScreenshot) {
              trackPending('Capturas reais da tela/app exigem o app desktop TROPA AI (.EXE) no Windows 11.');
              throw new Error('A captura nativa de tela/app está disponível no app desktop TROPA AI (.EXE).');
            }
            const phaseRaw = String(action.params.phase || 'step');
            const phase: TaskScreenshot['phase'] =
              phaseRaw === 'before' || phaseRaw === 'after' || phaseRaw === 'manual' ? phaseRaw : 'step';
            const label = String(action.params.label || action.title || 'Captura de tela');
            const target = action.params.target === 'active_tab' ? 'active_tab' : 'screen';
            const cap = await desktop.captureScreenshot({ target, label });
            if (!cap?.ok || !cap?.dataUrl) {
              throw new Error(cap?.error || 'Não foi possível capturar a tela.');
            }
            const saveRes = await fetch('/api/workspace/screenshots', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                label,
                phase,
                dataUrl: cap.dataUrl,
                sourceTitle: cap.sourceTitle,
                projectFolder: action.params.projectFolder ? String(action.params.projectFolder) : undefined,
              }),
              signal: ctx.signal,
            });
            const saved = await saveRes.json().catch(() => ({}));
            const shot: TaskScreenshot = {
              id: saved?.screenshot?.id || `shot-${Date.now()}`,
              label,
              phase,
              dataUrl: saveRes.ok && saved?.screenshot?.url ? undefined : cap.dataUrl,
              url: saved?.screenshot?.url || undefined,
              relativePath: saved?.screenshot?.relativePath,
              savedInProject: Boolean(saveRes.ok && saved?.screenshot?.relativePath),
              sourceTitle: cap.sourceTitle,
              capturedAt: saved?.screenshot?.capturedAt || new Date().toISOString(),
            };
            trackShot(shot);
            setStep(i, {
              status: 'completed',
              detail: shot.savedInProject
                ? `Captura salva (${shot.relativePath})`
                : 'Captura realizada nesta sessão.',
            });
            ctx.onLog('Captura realizada', label, 'info');
            completedCount++;
            break;
          }

          case 'compare_versions': {
            const p = String(action.params.path || action.target || '').trim();
            const r = await fetch('/api/workspace/diff', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Não foi possível comparar versões.');
            if (!d.hasBackup) {
              setStep(i, { status: 'completed', detail: `Sem backup anterior para ${p}.` });
              extraReportLines.push(`Nenhum backup anterior encontrado para \`${p}\`.`);
            } else {
              const summaryText =
                d.summary ||
                `${d.changedLines || 0} linha(s) alterada(s) comparado a \`${d.backupPath}\``;
              setStep(i, { status: 'completed', detail: summaryText });
              extraReportLines.push(
                `Comparação de \`${p}\` (${summaryText}):\n\`\`\`diff\n${String(d.diff || '').slice(0, 2400)}\n\`\`\``
              );
              trackBackup(String(d.backupPath));
            }
            completedCount++;
            break;
          }

          case 'open_editor': {
            const editor = String(action.params.editor || action.params.app || 'vscode').trim().toLowerCase();
            const targetPath = action.params.path ? String(action.params.path).trim() : undefined;
            if (!desktop?.openEditor) {
              trackPending(`Abra manualmente o editor ${editor}${targetPath ? ` em "${targetPath}"` : ''} no app desktop Windows.`);
              throw new Error('Abrir editores locais (VS Code, Cursor, Brackets) exige o app desktop TROPA AI (.EXE).');
            }
            const er = await desktop.openEditor({ editor, path: targetPath });
            if (!er?.ok) throw new Error(er?.error || `Não foi possível abrir "${editor}".`);
            trackApp(er.editor || editor);
            setStep(i, { status: 'completed', detail: `Editor aberto: ${er.editor || editor}` });
            ctx.onLog('Editor aberto', `${er.editor || editor}${targetPath ? ` · ${targetPath}` : ''}`, 'success');
            completedCount++;
            break;
          }

          case 'launch_app': {
            const appName = String(action.params.app || action.target || '').trim();
            if (desktop?.launchApp) {
              const lr = await desktop.launchApp(appName);
              if (!lr?.ok) throw new Error(lr?.error || `Não foi possível abrir "${appName}".`);
              trackApp(lr.app || appName);
              setStep(i, { status: 'completed', detail: `Aplicativo iniciado: ${lr.app || appName}` });
              ctx.onLog('Aplicativo aberto', appName, 'success');
              completedCount++;
            } else if (ctx.bridgeConnected) {
              const br = await executeBridgeAction(
                ctx.bridgeConfig,
                { category: 'apps', command: `Start-Process "${appName.replace(/"/g, '')}"`, approvedByUser: true },
                ctx.signal
              );
              if (!br.ok) throw new Error(br.stderr || br.error || 'Falha ao abrir app via ponte.');
              setStep(i, { status: 'completed', detail: `Iniciado via Ponte .EXE: ${appName}` });
              completedCount++;
            } else {
              throw new Error(
                `Para abrir aplicativos nativos do Windows ("${appName}"), execute no app desktop TROPA AI (.EXE) ou conecte a Ponte local.`
              );
            }
            break;
          }

          case 'close_app': {
            const appName = String(action.params.app || action.target || '').trim();
            if (desktop?.closeApp) {
              const cr = await desktop.closeApp(appName);
              if (!cr?.ok) throw new Error(cr?.error || `Não foi possível fechar "${appName}".`);
              setStep(i, { status: 'completed', detail: `Aplicativo encerrado: ${cr.process || appName}` });
              ctx.onLog('Aplicativo fechado', appName, 'info');
              completedCount++;
            } else {
              throw new Error(`Para fechar aplicativos do Windows ("${appName}"), execute no app desktop TROPA AI (.EXE).`);
            }
            break;
          }

          case 'media_control': {
            const mediaAction = String(action.params.action || action.target || 'play_pause').trim();
            if (desktop?.mediaControl) {
              const mr = await desktop.mediaControl(mediaAction);
              if (!mr?.ok) throw new Error(mr?.error || 'Não foi possível enviar o comando de mídia.');
              setStep(i, { status: 'completed', detail: `Controle de mídia enviado: ${mediaAction}` });
              ctx.onLog('Mídia', mediaAction, 'success');
              completedCount++;
            } else {
              throw new Error('O controle de reprodução/volume do Windows exige o app desktop TROPA AI (.EXE).');
            }
            break;
          }

          case 'system_power': {
            const powerAction = String(action.params.action || '').trim().toLowerCase();
            if (!desktop?.systemPower) {
              throw new Error('Comandos de energia do Windows (desligar/reiniciar/bloquear) exigem o app desktop TROPA AI (.EXE).');
            }
            const pr = await desktop.systemPower({
              action: powerAction,
              confirmedByUser: true,
            });
            if (!pr?.ok) throw new Error(pr?.error || 'Não foi possível executar ação de energia.');
            setStep(i, { status: 'completed', detail: pr.message || `Ação executada: ${powerAction}` });
            ctx.onLog('Energia do sistema', powerAction, 'warning');
            completedCount++;
            break;
          }

          case 'list_windows': {
            if (desktop?.listWindows) {
              const wr = await desktop.listWindows();
              if (!wr?.ok) throw new Error(wr?.error || 'Não foi possível listar janelas.');
              const list = Array.isArray(wr.windows) ? wr.windows : [];
              setStep(i, { status: 'completed', detail: `${list.length} janela(s) aberta(s)` });
              if (list.length > 0) {
                extraReportLines.push(
                  `Janelas abertas:\n${list
                    .slice(0, 15)
                    .map((w: any) => `- **${w.processName}**: ${w.title}`)
                    .join('\n')}`
                );
              }
              completedCount++;
            } else {
              throw new Error('A listagem de janelas abertas exige o app desktop TROPA AI no Windows 11.');
            }
            break;
          }

          case 'focus_window': {
            const titleContains = String(action.params.titleContains || action.target || '').trim();
            if (desktop?.focusWindow) {
              const fr = await desktop.focusWindow(titleContains);
              if (!fr?.ok) throw new Error(fr?.error || `Janela "${titleContains}" não encontrada.`);
              setStep(i, { status: 'completed', detail: `Janela em foco: ${fr.title}` });
              completedCount++;
            } else {
              throw new Error('Trocar foco de janelas exige o app desktop TROPA AI no Windows 11.');
            }
            break;
          }

          case 'run_command': {
            const command = String(action.params.command || '').trim();
            const cwd = action.params.cwd ? String(action.params.cwd) : undefined;
            if (desktop?.runCommand) {
              const cr = await desktop.runCommand({ command, cwd, approvedByUser: true });
              if (!cr?.ok) throw new Error(cr?.error || cr?.stderr || 'Comando retornou erro.');
              setStep(i, {
                status: 'completed',
                detail: cr.stdout ? redactSecrets(cr.stdout.slice(0, 240)) : 'Comando executado com sucesso.',
              });
              if (cr.stdout) {
                extraReportLines.push(`\`\`\`text\n${redactSecrets(cr.stdout.slice(0, 2500))}\n\`\`\``);
              }
              ctx.onLog('Comando executado', redactSecrets(command), 'info');
              completedCount++;
            } else if (ctx.bridgeConnected) {
              const br = await executeBridgeAction(
                ctx.bridgeConfig,
                { category: 'powershell', command, approvedByUser: true },
                ctx.signal
              );
              if (!br.ok) throw new Error(br.stderr || br.error || 'Erro ao executar comando via ponte.');
              setStep(i, {
                status: 'completed',
                detail: br.stdout ? redactSecrets(br.stdout.slice(0, 240)) : 'Concluído via Ponte .EXE.',
              });
              completedCount++;
            } else {
              throw new Error(
                'A execução local de comandos PowerShell/scripts exige o app desktop TROPA AI (.EXE) ou a Ponte local conectada.'
              );
            }
            break;
          }

          case 'mcp_call_tool': {
            const connectionId = String(action.params.connectionId || '').trim();
            const toolName = String(action.params.toolName || '').trim();
            const args = action.params.args && typeof action.params.args === 'object' ? action.params.args : {};
            const r = await fetch(`/api/mcp/connections/${encodeURIComponent(connectionId)}/call`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ toolName, args }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok) {
              throw new Error(d?.error || `Falha ao executar ferramenta MCP "${toolName}".`);
            }
            setStep(i, { status: 'completed', detail: `MCP executado: ${toolName}` });
            if (d.text) {
              extraReportLines.push(`Resultado MCP (${toolName}):\n\`\`\`text\n${redactSecrets(String(d.text).slice(0, 2000))}\n\`\`\``);
            }
            ctx.onLog('Ferramenta MCP', toolName, 'success');
            testsPassed.push(`MCP: ${toolName}`);
            ctx.onTestResult?.(true, `MCP: ${toolName}`);
            completedCount++;
            break;
          }

          case 'create_alarm': {
            const rawRepeat = String(action.params.repeat || 'once').trim();
            const repeat: AlarmRepeatMode =
              rawRepeat === 'daily' || rawRepeat === 'weekdays' || rawRepeat === 'weekends' ? rawRepeat : 'once';
            const parsedFallback = parseAlarmIntentPtBr(ctx.message);
            const timeHm = String(action.params.timeHm || parsedFallback?.timeHm || '').trim();
            const dateIso = String(action.params.dateIso || parsedFallback?.dateIso || new Date().toISOString().slice(0, 10)).trim();
            const label = String(action.params.label || parsedFallback?.label || 'Alarme TROPA').trim();
            if (!/^\d{2}:\d{2}$/.test(timeHm) || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
              throw new Error('Data ou horário do alarme ausente ou inválido. Informe a hora (ex: 08:00).');
            }
            const saved = await createOrSyncAlarm({
              label,
              dateIso,
              timeHm,
              repeat,
              soundMode: 'default_chime',
              enabled: true,
              source: 'chat',
            });
            setStep(i, {
              status: 'completed',
              detail: `Alarme salvo: "${saved.label}" em ${saved.dateIso} às ${saved.timeHm}`,
            });
            extraReportLines.push(
              `Alarme confirmado e salvo no agendador: **${saved.label}** — **${saved.dateIso} às ${saved.timeHm}** (${repeat === 'once' ? 'único' : repeat}).`
            );
            ctx.onLog('Alarme agendado', `${saved.label} · ${saved.dateIso} ${saved.timeHm}`, 'success');
            completedCount++;
            break;
          }

          case 'bridge_step': {
            if (!ctx.bridgeConnected) {
              throw new Error(
                'Esta automação avançada requer a Ponte local Windows (.EXE) conectada nas opções de Desenvolvedor.'
              );
            }
            const rawCat = String(action.params.category || 'powershell');
            const allowedCats: ActionCategory[] = [
              'mouse_keyboard',
              'apps',
              'browser',
              'powershell',
              'files',
              'install',
              'processes',
              'vision',
              'mcp',
              'media',
              'system_power',
              'gmail',
              'voice',
            ];
            const category: ActionCategory = allowedCats.includes(rawCat as ActionCategory)
              ? (rawCat as ActionCategory)
              : 'powershell';
            const br = await executeBridgeAction(
              ctx.bridgeConfig,
              {
                category,
                command: String(action.params.command || ''),
                approvedByUser: true,
              },
              ctx.signal
            );
            if (!br.ok) throw new Error(br.stderr || br.error || 'Falha na etapa da Ponte .EXE.');
            setStep(i, { status: 'completed', detail: redactSecrets(br.stdout || 'Etapa concluída.') });
            completedCount++;
            break;
          }
        }
      } catch (stepErr: any) {
        if (stepErr?.name === 'AbortError' || ctx.isStopped()) {
          aborted = true;
          setStep(i, { status: 'aborted', error: 'Interrompido pelo usuário.' });
        } else {
          const msg = redactSecrets(stepErr?.message || 'Erro ao executar etapa.');
          setStep(i, { status: 'failed', error: msg });
          if (action.type === 'mcp_call_tool') {
            testsFailed.push(`${action.title}: ${msg}`);
            ctx.onTestResult?.(false, `${action.title}: ${msg}`);
          }
          ctx.onLog(`Falha: ${action.title}`, msg, 'error');
          failedCount++;
        }
      }
    }
  } finally {
    heldLocks.forEach((p) => ctx.releaseFileLock?.(p, ownerTaskId));
    ctx.onActiveLabel(null);
  }

  const finalMessage =
    extraReportLines.length > 0
      ? `${plan.assistantMessage}\n\n${extraReportLines.join('\n\n')}`
      : plan.assistantMessage;

  const total = actions.length;
  const summary =
    total === 0
      ? ''
      : aborted
        ? `Execução interrompida (${completedCount}/${total} concluída(s)).`
        : failedCount === 0
          ? `Concluído: ${completedCount}/${total} etapa(s) executada(s).`
          : `Finalizado com alertas: ${completedCount} concluída(s), ${failedCount} com falha.`;

  const spokenSummary =
    plan.spokenSummary ||
    (summary
      ? `${summary} ${youtubeResult?.bestMatch ? `Encontrei ${youtubeResult.bestMatch.title}.` : ''}`
      : plan.assistantMessage.replace(/```[\s\S]*?```/g, ' ').slice(0, 200));

  return {
    assistantMessage: finalMessage,
    spokenSummary,
    mode: plan.mode,
    taskTitle,
    steps,
    artifacts,
    screenshots,
    modifiedFiles,
    createdFiles,
    backups,
    testsPassed,
    testsFailed,
    pendingUserActions,
    currentApp,
    youtubeResult,
    openedUrls,
    aborted,
    summary,
    usage,
    warning: typeof data?.warning === 'string' ? data.warning : undefined,
  };
}
