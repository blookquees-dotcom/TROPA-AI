import type {
  AuthorizedFolderEntry,
  BridgeConfig,
  PermissionCapability,
  PermissionResolution,
  TropaPersistentSettings,
} from '../types';
import { sharedApiUrl } from './appConfig';
import { runUnifiedAgentRequest } from './unifiedAgent';
import { streamAgentChat } from './streamingChat';

const PC_DEVICE_ID_KEY = 'tropa_pc_device_id';
const PC_DISPLAY_NAME_KEY = 'tropa_pc_display_name';
const MAX_REMOTE_AUDIO_BYTES = 1_800_000;

export interface PcHostInfo {
  pcDeviceId: string;
  name: string;
  osLabel: string;
  manufacturer?: string;
  model?: string;
  platform: 'windows' | 'web';
}

export interface RemoteTaskPayload {
  id: string;
  accountId: string;
  sourceDeviceId: string;
  targetPcId: string;
  kind: 'chat' | 'voice_command' | 'pc_action' | 'capture_screen' | 'create_alarm' | 'cancel_task' | 'location_update';
  title: string;
  prompt: string;
  voiceMode?: boolean;
  status: 'queued' | 'running' | 'awaiting_confirmation' | 'completed' | 'failed' | 'canceled';
  confirmed?: boolean;
  requiresConfirmation?: boolean;
  confirmationPrompt?: string;
}

export function getOrCreatePcDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(PC_DEVICE_ID_KEY)?.trim();
    if (existing && existing.length >= 6) return existing;
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
        : Math.random().toString(36).slice(2, 14);
    const created = `pc-${rand}`;
    window.localStorage.setItem(PC_DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'pc-desktop-session';
  }
}

export async function collectPcHostInfo(): Promise<PcHostInfo> {
  const pcDeviceId = getOrCreatePcDeviceId();
  const isDesktop = Boolean(window.tropaDesktop?.isDesktopApp);
  let savedName = '';
  try {
    savedName = window.localStorage.getItem(PC_DISPLAY_NAME_KEY)?.trim() || '';
  } catch {
    savedName = '';
  }

  if (isDesktop && window.tropaDesktop?.getDeviceInfo) {
    try {
      const info = await window.tropaDesktop.getDeviceInfo();
      return {
        pcDeviceId,
        name: savedName || info.hostname || 'Meu PC Windows',
        osLabel: info.osLabel || 'Windows',
        manufacturer: info.manufacturer || undefined,
        model: info.model || undefined,
        platform: 'windows',
      };
    } catch {
      // Fall through to honest minimal desktop info
    }
  }

  return {
    pcDeviceId,
    name: savedName || (isDesktop ? 'Meu PC Windows' : 'Navegador Web'),
    osLabel: isDesktop ? 'Windows' : 'Web',
    platform: isDesktop ? 'windows' : 'web',
  };
}

function isSensitiveRemotePrompt(prompt: string): { sensitive: boolean; reason: string } {
  const norm = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/\b(apague|apagar|exclua|excluir|delete|deletar|remova|remover|formatar|formate|rm -rf|del \/|erase)\b/.test(norm)) {
    return {
      sensitive: true,
      reason: 'Este comando parece excluir arquivos ou pastas. Confirme explicitamente para executar no computador.',
    };
  }
  if (/\b(desligue|desligar|reinicie|reiniciar|shutdown|restart|hibernar|logoff|sair do windows)\b/.test(norm)) {
    return {
      sensitive: true,
      reason: 'Este comando altera o estado de energia do Windows. Confirme explicitamente antes de continuar.',
    };
  }
  if (/\b(instale|instalar|desinstale|desinstalar|winget install|winget uninstall|choco install|npm install -g|regedit|registro do windows|administrador|elevado)\b/.test(norm)) {
    return {
      sensitive: true,
      reason: 'Este comando instala/remove programas ou faz alterações no sistema. Confirme explicitamente.',
    };
  }
  return { sensitive: false, reason: '' };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao codificar áudio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Synthesizes spoken audio using ONLY the user's configured TROPA AI voice provider/ID.
 * Never silently substitutes another voice!
 */
