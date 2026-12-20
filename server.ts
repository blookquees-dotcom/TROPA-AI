import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { COMPANION_BRIDGE_FILES } from './src/lib/companionTemplates.ts';
import {
  getAllProviderMetas,
  getProviderKey,
  removeProviderKey,
  saveProviderKey,
  type ProviderId,
} from './server/providerVault.ts';
import {
  callExternalChatCompletion,
  fetchModelsForProvider,
  fetchVoicesForProvider,
  streamExternalChatCompletion,
  synthesizeSpeechBuffer,
  verifyProvider,
} from './server/providers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_GEMINI_MODEL = 'gemini-helium';

const ALLOWED_PROVIDERS = new Set<ProviderId>([
  'elevenlabs',
  'cartesia',
  'google',
  'openai_tts',
  'openai',
  'xai',
  'openrouter',
]);

const ALLOWED_VOICE_PROVIDERS = new Set(['elevenlabs', 'cartesia', 'google', 'openai_tts']);
const ALLOWED_AI_PROVIDERS = new Set(['google', 'openai', 'xai', 'openrouter']);
const ALLOWED_THINKING = new Set(['low', 'medium', 'high']);

function getGeminiClient(): GoogleGenAI {
  const apiKey = getProviderKey('google') || process.env.GEMINI_API_KEY;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function normalizeThinkingLevel(value: unknown): 'low' | 'medium' | 'high' {
  if (typeof value === 'string' && ALLOWED_THINKING.has(value)) {
    return value as 'low' | 'medium' | 'high';
  }
  return 'high';
}

function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED]')
    .replace(/ghp_[0-9A-Za-z]{20,}/g, '[REDACTED]')
    .replace(/Bearer\s+[0-9A-Za-z\-._~+/]+=*/gi, 'Bearer [REDACTED]');
}

