import type { AiProviderId } from '../types';

export interface StreamChatParams {
  message: string;
  aiProvider: AiProviderId;
  aiModel: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  language: 'pt-BR' | 'en-US';
  attachedPaths?: string[];
  signal?: AbortSignal;
}

export interface StreamChatMeta {
  ttftMs?: number;
  totalMs?: number;
  model?: string;
  provider?: string;
  supportsVision?: boolean;
  warning?: string;
}

export interface StreamChatCallbacks {
  onDelta?: (delta: string) => void;
  onSentence?: (sentence: string) => void;
  onFirstToken?: (ttftMs: number) => void;
  onMeta?: (meta: StreamChatMeta) => void;
  onDone?: (fullReply: string, meta?: StreamChatMeta) => void;
}

/**
 * Splits streaming text buffer into ready-to-speak sentence chunks so TTS can start
 * playing immediately after the first sentence or clause arrives.
 */
export function extractReadySentences(buffer: string, flushAll = false): {
  sentences: string[];
  remainder: string;
} {
  const sentences: string[] = [];
  let remaining = buffer;

  while (true) {
    // Prefer natural sentence boundaries (. ! ? \n) or short clauses so TTS starts speaking fast
    const match = remaining.match(/^([\s\S]*?(?:[.!?\n]+(?=\s|$)|[;:](?=\s)))/);
    if (match && match[1].trim().length >= 5) {
      sentences.push(match[1].trim());
      remaining = remaining.slice(match[1].length);
      continue;
    }
    if (remaining.length >= 52) {
      const softBreak = remaining.lastIndexOf(',', 84);
      if (softBreak >= 22) {
        sentences.push(remaining.slice(0, softBreak + 1).trim());
        remaining = remaining.slice(softBreak + 1);
        continue;
      }
    }
    if (remaining.length >= 90) {
      const cutAt = remaining.lastIndexOf(' ', 84);
      if (cutAt > 20) {
        sentences.push(remaining.slice(0, cutAt).trim());
        remaining = remaining.slice(cutAt);
        continue;
      }
    }
    break;
  }

  if (flushAll && remaining.trim().length > 0) {
    sentences.push(remaining.trim());
    remaining = '';
  }

  return { sentences, remainder: remaining };
}

export async function streamAgentChat(
  params: StreamChatParams,
  callbacks: StreamChatCallbacks
): Promise<string> {
  const res = await fetch('/api/agent/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.message,
      aiProvider: params.aiProvider,
      aiModel: params.aiModel,
      history: params.history,
      language: params.language,
      ...(params.attachedPaths && params.attachedPaths.length > 0
        ? { attachedPaths: params.attachedPaths }
        : {}),
    }),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    let msg = 'Verifique sua chave de IA em Settings.';
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // Ignore
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let sentenceBuffer = '';
  let fullReply = '';
  let doneMeta: StreamChatMeta | undefined;
  let sawFirstToken = false;
  const localStart = performance.now();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });
    const lines = sseBuffer.split(/\r?\n/);
    sseBuffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) continue;

      let evt: any;
      try {
        evt = JSON.parse(jsonStr);
      } catch {
        continue;
      }

      if (evt.type === 'error') {
        throw new Error(evt.error || 'Erro ao receber resposta.');
      }

      if (evt.type === 'warning' && typeof evt.text === 'string') {
        callbacks.onMeta?.({ warning: evt.text });
      }

      if (evt.type === 'first_token' && !sawFirstToken) {
        sawFirstToken = true;
        const ttft = typeof evt.ttftMs === 'number' ? evt.ttftMs : Math.round(performance.now() - localStart);
        callbacks.onFirstToken?.(ttft);
      }

      if (evt.type === 'delta' && typeof evt.text === 'string') {
        if (!sawFirstToken && evt.text.trim()) {
          sawFirstToken = true;
          callbacks.onFirstToken?.(Math.round(performance.now() - localStart));
        }
        fullReply += evt.text;
        sentenceBuffer += evt.text;
        callbacks.onDelta?.(evt.text);

        const extracted = extractReadySentences(sentenceBuffer, false);
        sentenceBuffer = extracted.remainder;
        for (const s of extracted.sentences) {
          callbacks.onSentence?.(s);
        }
      }

      if (evt.type === 'done') {
        const doneText =
          typeof evt.reply === 'string'
            ? evt.reply
            : typeof evt.fullText === 'string'
              ? evt.fullText
              : '';
        if (doneText && !fullReply) {
          fullReply = doneText;
          sentenceBuffer += doneText;
        }
        doneMeta = {
          ttftMs: typeof evt.ttftMs === 'number' ? evt.ttftMs : undefined,
          totalMs:
            typeof evt.totalMs === 'number' ? evt.totalMs : Math.round(performance.now() - localStart),
          model: typeof evt.modelUsed === 'string' ? evt.modelUsed : typeof evt.model === 'string' ? evt.model : undefined,
          provider: typeof evt.provider === 'string' ? evt.provider : undefined,
          supportsVision: typeof evt.supportsVision === 'boolean' ? evt.supportsVision : undefined,
          warning: typeof evt.warning === 'string' ? evt.warning : undefined,
        };
        callbacks.onMeta?.(doneMeta);
      }
    }
  }

  const flushed = extractReadySentences(sentenceBuffer, true);
  for (const s of flushed.sentences) {
    callbacks.onSentence?.(s);
  }

  const finalReply = fullReply.trim();
  if (!finalReply) {
    throw new Error('A IA não retornou resposta. Verifique sua conexão ou troque o modelo em Configurações.');
  }
  callbacks.onDone?.(finalReply, doneMeta);
  return finalReply;
}