async function synthesizeConfiguredVoiceReply(
  text: string,
  settings: TropaPersistentSettings
): Promise<{ audioReplyDataUrl?: string; audioMimeType?: string; voiceNote?: string }> {
  const spoken = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);

  if (!spoken) return {};

  const provider = settings.selectedVoiceProvider || 'google';
  const voiceId = settings.selectedVoiceId || 'Kore';

  try {
    const res = await fetch('/api/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        voiceId,
        text: spoken,
        language: settings.language || 'pt-BR',
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        voiceNote: err?.error || `Voz configurada (${provider}) indisponível no momento.`,
      };
    }
    const contentType = res.headers.get('content-type') || 'audio/mpeg';
    const blob = await res.blob();
    if (blob.size === 0 || blob.size > MAX_REMOTE_AUDIO_BYTES) {
      return {
        voiceNote:
          blob.size > MAX_REMOTE_AUDIO_BYTES
            ? 'Áudio de resposta muito grande para envio remoto.'
            : 'Áudio vazio retornado pelo provedor de voz.',
      };
    }
    const dataUrl = await blobToDataUrl(blob);
    return { audioReplyDataUrl: dataUrl, audioMimeType: contentType };
  } catch {
    return { voiceNote: `Não foi possível gerar áudio com a voz configurada (${provider}).` };
  }
}