function sanitizeHeader(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function extractThoughtSummary(interaction: any): string {
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const thoughts: string[] = [];
  for (const step of steps) {
    if (step?.type === 'thought' && Array.isArray(step.summary)) {
      const text = step.summary
        .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
        .map((c: any) => c.text)
        .join('');
      if (text.trim()) thoughts.push(text.trim());
    }
  }
  return thoughts.join('\n\n');
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 10 ? token : null;
}

function parseDataUrlImage(dataUrl: string): { mime_type: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  if (match[2].length > 8_000_000) return null;
  return { mime_type: match[1], data: match[2] };
}

function encodeMimeHeader(value: string): string {
  const clean = sanitizeHeader(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf-8').toString('base64')}?=`;
}

function buildRawEmailBase64Url(params: { to: string; subject: string; body: string }): string {
  const mime = [
    `To: ${sanitizeHeader(params.to)}`,
    `Subject: ${encodeMimeHeader(params.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.body || '', 'utf-8').toString('base64'),
  ].join('\r\n');
  return Buffer.from(mime, 'utf-8').toString('base64url');
}

function decodeGmailBody(payload: any): string {
  if (!payload) return '';
  if (payload.body?.data && (!payload.mimeType || payload.mimeType === 'text/plain')) {
    return Buffer.from(payload.body.data, 'base64url').toString('utf-8');
  }
  const parts = Array.isArray(payload.parts) ? payload.parts : [];
  for (const part of parts) {
    if (part.mimeType === 'text/plain' && part.body?.data) {
      return Buffer.from(part.body.data, 'base64url').toString('utf-8');
    }
  }
  for (const part of parts) {
    const nested = decodeGmailBody(part);
    if (nested) return nested;
  }
  if (payload.body?.data) {
    const raw = Buffer.from(payload.body.data, 'base64url').toString('utf-8');
    return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!Array.isArray(headers)) return '';
  const found = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return found?.value || '';
}

function formatProviderError(error: any): { status: number; message: string } {
  const rawMessage = redactSecrets(String(error?.message || 'Erro ao comunicar com o provedor.'));
  if (rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Verifique a chave de API configurada nas Configurações ou em Settings > Secrets.',
    };
  }
  if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Limite temporário de requisições atingido. Aguarde alguns segundos e tente novamente.',
    };
  }
  return { status: 500, message: rawMessage };
}

function stripJsonFences(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    assistantMessage: { type: 'string' },
    needsUserApproval: { type: 'boolean' },
    errorRecoveryNote: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          category: {
            type: 'string',
            enum: [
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
            ],
          },
          description: { type: 'string' },
          tool: { type: 'string' },
          command: { type: 'string' },
          riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
          requiresApproval: { type: 'boolean' },
          reversible: { type: 'boolean' },
          expectedOutcome: { type: 'string' },
          fallbackHint: { type: 'string' },
        },
        required: [
          'id',
          'title',
          'category',
          'description',
          'tool',
          'command',
          'riskLevel',
          'requiresApproval',
          'reversible',
          'expectedOutcome',
          'fallbackHint',
        ],
      },
    },
  },
  required: ['assistantMessage', 'needsUserApproval', 'errorRecoveryNote', 'steps'],
};

const RECOVERY_SCHEMA = {
  type: 'object',
  properties: {
    diagnosis: { type: 'string' },
    suggestedFixCommand: { type: 'string' },
    explanation: { type: 'string' },
    requiresApproval: { type: 'boolean' },
    riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
  },
  required: ['diagnosis', 'suggestedFixCommand', 'explanation', 'requiresApproval', 'riskLevel'],
};

const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string' },
    body: { type: 'string' },
  },
  required: ['subject', 'body'],
};

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'TROPA AI',
      version: '4.0.0',
      model: DEFAULT_GEMINI_MODEL,
      hasGeminiKey: Boolean(getProviderKey('google') || process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/companion/bundle', (_req, res) => {
    res.json({ files: COMPANION_BRIDGE_FILES });
  });

  // ---- Provider Vault & Verification Routes ----
  app.get('/api/providers', (_req, res) => {
    res.json({ providers: getAllProviderMetas() });
  });

  app.post('/api/providers/:provider/key', (req: Request, res: Response) => {
    const provider = String(req.params.provider) as ProviderId;
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor inválido.' });
      return;
    }
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (apiKey.length < 8 || apiKey.length > 300) {
      res.status(400).json({ error: 'Informe uma chave de API válida.' });
      return;
    }
    const meta = saveProviderKey(provider, apiKey);
    res.json({ ok: true, provider: meta });
  });

  app.delete('/api/providers/:provider/key', (req: Request, res: Response) => {
    const provider = String(req.params.provider) as ProviderId;
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor inválido.' });
      return;
    }
    const meta = removeProviderKey(provider);
    res.json({ ok: true, provider: meta });
  });

  app.post('/api/providers/:provider/verify', async (req: Request, res: Response) => {
    const provider = String(req.params.provider) as ProviderId;
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor inválido.' });
      return;
    }
    const result = await verifyProvider(provider);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      provider: getAllProviderMetas()[provider],
    });
  });

  app.get('/api/providers/:provider/voices', async (req: Request, res: Response) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_VOICE_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor de voz inválido.' });
      return;
    }
    try {
      const voices = await fetchVoicesForProvider(
        provider as 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts'
      );
      res.json({ voices });
    } catch (err: any) {
      res.status(400).json({ error: redactSecrets(err?.message || 'Erro ao buscar vozes.') });
    }
  });

  app.get('/api/providers/:provider/models', async (req: Request, res: Response) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_AI_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor de IA inválido.' });
      return;
    }
    try {
      const models = await fetchModelsForProvider(
        provider as 'google' | 'openai' | 'xai' | 'openrouter'
      );
      res.json({ models });
    } catch (err: any) {
      res.status(400).json({ error: redactSecrets(err?.message || 'Erro ao buscar modelos.') });
    }
  });

  // ---- Universal TTS Synthesis Route ----
  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    const provider = String(req.body?.provider || 'google');
    const voiceId = String(req.body?.voiceId || 'Kore');
    const text = String(req.body?.text || '').trim();
    const language = typeof req.body?.language === 'string' ? req.body.language : 'pt-BR';

    if (!ALLOWED_VOICE_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Provedor de voz não suportado.' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'Informe o texto para sintetizar.' });
      return;
    }

    try {
      const { buffer, contentType } = await synthesizeSpeechBuffer({
        provider: provider as 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts',
        voiceId,
        text,
        language,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // ---- Conversational Live Call Route (decoupled AI provider) ----
  app.post('/api/agent/chat', async (req: Request, res: Response) => {
    try {
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        res.status(400).json({ error: 'Diga ou digite uma mensagem.' });
        return;
      }

      const aiProvider = ALLOWED_AI_PROVIDERS.has(req.body?.aiProvider)
        ? (req.body.aiProvider as 'google' | 'openai' | 'xai' | 'openrouter')
        : 'google';
      const aiModel =
        typeof req.body?.aiModel === 'string' && req.body.aiModel.trim()
          ? req.body.aiModel.trim()
          : DEFAULT_GEMINI_MODEL;
      const historyItems: Array<{ role: 'user' | 'assistant'; text: string }> = Array.isArray(
        req.body?.history
      )
        ? req.body.history.slice(-8)
        : [];
      const language = req.body?.language === 'en-US' ? 'en-US' : 'pt-BR';

      const systemInstruction =
        language === 'en-US'
          ? 'You are TROPA, a friendly, concise, intelligent personal voice assistant on Windows 11. Answer naturally in 1-3 short spoken sentences without markdown or bullet symbols.'
          : 'Você é TROPA, um assistente pessoal inteligente, amigável e conciso inspirado no Jarvis para Windows 11. Responda sempre em português do Brasil em 1 a 3 frases curtas naturais para leitura por voz, sem markdown, asteriscos ou listas. Se for saudação inicial, comece com "Senhor, o que posso fazer por você?".';

      if (aiProvider === 'google') {
        const ai = getGeminiClient();
        const priorContext = historyItems
          .map((h) => `${h.role === 'user' ? 'Usuário' : 'TROPA'}: ${redactSecrets(String(h.text || '').slice(0, 300))}`)
          .join('\n');
        const interaction = await ai.interactions.create({
          model: aiModel.startsWith('gemini') ? aiModel : DEFAULT_GEMINI_MODEL,
          input: priorContext ? `Contexto:\n${priorContext}\n\nUsuário: ${message}` : message,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        res.json({
          reply: redactSecrets((interaction.output_text || '').trim() || 'Senhor, o que posso fazer por você?'),
          provider: 'google',
          modelUsed: aiModel,
        });
        return;
      }

      const messages = [
        ...historyItems.map((h) => ({
          role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: redactSecrets(String(h.text || '').slice(0, 600)),
        })),
        { role: 'user' as const, content: message },
      ];
      const reply = await callExternalChatCompletion({
        provider: aiProvider,
        model: aiModel,
        systemInstruction,
        messages,
      });
      res.json({
        reply: redactSecrets(reply.trim()),
        provider: aiProvider,
        modelUsed: aiModel,
      });
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // ---- Low-Latency SSE Streaming Chat Route (first-token + sentence chunking for instant TTS) ----
  app.post('/api/agent/chat/stream', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Diga ou digite uma mensagem.' });
      return;
    }

    const aiProvider = ALLOWED_AI_PROVIDERS.has(req.body?.aiProvider)
      ? (req.body.aiProvider as 'google' | 'openai' | 'xai' | 'openrouter')
      : 'google';
    const aiModel =
      typeof req.body?.aiModel === 'string' && req.body.aiModel.trim()
        ? req.body.aiModel.trim()
        : DEFAULT_GEMINI_MODEL;
    const historyItems: Array<{ role: 'user' | 'assistant'; text: string }> = Array.isArray(
      req.body?.history
    )
      ? req.body.history.slice(-8)
      : [];
    const language = req.body?.language === 'en-US' ? 'en-US' : 'pt-BR';

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: Record<string, any>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const clientAbort = new AbortController();
    req.on('close', () => clientAbort.abort());

    const systemInstruction =
      language === 'en-US'
        ? 'You are TROPA, an ultra-responsive personal voice assistant on Windows 11. Reply naturally in 1-3 concise spoken sentences without markdown, asterisks, or bullet symbols.'
        : 'Você é TROPA, assistente pessoal inteligente e rápido inspirado no Jarvis para Windows 11. Responda em português do Brasil em 1 a 3 frases curtas e diretas, prontas para leitura imediata por voz, sem markdown, asteriscos ou listas.';

    try {
      let fullReply = '';

      if (aiProvider === 'google') {
        const ai = getGeminiClient();
        const priorContext = historyItems
          .map(
            (h) =>
              `${h.role === 'user' ? 'Usuário' : 'TROPA'}: ${redactSecrets(String(h.text || '').slice(0, 300))}`
          )
          .join('\n');
        const targetModel = aiModel.startsWith('gemini') ? aiModel : DEFAULT_GEMINI_MODEL;
        const thinkingLevel =
          targetModel === 'gemini-helium' || targetModel === 'gemini-3.5-flash-lite'
            ? 'minimal'
            : 'low';

        const stream = await ai.interactions.create({
          model: targetModel,
          input: priorContext ? `Contexto:\n${priorContext}\n\nUsuário: ${message}` : message,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: thinkingLevel },
          stream: true,
          store: false,
        });

        for await (const event of stream) {
          if (clientAbort.signal.aborted) break;
          if (
            event.event_type === 'step.delta' &&
            event.delta?.type === 'text' &&
            event.delta.text
          ) {
            const safeChunk = redactSecrets(event.delta.text);
            fullReply += safeChunk;
            writeEvent({ type: 'delta', text: safeChunk });
          }
        }
      } else {
        const messages = [
          ...historyItems.map((h) => ({
            role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: redactSecrets(String(h.text || '').slice(0, 600)),
          })),
          { role: 'user' as const, content: message },
        ];
        fullReply = await streamExternalChatCompletion(
          {
            provider: aiProvider,
            model: aiModel,
            systemInstruction,
            messages,
            signal: clientAbort.signal,
          },
          (delta) => {
            writeEvent({ type: 'delta', text: redactSecrets(delta) });
          }
        );
      }

      if (!clientAbort.signal.aborted) {
        writeEvent({
          type: 'done',
          reply: redactSecrets(fullReply.trim() || 'Senhor, o que posso fazer por você?'),
          provider: aiProvider,
          modelUsed: aiModel,
        });
      }
    } catch (err: any) {
      if (!clientAbort.signal.aborted) {
        const formatted = formatProviderError(err);
        writeEvent({ type: 'error', error: formatted.message });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // ---- Autonomous Multi-Step Planner (supports ANY configured AI provider) ----
  app.post('/api/agent/plan', async (req: Request, res: Response) => {
    try {
      const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
      if (!instruction) {
        res.status(400).json({ error: 'Envie uma instrução válida para o agente.' });
        return;
      }

      const aiProvider = ALLOWED_AI_PROVIDERS.has(req.body?.aiProvider)
        ? (req.body.aiProvider as 'google' | 'openai' | 'xai' | 'openrouter')
        : 'google';
      const aiModel =
        typeof req.body?.aiModel === 'string' && req.body.aiModel.trim()
          ? req.body.aiModel.trim()
          : DEFAULT_GEMINI_MODEL;
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);
      const autonomyMode = req.body?.autonomyMode === 'autonomous' ? 'autonomous' : 'supervised';
      const bridgeConnected = Boolean(req.body?.bridgeConnected);
      const systemContext =
        typeof req.body?.systemContext === 'string' ? redactSecrets(req.body.systemContext.slice(0, 1200)) : '';
      const historyItems = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      const historySummary = historyItems
        .map((h: any) => `${h?.role === 'user' ? 'Usuário' : 'TROPA'}: ${redactSecrets(String(h?.text || '').slice(0, 300))}`)
        .join('\n');

      const systemInstruction = [
        'Você é o TROPA AI, assistente pessoal autônomo inspirado no Jarvis, projetado para Windows 11 x64 (otimizado para 8 GB de RAM).',
        'Responda sempre em português do Brasil, de forma direta, técnica, precisa e educada.',
        'Planeje tarefas em etapas executáveis reais usando PowerShell (Windows 11), controle mouse/teclado (JSON: {"action":"move|click|type|hotkey",...}), abrir programas, navegador/vídeos (Start-Process), Configurações do Windows (ms-settings:), arquivos, processos/serviços, visão de tela, Blender MCP (código Python bpy) ou Gmail.',
        'SEGURANÇA OBRIGATÓRIA:',
        '- Nunca exponha, solicite ou invente senhas, tokens ou chaves de API.',
        '- Marque requiresApproval=true e riskLevel="high" sempre que uma etapa excluir arquivos/dados, alterar registro/políticas/serviços críticos, instalar/desinstalar software privilegiado, enviar e-mails ou realizar ação irreversível.',
        '- Em mouse_keyboard, sempre marque requiresApproval=true.',
        `- Modo atual: ${autonomyMode === 'autonomous' ? 'Autônomo' : 'Supervisionado'}.`,
        `- Ponte local Windows 11 (.EXE): ${bridgeConnected ? 'CONECTADA em 127.0.0.1:8765' : 'DESCONECTADA (gere comandos reais prontos para copiar ou executar quando conectar)'}.`,
      ].join('\n');

      const promptText = [
        systemContext ? `Contexto do PC:\n${systemContext}\n` : '',
        historySummary ? `Histórico recente:\n${historySummary}\n` : '',
        `Instrução do usuário:\n${instruction}`,
      ]
        .filter(Boolean)
        .join('\n');

      if (aiProvider !== 'google') {
        const externalJson = await callExternalChatCompletion({
          provider: aiProvider,
          model: aiModel,
          systemInstruction:
            systemInstruction +
            '\nResponda EXCLUSIVAMENTE com um JSON válido com as chaves: assistantMessage (string), needsUserApproval (boolean), errorRecoveryNote (string), steps (array de objetos com id, title, category, description, tool, command, riskLevel, requiresApproval, reversible, expectedOutcome, fallbackHint).',
          messages: [{ role: 'user', content: promptText }],
          jsonMode: aiProvider !== 'openrouter',
        });
        const parsed = JSON.parse(stripJsonFences(externalJson));
        res.json({
          modelUsed: `${aiProvider}/${aiModel}`,
          thinkingLevel,
          reasoningSummary: '',
          ...parsed,
        });
        return;
      }

      const ai = getGeminiClient();
      const imageBlock = req.body?.screenCaptureBase64
        ? parseDataUrlImage(req.body.screenCaptureBase64)
        : null;

      const inputPayload: any = imageBlock
        ? [
            { type: 'image', mime_type: imageBlock.mime_type, data: imageBlock.data },
            { type: 'text', text: promptText },
          ]
        : promptText;

      const modelToUse = aiModel.startsWith('gemini') ? aiModel : DEFAULT_GEMINI_MODEL;
      const interaction = await ai.interactions.create({
        model: modelToUse,
        input: inputPayload,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: thinkingLevel },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PLAN_SCHEMA,
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'O modelo não retornou um plano estruturado.' });
        return;
      }

      const parsed = JSON.parse(rawJson);
      const reasoningSummary = extractThoughtSummary(interaction);

      res.json({
        modelUsed: modelToUse,
        thinkingLevel,
        reasoningSummary,
        ...parsed,
      });
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/analyze-screen', async (req: Request, res: Response) => {
    try {
      const imageBlock = parseDataUrlImage(req.body?.imageDataUrl);
      if (!imageBlock) {
        res.status(400).json({ error: 'Imagem de tela inválida ou muito grande (use PNG, JPEG ou WebP).' });
        return;
      }

      const question =
        typeof req.body?.question === 'string' && req.body.question.trim()
          ? req.body.question.trim()
          : 'Analise esta tela do Windows 11, identifique janelas abertas, possíveis erros e recomende os próximos passos objetivos.';
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: [
          { type: 'image', mime_type: imageBlock.mime_type, data: imageBlock.data },
          { type: 'text', text: question },
        ],
        system_instruction:
          'Você é o módulo de visão computacional do TROPA AI para Windows 11. Descreva exatamente o que vê na captura de tela em português do Brasil, destaque alertas/erros visíveis e sugira comandos PowerShell, atalhos ou ações de mouse/teclado concretas. Não exponha senhas ou chaves que possam aparecer na tela.',
        generation_config: { thinking_level: thinkingLevel },
        store: false,
      });

      res.json({
        modelUsed: DEFAULT_GEMINI_MODEL,
        thinkingLevel,
        analysis: redactSecrets(interaction.output_text || 'Não foi possível extrair descrição da imagem.'),
        reasoningSummary: extractThoughtSummary(interaction),
      });
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/recover', async (req: Request, res: Response) => {
    try {
      const step = req.body?.step;
      const errorOutput = redactSecrets(String(req.body?.errorOutput || '').slice(0, 3000));
      const originalGoal = String(req.body?.originalGoal || '').slice(0, 500);
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);

      if (!step?.title || !errorOutput) {
        res.status(400).json({ error: 'Informe a etapa e o erro para iniciar a autocorreção.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: [
          `Objetivo geral: ${originalGoal}`,
          `Etapa que falhou: ${step.title} (${step.category})`,
          `Comando original:\n${step.command}`,
          `Erro retornado:\n${errorOutput}`,
          'Diagnostique a causa raiz e gere um comando corretivo seguro para Windows 11.',
        ].join('\n\n'),
        system_instruction:
          'Você é o subsistema de autocorreção do TROPA AI. Responda apenas em português do Brasil com diagnóstico claro e comando corretivo real para Windows 11.',
        generation_config: { thinking_level: thinkingLevel },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RECOVERY_SCHEMA,
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text || '{}');
      res.json({
        modelUsed: DEFAULT_GEMINI_MODEL,
        reasoningSummary: extractThoughtSummary(interaction),
        ...parsed,
      });
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/gmail-draft', async (req: Request, res: Response) => {
    try {
      const instruction = String(req.body?.instruction || '').trim();
      const emailContext = redactSecrets(String(req.body?.emailContext || '').slice(0, 3000));
      if (!instruction) {
        res.status(400).json({ error: 'Descreva o e-mail que deseja redigir.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: emailContext
          ? `Contexto do e-mail original:\n${emailContext}\n\nPedido do usuário:\n${instruction}`
          : `Pedido do usuário:\n${instruction}`,
        system_instruction:
          'Você redige e-mails claros, profissionais e naturais em português do Brasil para o usuário revisar e aprovar antes de enviar pelo Gmail.',
        generation_config: { thinking_level: 'medium' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DRAFT_SCHEMA,
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text || '{}');
      res.json(parsed);
    } catch (err: any) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // ---- Gmail Proxy Routes (Client-supplied OAuth Bearer token) ----
  app.get('/api/gmail/messages', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sessão do Gmail ausente ou expirada. Faça login com Google para acessar o Gmail.' });
      return;
    }

    try {
      const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const params = new URLSearchParams({ maxResults: '15' });
      if (query) params.set('q', query);

      const listRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (listRes.status === 401) {
        res.status(401).json({ error: 'Token do Gmail expirado. Reconecte sua conta Google.' });
        return;
      }
      if (!listRes.ok) {
        const text = await listRes.text();
        res.status(listRes.status).json({ error: redactSecrets(text || 'Falha ao consultar Gmail.') });
        return;
      }

      const listData: any = await listRes.json();
      const refs: Array<{ id: string }> = Array.isArray(listData?.messages) ? listData.messages : [];

      const messages = await Promise.all(
        refs.map(async (ref) => {
          const msgRes = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!msgRes.ok) return null;
          const msg: any = await msgRes.json();
          const headers = msg?.payload?.headers;
          return {
            id: String(msg.id),
            threadId: String(msg.threadId || ''),
            from: getHeader(headers, 'From'),
            to: getHeader(headers, 'To'),
            subject: getHeader(headers, 'Subject') || '(Sem assunto)',
            date: getHeader(headers, 'Date'),
            snippet: String(msg.snippet || ''),
            unread: Array.isArray(msg.labelIds) && msg.labelIds.includes('UNREAD'),
          };
        })
      );

      res.json({ messages: messages.filter(Boolean) });
    } catch {
      res.status(500).json({ error: 'Erro de conexão ao acessar o Gmail.' });
    }
  });

  app.get('/api/gmail/messages/:id', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sessão do Gmail ausente ou expirada.' });
      return;
    }

    const messageId = String(req.params.id || '').trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(messageId)) {
      res.status(400).json({ error: 'Identificador de mensagem inválido.' });
      return;
    }

    try {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (msgRes.status === 401) {
        res.status(401).json({ error: 'Token do Gmail expirado. Reconecte sua conta Google.' });
        return;
      }
      if (!msgRes.ok) {
        res.status(msgRes.status).json({ error: 'Não foi possível carregar o e-mail selecionado.' });
        return;
      }

      const msg: any = await msgRes.json();
      const headers = msg?.payload?.headers;
      res.json({
        id: String(msg.id),
        threadId: String(msg.threadId || ''),
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        subject: getHeader(headers, 'Subject') || '(Sem assunto)',
        date: getHeader(headers, 'Date'),
        snippet: String(msg.snippet || ''),
        unread: Array.isArray(msg.labelIds) && msg.labelIds.includes('UNREAD'),
        bodyText: decodeGmailBody(msg.payload) || String(msg.snippet || ''),
      });
    } catch {
      res.status(500).json({ error: 'Erro ao carregar conteúdo da mensagem.' });
    }
  });

  app.post('/api/gmail/drafts', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sessão do Gmail ausente ou expirada.' });
      return;
    }

    const to = sanitizeHeader(String(req.body?.to || ''));
    const subject = sanitizeHeader(String(req.body?.subject || ''));
    const bodyText = String(req.body?.body || '');

    if (!subject && !bodyText) {
      res.status(400).json({ error: 'Informe assunto ou texto para criar o rascunho.' });
      return;
    }

    try {
      const raw = buildRawEmailBase64Url({ to, subject, body: bodyText });
      const draftRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: { raw } }),
      });

      if (draftRes.status === 401) {
        res.status(401).json({ error: 'Token do Gmail expirado. Reconecte sua conta Google.' });
        return;
      }
      if (!draftRes.ok) {
        const text = await draftRes.text();
        res.status(draftRes.status).json({ error: redactSecrets(text || 'Falha ao salvar rascunho.') });
        return;
      }

      const data: any = await draftRes.json();
      res.json({ ok: true, id: data?.id || '' });
    } catch {
      res.status(500).json({ error: 'Erro ao criar rascunho no Gmail.' });
    }
  });

  app.post('/api/gmail/send', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sessão do Gmail ausente ou expirada.' });
      return;
    }

    if (req.body?.confirmedByUser !== true) {
      res.status(400).json({ error: 'O envio de e-mail exige confirmação explícita do usuário.' });
      return;
    }

    const to = sanitizeHeader(String(req.body?.to || ''));
    const subject = sanitizeHeader(String(req.body?.subject || ''));
    const bodyText = String(req.body?.body || '');

    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      res.status(400).json({ error: 'Informe um endereço de destinatário válido.' });
      return;
    }
    if (!subject) {
      res.status(400).json({ error: 'Informe um assunto antes de enviar.' });
      return;
    }

    try {
      const raw = buildRawEmailBase64Url({ to, subject, body: bodyText });
      const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      });

      if (sendRes.status === 401) {
        res.status(401).json({ error: 'Token do Gmail expirado. Reconecte sua conta Google.' });
        return;
      }
      if (!sendRes.ok) {
        const text = await sendRes.text();
        res.status(sendRes.status).json({ error: redactSecrets(text || 'Falha ao enviar e-mail.') });
        return;
      }

      const data: any = await sendRes.json();
      res.json({ ok: true, id: data?.id || '' });
    } catch {
      res.status(500).json({ error: 'Erro ao enviar e-mail pelo Gmail.' });
    }
  });

  // Mount Vite in dev or static dist in production (dist-server/ lives beside dist/)
  const isProd = process.env.NODE_ENV === 'production';
  const staticCandidates = [
    path.resolve(__dirname, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
  ];
  const staticDir = staticCandidates.find((dir) => fs.existsSync(dir));

  if (isProd && staticDir) {
    app.use(express.static(staticDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: redactSecrets(err.message || 'Erro interno do servidor.') });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TROPA AI server listening on http://localhost:${PORT}`);
  });
}

createApp();
