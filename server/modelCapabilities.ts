import { inspectOllamaModelShow, resolveLocalModelByIdOrTag } from './localModels.ts';
import { isCustomProviderId } from './providers.ts';

export interface ResolvedModelCapabilities {
  provider: string;
  model: string;
  displayName: string;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsCode: boolean;
  supportsThinking: boolean;
  capabilities: string[];
  visionEvidence: string;
  source: 'ollama_show' | 'library' | 'provider_metadata' | 'unknown';
  checkedAt: string;
}

/**
 * Resolves real model capabilities without guessing vision purely from arbitrary strings.
 * - For Ollama/local: strictly queries real /api/show metadata or synced library metadata.
 * - For online providers: uses verified provider model family specs; unproven models return supportsVision=false.
 */
export async function resolveModelCapabilities(
  providerRaw: string,
  modelRaw: string
): Promise<ResolvedModelCapabilities> {
  const provider = String(providerRaw || '').trim().toLowerCase() || 'google';
  const model = String(modelRaw || '').trim();
  const checkedAt = new Date().toISOString();

  // 1. Local Ollama runtime — STRICTLY metadata-driven via /api/show
  if (provider === 'local') {
    const entry = resolveLocalModelByIdOrTag(model);
    const tag = entry?.ollamaTag || model;
    if (!tag) {
      return {
        provider: 'local',
        model: '',
        displayName: 'Sem modelo local',
        supportsVision: false,
        supportsTools: false,
        supportsCode: false,
        supportsThinking: false,
        capabilities: ['text'],
        visionEvidence: 'Nenhum modelo local selecionado.',
        source: 'unknown',
        checkedAt,
      };
    }

    const live = await inspectOllamaModelShow(tag).catch(() => null);
    if (live) {
      return {
        provider: 'local',
        model: tag,
        displayName: entry?.name || tag,
        supportsVision: live.supportsVision,
        supportsTools: live.capabilities.includes('tools'),
        supportsCode: live.capabilities.includes('code'),
        supportsThinking: live.capabilities.includes('thinking'),
        capabilities: live.capabilities,
        visionEvidence: live.visionEvidence,
        source: 'ollama_show',
        checkedAt,
      };
    }

    if (entry) {
      return {
        provider: 'local',
        model: tag,
        displayName: entry.name || tag,
        supportsVision: Boolean(entry.supportsVision),
        supportsTools: entry.capabilities.includes('tools'),
        supportsCode: entry.capabilities.includes('code'),
        supportsThinking: entry.capabilities.includes('thinking'),
        capabilities: entry.capabilities,
        visionEvidence: entry.visionEvidence || (entry.supportsVision ? 'Confirmado na biblioteca local.' : 'Sem evidência de visão.'),
        source: 'library',
        checkedAt,
      };
    }

    return {
      provider: 'local',
      model: tag,
      displayName: tag,
      supportsVision: false,
      supportsTools: false,
      supportsCode: false,
      supportsThinking: false,
      capabilities: ['text'],
      visionEvidence: 'Ollama offline ou metadados /api/show indisponíveis; visão não comprovada.',
      source: 'unknown',
      checkedAt,
    };
  }

  // 2. Online providers — verified provider specs (never mark unproven models as vision-capable)
  const m = model.toLowerCase();
  let supportsVision = false;
  let supportsTools = true;
  let supportsCode = true;
  let supportsThinking = false;
  let evidence = 'Capacidade de visão não comprovada nos metadados deste modelo.';
  let source: ResolvedModelCapabilities['source'] = 'provider_metadata';

  if (provider === 'google') {
    if (m.startsWith('gemini')) {
      supportsVision = true;
      supportsThinking = /helium|carbon|neon|hydrogen|2\.5|3\.|4-/.test(m);
      evidence = 'Google Gemini multimodal nativo (suporta imagem inline).';
    }
  } else if (provider === 'openai') {
    if (/^(gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|gpt-6|o1(?!-mini)|o3(?!-mini)|o4)/i.test(m)) {
      supportsVision = true;
      supportsThinking = /^(o1|o3|o4|gpt-6)/.test(m);
      evidence = 'OpenAI modelo multimodal com suporte oficial a visão.';
    } else if (/^o3-mini|^gpt-3\.5|^codex/.test(m)) {
      supportsVision = false;
      evidence = 'Modelo OpenAI focado em texto/código (sem visão comprovada).';
    }
  } else if (provider === 'anthropic') {
    if (/^claude-(3|4|sonnet-4|opus-4|haiku-4|sonnet-5|opus-5)/i.test(m)) {
      supportsVision = true;
      supportsThinking = /sonnet-4|opus-4|sonnet-5|opus-5|3-7/.test(m);
      evidence = 'Anthropic Claude com suporte oficial a imagem.';
    }
  } else if (provider === 'xai') {
    if (/grok-(2-vision|vision|4|3)/i.test(m)) {
      supportsVision = /vision|grok-4/.test(m);
      evidence = supportsVision
        ? 'xAI Grok com suporte multimodal informado.'
        : 'Modelo xAI Grok sem suporte a visão comprovado.';
    }
  } else if (provider === 'groq') {
    if (/(vision|scout|maverick)/i.test(m) && !m.includes('gpt-oss')) {
      supportsVision = true;
      evidence = 'Modelo multimodal listado no Groq.';
    } else {
      supportsVision = false;
      evidence = 'Modelo Groq de texto/velocidade (ex.: gpt-oss/llama texto) sem visão.';
    }
  } else if (provider === 'deepseek') {
    supportsVision = false;
    supportsThinking = /r1|reasoner/.test(m);
    evidence = 'DeepSeek Chat/Flash/Reasoner não possui suporte nativo comprovado a visão.';
  } else if (provider === 'mistral') {
    supportsVision = /(pixtral|mistral-small-3|mistral-medium-3)/i.test(m);
    evidence = supportsVision
      ? 'Família multimodal Mistral/Pixtral com suporte a imagem.'
      : 'Modelo Mistral/Codestral somente texto.';
  } else if (provider === 'qwen') {
    supportsVision = /(qwen.*vl|qvq)/i.test(m);
    evidence = supportsVision
      ? 'Família Qwen-VL/QVQ com suporte multimodal.'
      : 'Modelo Qwen somente texto/código.';
  } else if (provider === 'openrouter') {
    supportsVision = /(vision|vl|gemini|gpt-4o|gpt-5|gpt-6|claude-3|claude-4|claude-sonnet-5|pixtral|llava|gemma-3)/i.test(m);
    evidence = supportsVision
      ? 'Modelo OpenRouter identificado como multimodal.'
      : 'Sem confirmação de visão para este modelo no OpenRouter.';
    source = supportsVision ? 'provider_metadata' : 'unknown';
  } else if (isCustomProviderId(provider)) {
    supportsVision = false;
    evidence = 'Provedor personalizado: visão não comprovada automaticamente.';
    source = 'unknown';
  }

  const capabilities = ['text'];
  if (supportsCode) capabilities.push('code');
  if (supportsVision) {
    capabilities.push('vision', 'multimodal');
  }
  if (supportsTools) capabilities.push('tools');
  if (supportsThinking) capabilities.push('thinking');

  return {
    provider,
    model,
    displayName: model || provider,
    supportsVision,
    supportsTools,
    supportsCode,
    supportsThinking,
    capabilities,
    visionEvidence: evidence,
    source,
    checkedAt,
  };
}
