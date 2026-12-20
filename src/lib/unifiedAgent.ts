import type {
  ActionCategory,
  AuthorizedFolderEntry,
  BridgeConfig,
  GeneratedArtifact,
  PendingConfirmation,
  PermissionCapability,
  PermissionResolution,
  TaskProgressStep,
  TropaPersistentSettings,
  UnifiedActionItem,
  UnifiedAgentResponse,
  UnifiedExecutionResult,
  YouTubeSearchResult,
} from '../types';
import { executeBridgeAction } from './bridge';
import { redactSecrets } from './security';

export interface UnifiedAgentContext {
  message: string;
  attachedPaths?: string[];
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  settings: TropaPersistentSettings;
  bridgeConfig: BridgeConfig;
  bridgeConnected: boolean;
  authorizedFolders: AuthorizedFolderEntry[];
  isStopped: () => boolean;
  signal?: AbortSignal;
  onActiveLabel: (label: string | null) => void;
  onStepsUpdate?: (steps: TaskProgressStep[]) => void;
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
    case 'delete_file':
    case 'create_zip':
    case 'extract_zip':
    case 'create_project':
    case 'analyze_files':
      return 'file_access';
    case 'open_url':
    case 'web_search':
    case 'youtube_search_play':
      return 'browser_automation';
    case 'launch_app':
    case 'list_windows':
    case 'focus_window':
      return 'app_launching';
    case 'run_command':
      return 'powershell';
    case 'bridge_step': {
      const cat = String(action.params?.category || '');
      if (cat === 'mouse_keyboard') return 'mouse_keyboard';
      if (cat === 'browser') return 'browser_automation';
      if (cat === 'files') return 'file_access';
      if (cat === 'apps' || cat === 'blender_mcp') return 'app_launching';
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
    if (!/\b(youtube|pasta|arquivo|zip|janela|janelas|powershell|cmd|terminal|notepad|chrome|edge|blender|vscode|calculadora)\b/.test(norm)) {
      return false;
    }
  }

  return /\b(abra|abrir|abre|feche|fechar|fecha|toque|tocar|toca|reproduza|reproduzir|coloca|coloque|youtube|musica|pesquise no|pesquisa no|procure no|procura no|busque no|busca no|execute|executar|rode|rodar|powershell|terminal|cmd|blender|vscode|chrome|edge|notepad|bloco de notas|calculadora|explorer|organize|organizar|organiza|mover arquivo|crie uma pasta|cria uma pasta|criar pasta|crie um arquivo|cria um arquivo|criar arquivo|crie um projeto|cria um projeto|criar projeto|compacte|compactar|compacta|extraia|extrair|extrai|descompacte|descompacta|gerar zip|gera zip|criar zip|cria zip|liste os arquivos|lista os arquivos|listar arquivos|apague o arquivo|apaga o arquivo|exclua o arquivo|exclui o arquivo|delete o arquivo|deleta o arquivo|open |close |play |launch |search youtube|create folder|create file|create project|create zip|extract zip|list windows|focus window)\b/.test(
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
  const openedUrls: string[] = [];
  let youtubeResult: YouTubeSearchResult | null = null;
  let aborted = false;

  const steps: TaskProgressStep[] = actions.map((act) => ({
    id: act.id,
    title: act.title,
    toolLabel: act.toolLabel || act.type,
    status: 'pending',
  }));
  if (steps.length > 0) ctx.onStepsUpdate?.([...steps]);

  const setStep = (idx: number, patch: Partial<TaskProgressStep>) => {
    steps[idx] = { ...steps[idx], ...patch };
    ctx.onStepsUpdate?.([...steps]);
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
            const content = String(action.params.content ?? '');
            const r = await fetch('/api/workspace/file', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: p, content, backupOnOverwrite: true }),
              signal: ctx.signal,
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || 'Erro ao salvar arquivo.');
            if (d.artifact) artifacts.push(d.artifact);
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
              artifacts.push(d.zipArtifact);
            } else if (Array.isArray(d.createdFiles)) {
              artifacts.push(...d.createdFiles.slice(0, 4));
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

          case 'youtube_search_play': {
            const query = String(action.params.query || action.target || '').trim();
            const artist = action.params.artist ? String(action.params.artist).trim() : undefined;
            const version = action.params.version ? String(action.params.version).trim() : undefined;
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
              const openRes = await desktop.openExternalUrl(targetUrl);
              if (openRes?.ok) {
                openedUrls.push(targetUrl);
                setStep(i, {
                  status: 'completed',
                  detail: youtubeResult.bestMatch
                    ? `Aberto no navegador: ${youtubeResult.bestMatch.title}`
                    : `Busca aberta no YouTube: ${youtubeResult.query}`,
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
            if (!isSafeHttpUrl(url)) throw new Error(`URL inválida ou não permitida: ${url}`);
            if (desktop?.openExternalUrl) {
              const openRes = await desktop.openExternalUrl(url);
              if (!openRes?.ok) throw new Error(openRes?.error || 'Falha ao abrir URL.');
              openedUrls.push(url);
              setStep(i, { status: 'completed', detail: `Aberto: ${url}` });
            } else {
              openedUrls.push(url);
              setStep(i, { status: 'completed', detail: `Link pronto: ${url}` });
            }
            ctx.onLog('Navegação web', url, 'info');
            completedCount++;
            break;
          }

          case 'launch_app': {
            const appName = String(action.params.app || action.target || '').trim();
            if (desktop?.launchApp) {
              const lr = await desktop.launchApp(appName);
              if (!lr?.ok) throw new Error(lr?.error || `Não foi possível abrir "${appName}".`);
              setStep(i, { status: 'completed', detail: `Aplicativo iniciado: ${appName}` });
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

          case 'bridge_step': {
            if (!ctx.bridgeConnected) {
              throw new Error(
                'Esta automação avançada de mouse/teclado ou MCP requer a Ponte local Windows (.EXE) conectada nas opções de Desenvolvedor.'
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
              'blender_mcp',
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
          ctx.onLog(`Falha: ${action.title}`, msg, 'error');
          failedCount++;
        }
      }
    }
  } finally {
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
    steps,
    artifacts,
    youtubeResult,
    openedUrls,
    aborted,
    summary,
  };
}