export interface DesktopRemoteAgentOptions {
  accountId: string;
  getSettings: () => TropaPersistentSettings;
  getBridgeConfig: () => BridgeConfig;
  isBridgeConnected: () => boolean;
  getAuthorizedFolders: () => AuthorizedFolderEntry[];
  onRequestPermission: (
    capability: PermissionCapability,
    reason: string,
    detail?: string,
    requiresElevation?: boolean
  ) => Promise<PermissionResolution>;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

export function startDesktopRemoteAgent(opts: DesktopRemoteAgentOptions): () => void {
  if (!window.tropaDesktop?.isDesktopApp) {
    return () => {};
  }

  let disposed = false;
  let eventSource: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let pollTimer: number | null = null;
  let hostInfo: PcHostInfo | null = null;
  let activePcState: 'idle' | 'listening' | 'thinking' | 'executing' | 'speaking' = 'idle';
  const claimedTaskIds = new Set<string>();
  let processing = false;
  let pendingSync = false;

  let lastModelKey = '';
  let cachedActiveModel: {
    provider: string;
    model: string;
    displayName: string;
    supportsVision: boolean;
    visionEvidence: string;
  } | null = null;

  const refreshActiveModelMeta = async () => {
    const s = opts.getSettings();
    const provider = s.selectedAiProvider || 'google';
    const model = s.selectedAiModel || '';
    const key = `${provider}::${model}`;
    if (key === lastModelKey && cachedActiveModel) return cachedActiveModel;
    lastModelKey = key;
    try {
      const r = await fetch(
        `/api/agent/model-capabilities?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`
      );
      if (r.ok) {
        const d = await r.json();
        cachedActiveModel = {
          provider: String(d.provider || provider),
          model: String(d.model || model),
          displayName: String(d.displayName || model),
          supportsVision: Boolean(d.supportsVision),
          visionEvidence: String(d.visionEvidence || ''),
        };
      }
    } catch {
      cachedActiveModel = {
        provider,
        model,
        displayName: model,
        supportsVision: false,
        visionEvidence: 'Não verificado (offline).',
      };
    }
    return cachedActiveModel;
  };

  const postHeartbeat = async (
    executionState: 'idle' | 'running' | 'awaiting_confirmation' = 'idle',
    pcState: 'idle' | 'listening' | 'thinking' | 'executing' | 'speaking' = activePcState
  ) => {
    if (disposed) return;
    if (!hostInfo) hostInfo = await collectPcHostInfo();
    activePcState = pcState;
    const activeModel = await refreshActiveModelMeta();
    try {
      await fetch(sharedApiUrl('/api/devices/heartbeat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: opts.accountId,
          deviceId: hostInfo.pcDeviceId,
          role: 'desktop_host',
          platform: hostInfo.platform,
          name: hostInfo.name,
          osLabel: hostInfo.osLabel,
          manufacturer: hostInfo.manufacturer,
          model: hostInfo.model,
          executionState,
          pcState,
          activeModel,
        }),
      });
    } catch {
      // Ignore transient offline errors; next heartbeat/reconnect recovers.
    }
  };

  const emitStreamChunk = async (
    taskId: string,
    payload: { delta?: string; fullText?: string; ttftMs?: number; done?: boolean }
  ) => {
    try {
      await fetch(sharedApiUrl(`/api/devices/tasks/${encodeURIComponent(taskId)}/stream`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: opts.accountId, ...payload }),
      });
    } catch {
      // Non-fatal; final task_updated event delivers complete reply
    }
  };

  const looksLikeActionTask = (text: string): boolean => {
    const norm = text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    return /\b(abr[aei]|abrir|fech[ae]|fechar|toc[ae]|toque|coloc[ae]|coloque|youtube|spotify|roblox|notepad|bloco de notas|calculadora|chrome|edge|vscode|vs code|discord|whatsapp|pasta|arquivo|cri[ae]|criar|escrev[ae]|escrever|execut[ae]|executar|rod[ae]|rodar|comand[oa]|terminal|powershell|print|screenshot|captur[ae]|tela|pesquis[ae]|busc[ae]|alarme|despertador|lembrete|volume|paus[ae]|mut[ae]|deslig[ae]|reinici[ae]|e-?mail|gmail|site|http)\b/.test(
      norm
    );
  };

  const updateTaskStatus = async (taskId: string, body: Record<string, unknown>) => {
    try {
      await fetch(sharedApiUrl(`/api/devices/tasks/${encodeURIComponent(taskId)}/status`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: opts.accountId, ...body }),
      });
    } catch {
      // Ignore transient network errors
    }
  };

  const executeSingleTask = async (task: RemoteTaskPayload) => {
    if (!hostInfo) hostInfo = await collectPcHostInfo();
    claimedTaskIds.add(task.id);

    const sensitiveCheck = isSensitiveRemotePrompt(task.prompt || task.title || '');
    if (sensitiveCheck.sensitive && task.confirmed !== true && task.kind !== 'capture_screen') {
      await updateTaskStatus(task.id, {
        status: 'awaiting_confirmation',
        pcState: 'idle',
        requiresConfirmation: true,
        confirmationPrompt: sensitiveCheck.reason,
        resultSummary: 'Aguardando sua confirmação explícita antes de executar no computador.',
      });
      await postHeartbeat('awaiting_confirmation', 'idle');
      opts.onAuditLog?.('Confirmação exigida (remoto)', task.title || task.prompt, 'security');
      return;
    }

    await updateTaskStatus(task.id, { status: 'running', pcState: 'thinking' });
    await postHeartbeat('running', 'thinking');
    opts.onAuditLog?.('Comando remoto recebido', task.title || task.prompt, 'info');

    try {
      if (task.kind === 'capture_screen') {
        if (!window.tropaDesktop?.captureScreenshot) {
          throw new Error('Captura de tela indisponível neste dispositivo.');
        }
        await postHeartbeat('running', 'executing');
        const cap = await window.tropaDesktop.captureScreenshot({
          target: 'screen',
          label: 'captura-remota',
        });
        if (!cap?.ok || !cap?.dataUrl) {
          throw new Error(cap?.error || 'Falha ao capturar a tela do computador.');
        }
        await updateTaskStatus(task.id, {
          status: 'completed',
          pcState: 'idle',
          resultSummary: `Tela capturada com sucesso (${cap.sourceTitle || hostInfo.name}).`,
          replyText: `Captura de tela realizada em ${hostInfo.name}.`,
          screenshotDataUrl: cap.dataUrl,
          executedActions: ['Captura de tela no Windows'],
        });
        opts.onAuditLog?.('Captura remota enviada', hostInfo.name, 'success');
        return;
      }

      // Fetch shared history so Android & PC share the exact same AI conversation context
      let sharedHistory: Array<{ role: 'user' | 'assistant'; text: string }> = [];
      try {
        const histRes = await fetch(
          sharedApiUrl(`/api/devices/messages?accountId=${encodeURIComponent(opts.accountId)}&limit=16`)
        );
        const histData = await histRes.json().catch(() => ({}));
        if (histRes.ok && Array.isArray(histData.messages)) {
          sharedHistory = histData.messages
            .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
            .slice(-14)
            .map((m: any) => ({ role: m.role, text: m.text }));
        }
      } catch {
        sharedHistory = [];
      }

      const settings = opts.getSettings();
      const promptText = (task.prompt || task.title || '').trim();
      const executedActions: string[] = [];

      // Fast streaming path for pure conversational prompts so Android displays tokens
      // AND begins speaking sentence 1 immediately before generation finishes!
      if ((task.kind === 'chat' || task.kind === 'voice_command') && !looksLikeActionTask(promptText)) {
        let streamedText = '';
        let ttftMs: number | undefined;
        let pendingDelta = '';
        let flushTimer: number | null = null;
        const flushDelta = (done = false) => {
          if (flushTimer !== null) {
            window.clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (!pendingDelta && !done) return;
          const chunk = pendingDelta;
          pendingDelta = '';
          void emitStreamChunk(task.id, {
            delta: chunk || undefined,
            fullText: streamedText,
            ttftMs,
            done,
          });
        };

        const reply = await streamAgentChat(
          {
            message: promptText,
            aiProvider: settings.selectedAiProvider,
            aiModel: settings.selectedAiModel,
            history: sharedHistory,
            language: settings.language || 'pt-BR',
          },
          {
            onFirstToken: (ms) => {
              ttftMs = ms;
              void postHeartbeat('running', task.voiceMode ? 'speaking' : 'thinking');
            },
            onDelta: (delta) => {
              streamedText += delta;
              pendingDelta += delta;
              if (flushTimer === null) {
                flushTimer = window.setTimeout(() => flushDelta(false), 110);
              }
            },
          }
        );
        streamedText = reply;
        flushDelta(true);

        const latencyNote =
          typeof ttftMs === 'number' ? ` · 1º token em ${ttftMs} ms` : '';
        await updateTaskStatus(task.id, {
          status: 'completed',
          pcState: 'idle',
          replyText: reply,
          resultSummary: `Respondido em streaming${latencyNote}.`,
          executedActions: [],
        });
        opts.onAuditLog?.('Resposta em streaming enviada ao celular', task.title || promptText, 'success');
        return;
      }

      const result = await runUnifiedAgentRequest({
        message: promptText,
        history: sharedHistory,
        settings,
        bridgeConfig: opts.getBridgeConfig(),
        bridgeConnected: opts.isBridgeConnected(),
        authorizedFolders: opts.getAuthorizedFolders(),
        isStopped: () => disposed,
        taskId: task.id,
        onActiveLabel: (label) => {
          if (label) {
            void postHeartbeat('running', 'executing');
          }
        },
        onStepsUpdate: (steps) => {
          for (const s of steps) {
            if (s.status === 'completed' && !executedActions.includes(s.title)) {
              executedActions.push(s.title);
            }
          }
        },
        onRequestPermission: opts.onRequestPermission,
        onConfirmAction: async () => task.confirmed === true,
        onLog: (t, d, sev) => opts.onAuditLog?.(`[Remoto] ${t}`, d, sev),
      });

      const replyText = result.assistantMessage || result.summary || 'Comando processado no computador.';
      await emitStreamChunk(task.id, { delta: replyText, fullText: replyText, done: true });

      let audioPayload: { audioReplyDataUrl?: string; audioMimeType?: string; voiceNote?: string } = {};
      if (task.voiceMode || task.kind === 'voice_command') {
        await postHeartbeat('running', 'speaking');
        audioPayload = await synthesizeConfiguredVoiceReply(result.spokenSummary || replyText, settings);
      }

      await updateTaskStatus(task.id, {
        status: 'completed',
        pcState: 'idle',
        replyText: audioPayload.voiceNote ? `${replyText}\n\n(${audioPayload.voiceNote})` : replyText,
        resultSummary: result.summary || replyText.slice(0, 300),
        executedActions: executedActions.slice(0, 12),
        audioReplyDataUrl: audioPayload.audioReplyDataUrl,
        audioMimeType: audioPayload.audioMimeType,
      });
      opts.onAuditLog?.('Comando remoto concluído', task.title || task.prompt, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Erro ao executar comando no computador Windows.';
      await updateTaskStatus(task.id, {
        status: 'failed',
        pcState: 'idle',
        errorMessage: msg,
        replyText: `Não foi possível executar no PC: ${msg}`,
        resultSummary: msg,
      });
      opts.onAuditLog?.('Falha no comando remoto', msg, 'error');
    } finally {
      await postHeartbeat('idle', 'idle');
    }
  };

  const syncQueuedTasks = async () => {
    if (disposed) return;
    if (processing) {
      pendingSync = true;
      return;
    }
    processing = true;
    try {
      if (!hostInfo) hostInfo = await collectPcHostInfo();
      const res = await fetch(
        sharedApiUrl(`/api/devices/overview?accountId=${encodeURIComponent(opts.accountId)}`)
      );
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const tasks: RemoteTaskPayload[] = Array.isArray(data.tasks) ? data.tasks : [];
      // Pick oldest queued task targeting this PC (or any queued task if single PC host)
      const candidates = tasks
        .filter(
          (t) =>
            t.status === 'queued' &&
            t.targetPcId === hostInfo!.pcDeviceId &&
            (!claimedTaskIds.has(t.id) || t.confirmed === true)
        )
        .reverse();

      for (const task of candidates) {
        if (disposed) break;
        if (task.confirmed === true && claimedTaskIds.has(task.id)) {
          claimedTaskIds.delete(task.id);
        }
        await executeSingleTask(task);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      processing = false;
      if (pendingSync && !disposed) {
        pendingSync = false;
        void syncQueuedTasks();
      }
    }
  };

  const connectStream = () => {
    if (disposed || typeof EventSource === 'undefined') return;
    try {
      eventSource?.close();
      const url = sharedApiUrl(`/api/devices/events?accountId=${encodeURIComponent(opts.accountId)}`);
      eventSource = new EventSource(url);
      eventSource.addEventListener('task_queued', () => {
        void syncQueuedTasks();
      });
      eventSource.addEventListener('task_updated', () => {
        void syncQueuedTasks();
      });
      eventSource.onerror = () => {
        eventSource?.close();
        eventSource = null;
        if (!disposed) {
          if (reconnectTimer) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(connectStream, 5000);
        }
      };
    } catch {
      // Fallback polling still handles updates
    }
  };

  void postHeartbeat('idle', 'idle').then(() => {
    if (disposed) return;
    void syncQueuedTasks();
    connectStream();
  });

  heartbeatTimer = window.setInterval(() => void postHeartbeat(), 20_000);
  pollTimer = window.setInterval(() => void syncQueuedTasks(), 8_000);
  const modelWatchTimer = window.setInterval(() => {
    if (disposed) return;
    const s = opts.getSettings();
    const key = `${s.selectedAiProvider || 'google'}::${s.selectedAiModel || ''}`;
    if (key !== lastModelKey) {
      void postHeartbeat();
    }
  }, 3_000);

  return () => {
    disposed = true;
    eventSource?.close();
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    if (pollTimer) window.clearInterval(pollTimer);
    window.clearInterval(modelWatchTimer);
  };
}
