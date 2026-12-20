import { GoogleGenAI } from '@google/genai';
import {
  getProviderBaseUrl,
  getProviderKey,
  getCustomProviderInternal,
  hasCustomProviderKey,
  setCustomProviderStatus,
  setProviderStatus,
  type ProviderId,
} from './providerVault.ts';
import { approxTokensFromText, lookupModelPricing } from './usageTracker.ts';

export type ChatAiProviderId =
  | 'google'
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'qwen'
  | 'openrouter'
  | `custom-${string}`;

export interface ServerVoiceOption {
  id: string;
  name: string;
  provider: 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts';
  gender: 'male' | 'female' | 'neutral';
  language: string;
  accent: string;
  description: string;
  tier: string;
}

export interface ServerModelOption {
  id: string;
  name: string;
  provider: string;
  description: string;
  tier: 'free_tier' | 'paid' | 'custom';
  isFree?: boolean;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  contextWindow?: string;
  rateLimitNote?: string;
  category?: 'free' | 'paid' | 'custom';
}

export interface CatalogProviderEntry {
  id: string;
  vaultProvider: ProviderId;
  name: string;
  vendor: string;
  category: 'free' | 'paid';
  billingSummary: string;
  officialDocsUrl: string;
  defaultModel: string;
  supportsCustomBaseUrl?: boolean;
  defaultBaseUrl?: string;
  models: ServerModelOption[];
}

export interface ChatCompletionResult {
  text: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
  };
}

export const PROVIDER_DISPLAY_NAMES: Record<ProviderId, string> = {
  google: 'Google AI (Gemini)',
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
  groq: 'Groq (Free Tier / Ultra-rápido)',
  xai: 'xAI (Grok)',
  deepseek: 'DeepSeek',
  mistral: 'Mistral AI',
  qwen: 'Alibaba Cloud (Qwen)',
  openrouter: 'OpenRouter',
  elevenlabs: 'ElevenLabs',
  cartesia: 'Cartesia',
  openai_tts: 'OpenAI TTS',
};

export const DEFAULT_MODEL_BY_PROVIDER: Record<
  Exclude<ChatAiProviderId, `custom-${string}`>,
  string
> = {
  google: 'gemini-3.5-flash-lite',
  groq: 'openai/gpt-oss-120b',
  openai: 'gpt-6.2-sol',
  anthropic: 'claude-sonnet-5-5',
  xai: 'grok-4.7',
  deepseek: 'deepseek-flash',
  mistral: 'mistral-small-latest',
  qwen: 'qwen3.8-flash',
  openrouter: 'meta-llama/llama-3.1-8b-instruct:free',
};

const OPENAI_COMPATIBLE_BASE_URLS: Partial<Record<ProviderId, string>> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  xai: 'https://api.x.ai/v1',
  deepseek: 'https://api.deepseek.com',
  mistral: 'https://api.mistral.ai/v1',
  qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

function getBaseUrlForProvider(provider: Exclude<ChatAiProviderId, `custom-${string}`>): string {
  const custom = getProviderBaseUrl(provider);
  if (custom) return custom.replace(/\/+$/, '');
  return (OPENAI_COMPATIBLE_BASE_URLS[provider] || '').replace(/\/+$/, '');
}

export function isCustomProviderId(id: string): id is `custom-${string}` {
  return typeof id === 'string' && id.startsWith('custom-');
}

export function isModelCompatibleWithProvider(provider: string, model: string): boolean {
  const clean = (model || '').trim().toLowerCase();
  if (!clean) return false;
  if (isCustomProviderId(provider)) return true;
  if (provider === 'google') return clean.startsWith('gemini');
  if (provider === 'openai') return /^(gpt-|o1|o3|o4|codex)/i.test(clean);
  if (provider === 'anthropic') return clean.startsWith('claude');
  if (provider === 'groq') {
    return (
      clean === 'openai/gpt-oss-120b' ||
      clean === 'openai/gpt-oss-20b' ||
      (!clean.startsWith('gemini') && !clean.startsWith('claude') && !clean.startsWith('gpt-'))
    );
  }
  if (provider === 'xai') return clean.includes('grok');
  if (provider === 'deepseek') return clean.includes('deepseek');
  if (provider === 'mistral') {
    return clean.includes('mistral') || clean.includes('codestral') || clean.includes('ministral') || clean.includes('pixtral');
  }
  if (provider === 'qwen') return clean.includes('qwen');
  if (provider === 'openrouter') return !clean.startsWith('gemini-helium');
  return true;
}

function enrichModel(m: ServerModelOption): ServerModelOption {
  const pricing = lookupModelPricing(m.provider, m.id);
  return {
    ...m,
    tier: m.tier || pricing.tier,
    isFree: (m.tier || pricing.tier) === 'free_tier',
    inputPricePerMillion: m.inputPricePerMillion ?? pricing.entry?.inputPerMillion,
    outputPricePerMillion: m.outputPricePerMillion ?? pricing.entry?.outputPerMillion,
    rateLimitNote: m.rateLimitNote ?? pricing.entry?.freeTierNote,
  };
}

// Verified official model catalog (2 free-tier eligible + 7 paid options)
const BUILTIN_GEMINI_FLASH_MODELS: ServerModelOption[] = [
  enrichModel({
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    provider: 'google',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '1M',
    inputPricePerMillion: 0.25,
    outputPricePerMillion: 1.5,
    description: 'Baixíssima latência e economia extrema. Elegível ao nível gratuito do Google AI Studio.',
    rateLimitNote: 'Nível gratuito disponível com limites de taxa (no free tier, dados podem ser usados pelo Google para melhorar serviços).',
  }),
  enrichModel({
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash Lite',
    provider: 'google',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '1M',
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.4,
    description: 'Opção ultraleve para triagem, resumos e respostas rápidas no nível gratuito.',
    rateLimitNote: 'Nível gratuito disponível com limites de taxa; acima da cota cobra por token.',
  }),
  enrichModel({
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '1M',
    inputPricePerMillion: 0.3,
    outputPricePerMillion: 2.5,
    description: 'Equilíbrio sólido entre velocidade, visão e raciocínio no nível gratuito.',
    rateLimitNote: 'Nível gratuito sujeito aos limites vigentes do Google AI Studio.',
  }),
  enrichModel({
    id: 'gemini-helium',
    name: 'Gemini Helium (Padrão Interno)',
    provider: 'google',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '1M',
    inputPricePerMillion: 0.75,
    outputPricePerMillion: 3.75,
    description: 'Modelo padrão rápido com suporte a raciocínio (thinking_level) no servidor.',
  }),
];

const BUILTIN_GEMINI_PRO_MODELS: ServerModelOption[] = [
  enrichModel({
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    provider: 'google',
    tier: 'paid',
    category: 'paid',
    contextWindow: '1M+',
    inputPricePerMillion: 4.0,
    outputPricePerMillion: 20.0,
    description: 'Topo de linha para engenharia complexa e raciocínio profundo. Somente pago.',
  }),
  enrichModel({
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    provider: 'google',
    tier: 'paid',
    category: 'paid',
    contextWindow: '1M',
    inputPricePerMillion: 3.0,
    outputPricePerMillion: 15.0,
    description: 'Alta capacidade analítica e multimodal. Requer faturamento ativo no Google AI.',
  }),
  enrichModel({
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    provider: 'google',
    tier: 'paid',
    category: 'paid',
    contextWindow: '1M',
    inputPricePerMillion: 1.5,
    outputPricePerMillion: 7.5,
    description: 'Raciocínio avançado com custo intermediário. Somente plano pago.',
  }),
  enrichModel({
    id: 'gemini-3.1-pro-preview',
    name: 'Gemini 3.1 Pro Preview',
    provider: 'google',
    tier: 'paid',
    category: 'paid',
    contextWindow: '1M',
    inputPricePerMillion: 2.0,
    outputPricePerMillion: 12.0,
    description: 'Série Pro para programação e contexto longo. Requer billing ativo.',
  }),
  enrichModel({
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    tier: 'paid',
    category: 'paid',
    contextWindow: '1M',
    inputPricePerMillion: 1.25,
    outputPricePerMillion: 10.0,
    description: 'Modelo Pro estável para código e análise extensa. Somente plano pago.',
  }),
];

const BUILTIN_GROQ_MODELS: ServerModelOption[] = [
  enrichModel({
    id: 'openai/gpt-oss-120b',
    name: 'openai/gpt-oss-120b (Padrão Groq)',
    provider: 'groq',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '131K',
    inputPricePerMillion: 0.15,
    outputPricePerMillion: 0.6,
    description: 'Modelo aberto 120B em altíssima velocidade na Groq. Recomendado como início gratuito.',
    rateLimitNote: 'Cota gratuita Groq: ~10–30 RPM, 100–1.000 RPD, 8K TPM e 200K TPD sem cartão. Acima disso: pago por token.',
  }),
  enrichModel({
    id: 'llama-3.3-70b-versatile',
    name: 'Llama 3.3 70B Versatile',
    provider: 'groq',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '128K',
    inputPricePerMillion: 0.05,
    outputPricePerMillion: 0.15,
    description: 'Excelente opção rápida para chat e chamadas de ferramentas na cota gratuita Groq.',
  }),
  enrichModel({
    id: 'llama-3.1-8b-instant',
    name: 'Llama 3.1 8B Instant',
    provider: 'groq',
    tier: 'free_tier',
    category: 'free',
    contextWindow: '128K',
    inputPricePerMillion: 0.05,
    outputPricePerMillion: 0.15,
    description: 'Ultra-econômico e instantâneo para tarefas curtas e Live Call.',
  }),
];

const BUILTIN_OPENAI_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', provider: 'openai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 8.0, outputPricePerMillion: 40.0, description: 'Flagship OpenAI para máxima capacidade de raciocínio. Pago.' }),
  enrichModel({ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', provider: 'openai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 8.0, outputPricePerMillion: 40.0, description: 'Modelo de ponta para tarefas complexas e arquitetura. Pago.' }),
  enrichModel({ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'openai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 2.0, outputPricePerMillion: 10.0, description: 'Excelente equilíbrio entre qualidade de código e preço. Pago.' }),
  enrichModel({ id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', provider: 'openai', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.0, outputPricePerMillion: 5.0, description: 'Rápido e confiável para automação e uso diário. Pago.' }),
  enrichModel({ id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'openai', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.1, outputPricePerMillion: 0.5, description: 'Opção OpenAI econômica para volume alto (ainda exige créditos pagos).' }),
];

const BUILTIN_ANTHROPIC_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'claude-fable-5-2', name: 'Claude Fable 5.2', provider: 'anthropic', tier: 'paid', category: 'paid', contextWindow: '200K', inputPricePerMillion: 8.0, outputPricePerMillion: 40.0, description: 'Máximo desempenho Claude para escrita e raciocínio profundo. Pago.' }),
  enrichModel({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', tier: 'paid', category: 'paid', contextWindow: '200K', inputPricePerMillion: 4.0, outputPricePerMillion: 20.0, description: 'Engenharia de software e planejamento avançado. Pago.' }),
  enrichModel({ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', tier: 'paid', category: 'paid', contextWindow: '200K', inputPricePerMillion: 2.0, outputPricePerMillion: 10.0, description: 'Equilíbrio ideal para programação e agentes. Pago.' }),
  enrichModel({ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'anthropic', tier: 'paid', category: 'paid', contextWindow: '200K', inputPricePerMillion: 0.1, outputPricePerMillion: 0.5, description: 'Mais rápido e acessível da Anthropic (≤100K ctx). Exige créditos pagos.' }),
  enrichModel({ id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', provider: 'anthropic', tier: 'paid', category: 'paid', contextWindow: '200K', inputPricePerMillion: 1.0, outputPricePerMillion: 5.0, description: 'Claude Haiku geração anterior. Somente pago.' }),
];

const BUILTIN_XAI_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'grok-4.7', name: 'Grok 4.7', provider: 'xai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 2.0, outputPricePerMillion: 6.0, description: 'Modelo Grok principal da xAI. Pago por token.' }),
  enrichModel({ id: 'grok-4.6', name: 'Grok 4.6', provider: 'xai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 2.0, outputPricePerMillion: 6.0, description: 'Alto desempenho geral e código. Pago.' }),
  enrichModel({ id: 'grok-4.5', name: 'Grok 4.5', provider: 'xai', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 2.0, outputPricePerMillion: 6.0, description: 'Versão estável Grok 4.5. Pago.' }),
  enrichModel({ id: 'grok-4.3', name: 'Grok 4.3', provider: 'xai', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.25, outputPricePerMillion: 2.5, description: 'Menor custo dentro da linha Grok 4. Pago.' }),
  enrichModel({ id: 'grok-build-0.1', name: 'Grok Build 0.1', provider: 'xai', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.0, outputPricePerMillion: 2.0, description: 'Otimizado para geração de código e automação. Pago.' }),
];

const BUILTIN_DEEPSEEK_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'deepseek-flash', name: 'DeepSeek Flash', provider: 'deepseek', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.3, outputPricePerMillion: 1.2, description: 'Rápido e econômico (50% off-peak). Exige saldo pago DeepSeek.' }),
  enrichModel({ id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', provider: 'deepseek', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.32, outputPricePerMillion: 3.96, description: 'Raciocínio avançado e programação (50% off-peak). Somente pago.' }),
];

const BUILTIN_MISTRAL_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'mistral-small-latest', name: 'Mistral Small (latest)', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.15, outputPricePerMillion: 0.6, description: 'Rápido e de baixo custo na API Mistral. Pago.' }),
  enrichModel({ id: 'codestral-latest', name: 'Codestral (latest)', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 0.3, outputPricePerMillion: 0.9, description: 'Especializado em código e refatoração. Pago.' }),
  enrichModel({ id: 'mistral-large-latest', name: 'Mistral Large (latest)', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.5, outputPricePerMillion: 1.5, description: 'Modelo grande versátil da Mistral AI. Pago.' }),
  enrichModel({ id: 'mistral-large-4', name: 'Mistral Large 4', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 1.36, outputPricePerMillion: 4.18, description: 'Flagship Mistral para tarefas complexas. Pago.' }),
  enrichModel({ id: 'mistral-medium-3.5', name: 'Mistral Medium 3.5', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.5, outputPricePerMillion: 7.5, description: 'Alto raciocínio multimodal. Pago.' }),
  enrichModel({ id: 'ministral-3-8b-instruct', name: 'Ministral 3 8B Instruct', provider: 'mistral', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.15, outputPricePerMillion: 0.15, description: 'Modelo compacto econômico da Mistral. Pago.' }),
];

const BUILTIN_QWEN_MODELS: ServerModelOption[] = [
  enrichModel({ id: 'qwen3.8-flash', name: 'Qwen 3.8 Flash', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.08, outputPricePerMillion: 0.3, description: 'Rápido e econômico via Alibaba Model Studio (pago após eventual cota de teste).' }),
  enrichModel({ id: 'qwen3.8-plus', name: 'Qwen 3.8 Plus', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.4, outputPricePerMillion: 1.2, description: 'Equilíbrio para tarefas técnicas e programação. Pago.' }),
  enrichModel({ id: 'qwen3.8-max', name: 'Qwen 3.8 Max', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 1.8, outputPricePerMillion: 7.2, description: 'Alta capacidade geral. Requer créditos Alibaba Cloud.' }),
  enrichModel({ id: 'qwen4-max', name: 'Qwen 4 Max', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '256K', inputPricePerMillion: 1.8, outputPricePerMillion: 7.2, description: 'Flagship Qwen 4 para raciocínio complexo. Somente pago.' }),
  enrichModel({ id: 'qwen-plus', name: 'Qwen Plus (alias)', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.4, outputPricePerMillion: 1.2, description: 'Alias estável Qwen Plus via DashScope. Pago.' }),
  enrichModel({ id: 'qwen-turbo', name: 'Qwen Turbo (alias)', provider: 'qwen', tier: 'paid', category: 'paid', contextWindow: '128K', inputPricePerMillion: 0.08, outputPricePerMillion: 0.3, description: 'Alias rápido econômico via DashScope. Pago.' }),
];

const BUILTIN_OPENROUTER_MODELS: ServerModelOption[] = [
  enrichModel({
    id: 'meta-llama/llama-3.1-8b-instruct:free',
    name: 'Llama 3.1 8B Instruct (:free)',
    provider: 'openrouter',
    tier: 'free_tier',
    category: 'free',
    inputPricePerMillion: 0,
    outputPricePerMillion: 0,
    description: 'Rota gratuita OpenRouter (sujeita a limites de taxa).',
  }),
];

export function getCatalogOverview(): CatalogProviderEntry[] {
  return [
    // 2 opções com opção de uso gratuito
    {
      id: 'google_flash',
      vaultProvider: 'google',
      name: 'Google Gemini Flash',
      vendor: 'Google AI Studio',
      category: 'free',
      billingSummary: 'Opção de uso gratuito (free tier com limites de taxa; acima da cota cobra por token).',
      officialDocsUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
      defaultModel: 'gemini-3.5-flash-lite',
      models: BUILTIN_GEMINI_FLASH_MODELS,
    },
    {
      id: 'groq',
      vaultProvider: 'groq',
      name: 'Groq',
      vendor: 'GroqCloud',
      category: 'free',
      billingSummary: 'Plano gratuito disponível sem cartão (~10–30 RPM, 100–1.000 RPD, 8K TPM, 200K TPD). Recomendado: openai/gpt-oss-120b.',
      officialDocsUrl: 'https://console.groq.com/docs/rate-limits',
      defaultModel: 'openai/gpt-oss-120b',
      models: BUILTIN_GROQ_MODELS,
    },
    // 7 opções de modelos pagos
    {
      id: 'openai',
      vaultProvider: 'openai',
      name: 'OpenAI (GPT)',
      vendor: 'OpenAI',
      category: 'paid',
      billingSummary: 'PAGO — Requer créditos/faturamento ativo na API OpenAI. Criar chave não torna gratuito.',
      officialDocsUrl: 'https://openai.com/api/pricing/',
      defaultModel: 'gpt-6.2-sol',
      models: BUILTIN_OPENAI_MODELS,
    },
    {
      id: 'anthropic',
      vaultProvider: 'anthropic',
      name: 'Anthropic (Claude)',
      vendor: 'Anthropic',
      category: 'paid',
      billingSummary: 'PAGO — API nativa Messages (/v1/messages). Requer saldo pago na conta Anthropic.',
      officialDocsUrl: 'https://www.anthropic.com/pricing',
      defaultModel: 'claude-sonnet-5-5',
      models: BUILTIN_ANTHROPIC_MODELS,
    },
    {
      id: 'xai',
      vaultProvider: 'xai',
      name: 'xAI (Grok)',
      vendor: 'xAI',
      category: 'paid',
      billingSummary: 'PAGO — Requer créditos/faturamento ativo no xAI Console.',
      officialDocsUrl: 'https://docs.x.ai/docs/models',
      defaultModel: 'grok-4.7',
      models: BUILTIN_XAI_MODELS,
    },
    {
      id: 'google_pro',
      vaultProvider: 'google',
      name: 'Google (Gemini Pro)',
      vendor: 'Google AI Studio',
      category: 'paid',
      billingSummary: 'PAGO — Modelos Pro / Gemini 4 exigem faturamento ativo (usa a mesma chave Google AI).',
      officialDocsUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
      defaultModel: 'gemini-4-hydrogen',
      models: BUILTIN_GEMINI_PRO_MODELS,
    },
    {
      id: 'deepseek',
      vaultProvider: 'deepseek',
      name: 'DeepSeek',
      vendor: 'DeepSeek',
      category: 'paid',
      billingSummary: 'PAGO — Requer saldo pré-pago na plataforma DeepSeek (desconto de 50% off-peak).',
      officialDocsUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
      defaultModel: 'deepseek-flash',
      defaultBaseUrl: 'https://api.deepseek.com',
      supportsCustomBaseUrl: true,
      models: BUILTIN_DEEPSEEK_MODELS,
    },
    {
      id: 'mistral',
      vaultProvider: 'mistral',
      name: 'Mistral AI',
      vendor: 'Mistral AI',
      category: 'paid',
      billingSummary: 'PAGO — Cobrança por token via La Plateforme (verifique eventuais cotas promocionais no painel).',
      officialDocsUrl: 'https://mistral.ai/pricing',
      defaultModel: 'mistral-small-latest',
      defaultBaseUrl: 'https://api.mistral.ai/v1',
      supportsCustomBaseUrl: true,
      models: BUILTIN_MISTRAL_MODELS,
    },
    {
      id: 'qwen',
      vaultProvider: 'qwen',
      name: 'Alibaba Cloud (Qwen)',
      vendor: 'Alibaba Cloud Model Studio',
      category: 'paid',
      billingSummary: 'PAGO após eventual cota de teste inicial. Permite configurar endpoint regional DashScope.',
      officialDocsUrl: 'https://www.alibabacloud.com/help/en/model-studio/',
      defaultModel: 'qwen3.8-flash',
      defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      supportsCustomBaseUrl: true,
      models: BUILTIN_QWEN_MODELS,
    },
  ];
}

const GEMINI_TTS_VOICES: ServerVoiceOption[] = [
  { id: 'Kore', name: 'Kore', provider: 'google', gender: 'female', language: 'Multilíngue (pt-BR / en-US)', accent: 'Neutro claro', description: 'Voz feminina equilibrada e natural via Gemini 3.8 Flash Lite TTS.', tier: 'Conforme plano Google AI' },
  { id: 'Puck', name: 'Puck', provider: 'google', gender: 'male', language: 'Multilíngue (pt-BR / en-US)', accent: 'Jovial', description: 'Voz masculina dinâmica e expressiva via Gemini 3.8 Flash Lite TTS.', tier: 'Conforme plano Google AI' },
  { id: 'Charon', name: 'Charon', provider: 'google', gender: 'male', language: 'Multilíngue (pt-BR / en-US)', accent: 'Grave executivo', description: 'Voz masculina calma e profunda para assistente pessoal.', tier: 'Conforme plano Google AI' },
  { id: 'Fenrir', name: 'Fenrir', provider: 'google', gender: 'male', language: 'Multilíngue (pt-BR / en-US)', accent: 'Firme', description: 'Voz masculina assertiva com ótima dicção técnica.', tier: 'Conforme plano Google AI' },
  { id: 'Zephyr', name: 'Zephyr', provider: 'google', gender: 'female', language: 'Multilíngue (pt-BR / en-US)', accent: 'Suave', description: 'Voz feminina leve e acolhedora para conversação contínua.', tier: 'Conforme plano Google AI' },
];

const OPENAI_TTS_VOICES: ServerVoiceOption[] = [
  { id: 'alloy', name: 'Alloy', provider: 'openai_tts', gender: 'neutral', language: 'Multilíngue', accent: 'Neutro', description: 'Voz versátil e equilibrada (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'echo', name: 'Echo', provider: 'openai_tts', gender: 'male', language: 'Multilíngue', accent: 'Claro', description: 'Voz masculina nítida (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'fable', name: 'Fable', provider: 'openai_tts', gender: 'neutral', language: 'Multilíngue', accent: 'Expressivo', description: 'Voz expressiva para explicações e leitura (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'onyx', name: 'Onyx', provider: 'openai_tts', gender: 'male', language: 'Multilíngue', accent: 'Grave', description: 'Voz masculina encorpada estilo assistente executivo (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'nova', name: 'Nova', provider: 'openai_tts', gender: 'female', language: 'Multilíngue', accent: 'Vibrante', description: 'Voz feminina natural e calorosa (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'shimmer', name: 'Shimmer', provider: 'openai_tts', gender: 'female', language: 'Multilíngue', accent: 'Suave', description: 'Voz feminina serena e fluida (modelo tts-1).', tier: 'Requer créditos OpenAI' },
];

function inferGender(label?: string): 'male' | 'female' | 'neutral' {
  const l = (label || '').toLowerCase();
  if (l.includes('female') || l.includes('woman') || l.includes('femin')) return 'female';
  if (l.includes('male') || l.includes('man') || l.includes('mascul')) return 'male';
  return 'neutral';
}

function getAudioClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function verifyProvider(provider: ProviderId): Promise<{ ok: boolean; message: string }> {
  const key = getProviderKey(provider);
  if (!key) {
    setProviderStatus(provider, 'error', 'Nenhuma chave de API configurada.');
    return { ok: false, message: 'Salve uma chave de API válida antes de verificar.' };
  }

  try {
    if (provider === 'elevenlabs') {
      const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave ElevenLabs inválida ou sem permissão.' : `ElevenLabs HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado ao ElevenLabs. ${Array.isArray(data?.voices) ? data.voices.length : 0} vozes encontradas.` };
    }

    if (provider === 'cartesia') {
      const res = await fetch('https://api.cartesia.ai/voices', {
        headers: { 'X-API-Key': key, 'Cartesia-Version': '2024-06-10' },
      });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave Cartesia inválida ou revogada.' : `Cartesia HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data) ? data.length : Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado à Cartesia. ${count} vozes disponíveis.` };
    }

    if (provider === 'google') {
      if (!hasCustomProviderKey('google') && process.env.GEMINI_API_KEY) {
        setProviderStatus(provider, 'connected');
        return { ok: true, message: 'Conectado usando a chave Google AI configurada no servidor.' };
      }
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      if (!res.ok) {
        const msg = res.status === 400 || res.status === 403 ? 'Chave Google AI / Gemini inválida ou restrita.' : `Google AI HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado ao Google AI Studio. ${Array.isArray(data?.models) ? data.models.length : 0} modelos retornados.` };
    }

    if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
      });
      if (!res.ok) {
        const msg =
          res.status === 401
            ? 'Chave Anthropic inválida ou revogada.'
            : res.status === 403
              ? 'Chave Anthropic sem permissão ou sem saldo.'
              : `Anthropic HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado à Anthropic (Claude). ${count} modelos disponíveis.` };
    }

    const baseProvider = provider === 'openai_tts' ? 'openai' : provider;
    const baseUrl = getBaseUrlForProvider(baseProvider as Exclude<ChatAiProviderId, `custom-${string}`>);
    if (!baseUrl) {
      return { ok: false, message: 'Provedor não suportado.' };
    }

    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) {
      const msg =
        res.status === 401
          ? `Chave ${PROVIDER_DISPLAY_NAMES[provider]} inválida ou expirada.`
          : res.status === 402
            ? `${PROVIDER_DISPLAY_NAMES[provider]} exige saldo/créditos pagos (HTTP 402).`
            : res.status === 429
              ? `Limite de taxa atingido em ${PROVIDER_DISPLAY_NAMES[provider]} (HTTP 429).`
              : `${PROVIDER_DISPLAY_NAMES[provider]} HTTP ${res.status}`;
      setProviderStatus(provider, 'error', msg);
      return { ok: false, message: msg };
    }
    const data: any = await res.json();
    const count = Array.isArray(data?.data) ? data.data.length : 0;
    setProviderStatus(provider, 'connected');
    return { ok: true, message: `Conectado a ${PROVIDER_DISPLAY_NAMES[provider]}. ${count} modelos retornados.` };
  } catch (err: any) {
    const raw = String(err?.message || '');
    const msg =
      raw.includes('fetch failed') || raw.includes('ENOTFOUND') || raw.includes('ECONNREFUSED')
        ? `Sem conexão com ${PROVIDER_DISPLAY_NAMES[provider]}. Verifique sua internet ou URL base.`
        : raw || 'Falha de rede ao verificar o provedor.';
    setProviderStatus(provider, 'error', msg);
    return { ok: false, message: msg };
  }
}

export async function verifyCustomProvider(id: string): Promise<{ ok: boolean; message: string }> {
  const entry = getCustomProviderInternal(id);
  if (!entry) return { ok: false, message: 'Provedor personalizado não encontrado.' };
  const headers: Record<string, string> = {};
  if (entry.apiKey) headers.Authorization = `Bearer ${entry.apiKey}`;
  try {
    const res = await fetch(`${entry.record.baseUrl.replace(/\/+$/, '')}/models`, { headers });
    if (!res.ok) {
      const msg = `HTTP ${res.status} ao verificar ${entry.record.name}.`;
      setCustomProviderStatus(id, 'error', msg);
      return { ok: false, message: msg };
    }
    const data: any = await res.json().catch(() => ({}));
    const count = Array.isArray(data?.data) ? data.data.length : 0;
    setCustomProviderStatus(id, 'connected');
    return {
      ok: true,
      message: `Conectado a ${entry.record.name}. ${count > 0 ? `${count} modelos listados.` : 'Endpoint respondeu com sucesso.'}`,
    };
  } catch (err: any) {
    const msg = String(err?.message || 'Falha ao conectar ao endpoint personalizado.');
    setCustomProviderStatus(id, 'error', msg);
    return { ok: false, message: msg };
  }
}

export async function fetchVoicesForProvider(
  provider: 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts'
): Promise<ServerVoiceOption[]> {
  const key = getProviderKey(provider);
  if (!key) {
    throw new Error('Configure e verifique a chave de API deste provedor primeiro.');
  }
  if (provider === 'google') return GEMINI_TTS_VOICES;
  if (provider === 'openai_tts') return OPENAI_TTS_VOICES;

  if (provider === 'elevenlabs') {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Chave ElevenLabs inválida.' : `Erro HTTP ${res.status} ao listar vozes.`);
    }
    const data: any = await res.json();
    const list: any[] = Array.isArray(data?.voices) ? data.voices : [];
    return list.map((v) => ({
      id: String(v.voice_id),
      name: String(v.name || v.voice_id),
      provider: 'elevenlabs',
      gender: inferGender(v.labels?.gender),
      language: String(v.labels?.language || 'Multilíngue'),
      accent: String(v.labels?.accent || 'Padrão'),
      description: String(v.labels?.description || v.description || `Categoria: ${v.category || 'padrão'}`),
      tier: v.category === 'premade' ? 'Incluída na conta (sujeita à cota)' : String(v.category || 'Conta'),
    }));
  }

  const res = await fetch('https://api.cartesia.ai/voices', {
    headers: { 'X-API-Key': key, 'Cartesia-Version': '2024-06-10' },
  });
  if (!res.ok) {
    throw new Error(res.status === 401 ? 'Chave Cartesia inválida.' : `Erro HTTP ${res.status} ao listar vozes.`);
  }
  const data: any = await res.json();
  const list: any[] = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
  return list.slice(0, 80).map((v) => ({
    id: String(v.id),
    name: String(v.name || v.id),
    provider: 'cartesia',
    gender: inferGender(v.gender || v.description),
    language: String(v.language || 'en'),
    accent: String(v.accent || 'Natural'),
    description: String(v.description || 'Voz Sonic Cartesia.'),
    tier: v.is_public ? 'Pública (sujeita à cota)' : 'Conta privada',
  }));
}

export async function fetchModelsForProvider(provider: string): Promise<ServerModelOption[]> {
  if (isCustomProviderId(provider)) {
    const entry = getCustomProviderInternal(provider);
    if (!entry) throw new Error('Provedor personalizado não encontrado.');
    const headers: Record<string, string> = {};
    if (entry.apiKey) headers.Authorization = `Bearer ${entry.apiKey}`;
    const res = await fetch(`${entry.record.baseUrl.replace(/\/+$/, '')}/models`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} ao listar modelos de ${entry.record.name}.`);
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];
    const list: ServerModelOption[] = raw.slice(0, 60).map((m) => ({
      id: String(m.id),
      name: String(m.id),
      provider,
      tier: 'custom',
      category: 'custom',
      description: `Modelo retornado por ${entry.record.name}.`,
    }));
    if (!list.some((m) => m.id === entry.record.defaultModel)) {
      list.unshift({
        id: entry.record.defaultModel,
        name: entry.record.defaultModel,
        provider,
        tier: 'custom',
        category: 'custom',
        description: `Modelo padrão configurado em ${entry.record.name}.`,
      });
    }
    return list;
  }

  const builtinsMap: Record<string, ServerModelOption[]> = {
    google: [...BUILTIN_GEMINI_FLASH_MODELS, ...BUILTIN_GEMINI_PRO_MODELS],
    groq: BUILTIN_GROQ_MODELS,
    openai: BUILTIN_OPENAI_MODELS,
    anthropic: BUILTIN_ANTHROPIC_MODELS,
    xai: BUILTIN_XAI_MODELS,
    deepseek: BUILTIN_DEEPSEEK_MODELS,
    mistral: BUILTIN_MISTRAL_MODELS,
    qwen: BUILTIN_QWEN_MODELS,
    openrouter: BUILTIN_OPENROUTER_MODELS,
  };
  const builtins = builtinsMap[provider] || [];

  const key = getProviderKey(provider as ProviderId);
  if (!key) {
    return builtins;
  }

  try {
    if (provider === 'google') {
      if (!hasCustomProviderKey('google') && process.env.GEMINI_API_KEY) {
        return builtins;
      }
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      if (!res.ok) return builtins;
      const data: any = await res.json();
      const raw: any[] = Array.isArray(data?.models) ? data.models : [];
      const liveModels: ServerModelOption[] = raw
        .filter((m) => {
          const name = String(m?.name || '');
          const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          return /^models\/gemini/i.test(name) && !/(embedding|imagen|veo|tts|audio|live|aqa)/i.test(name) && methods.includes('generateContent');
        })
        .slice(0, 40)
        .map((m) => {
          const id = String(m.name).replace(/^models\//, '');
          const isPro = /pro|carbon|neon|hydrogen/i.test(id);
          return enrichModel({
            id,
            name: String(m.displayName || id),
            provider: 'google',
            tier: isPro ? 'paid' : 'free_tier',
            category: isPro ? 'paid' : 'free',
            description: String(m.description || 'Modelo retornado pela API Google AI Studio.').slice(0, 140),
          });
        });
      const seen = new Set(liveModels.map((m) => m.id));
      return [...builtins.filter((b) => !seen.has(b.id)), ...liveModels];
    }

    if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      });
      if (!res.ok) return builtins;
      const data: any = await res.json();
      const raw: any[] = Array.isArray(data?.data) ? data.data : [];
      const live = raw.slice(0, 40).map((m) =>
        enrichModel({
          id: String(m.id),
          name: String(m.display_name || m.id),
          provider: 'anthropic',
          tier: 'paid',
          category: 'paid',
          description: 'Modelo Claude retornado diretamente pela API Anthropic (pago).',
        })
      );
      const seen = new Set(live.map((m) => m.id));
      return [...builtins.filter((b) => !seen.has(b.id)), ...live];
    }

    const baseUrl = getBaseUrlForProvider(provider as Exclude<ChatAiProviderId, `custom-${string}`>);
    if (!baseUrl) return builtins;
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return builtins;
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];

    if (provider === 'openrouter') {
      const sorted = raw.sort((a, b) => {
        const aFree = a?.pricing?.prompt === '0' && a?.pricing?.completion === '0';
        const bFree = b?.pricing?.prompt === '0' && b?.pricing?.completion === '0';
        return Number(bFree) - Number(aFree);
      });
      return sorted.slice(0, 60).map((m) => {
        const isFree = m?.pricing?.prompt === '0' && m?.pricing?.completion === '0';
        return {
          id: String(m.id),
          name: String(m.name || m.id),
          provider: 'openrouter',
          tier: isFree ? 'free_tier' : 'paid',
          category: isFree ? 'free' : 'paid',
          isFree,
          description: isFree
            ? 'Listado como gratuito pelo OpenRouter (sujeito a limites de taxa).'
            : 'Modelo pago via OpenRouter.',
        };
      });
    }

    const filtered = raw.filter((m) => {
      const id = String(m?.id || '');
      if (provider === 'openai') {
        return /^(gpt-|o1|o3|o4|codex)/i.test(id) && !/(realtime|audio|transcribe|tts|whisper|embedding|image)/i.test(id);
      }
      if (provider === 'groq') {
        return m?.active !== false && !/(whisper|guard|tts|playai)/i.test(id);
      }
      return true;
    });

    const live = filtered.slice(0, 50).map((m) =>
      enrichModel({
        id: String(m.id),
        name: String(m.id),
        provider,
        tier: provider === 'groq' ? 'free_tier' : 'paid',
        category: provider === 'groq' ? 'free' : 'paid',
        description: `Modelo retornado diretamente pela API ${PROVIDER_DISPLAY_NAMES[provider as ProviderId] || provider}.`,
      })
    );
    const seen = new Set(live.map((m) => m.id));
    return [...builtins.filter((b) => !seen.has(b.id)), ...live];
  } catch {
    return builtins;
  }
}

export function compactConversationHistory(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  options?: { keepRecent?: number; maxSummaryChars?: number }
): { messages: Array<{ role: 'user' | 'assistant'; content: string }>; summaryNote: string } {
  const keepRecent = options?.keepRecent ?? 8;
  const maxSummaryChars = options?.maxSummaryChars ?? 1200;
  if (history.length <= keepRecent) {
    return { messages: history, summaryNote: '' };
  }
  const older = history.slice(0, history.length - keepRecent);
  const recent = history.slice(history.length - keepRecent);
  const lines = older
    .slice(-12)
    .map((m) => `${m.role === 'user' ? 'U' : 'A'}: ${m.content.replace(/\s+/g, ' ').slice(0, 110)}`);
  let summaryNote = `Resumo compacto do contexto anterior (${older.length} msgs omitidas para economia de tokens):\n${lines.join('\n')}`;
  if (summaryNote.length > maxSummaryChars) {
    summaryNote = summaryNote.slice(0, maxSummaryChars) + '...';
  }
  return { messages: recent, summaryNote };
}

export async function synthesizeSpeechBuffer(params: {
  provider: 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts';
  voiceId: string;
  text: string;
  language?: string;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const key = getProviderKey(params.provider);
  if (!key) {
    throw new Error('Chave de API não configurada para o provedor de voz selecionado.');
  }
  const text = params.text.trim().slice(0, 1200);
  if (!text) throw new Error('Texto vazio para síntese de voz.');

  if (params.provider === 'elevenlabs') {
    const voiceId = params.voiceId.trim();
    if (!/^[A-Za-z0-9_-]{4,80}$/.test(voiceId)) {
      throw new Error('ID de voz ElevenLabs inválido.');
    }
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?optimize_streaming_latency=3`,
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`ElevenLabs falhou (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg' };
  }

  if (params.provider === 'cartesia') {
    const res = await fetch('https://api.cartesia.ai/tts/bytes', {
      method: 'POST',
      headers: { 'X-API-Key': key, 'Cartesia-Version': '2024-06-10', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_id: 'sonic-2',
        transcript: text,
        voice: { mode: 'id', id: params.voiceId },
        output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 24000 },
        language: params.language?.startsWith('en') ? 'en' : 'pt',
      }),
    });
    if (!res.ok) {
      throw new Error(`Cartesia falhou (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType: 'audio/wav' };
  }

  if (params.provider === 'openai_tts') {
    const allowedVoices = new Set(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']);
    const voice = allowedVoices.has(params.voiceId) ? params.voiceId : 'onyx';
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'tts-1', input: text, voice, response_format: 'mp3' }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI TTS falhou (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg' };
  }

  const allowedGeminiVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
  const voice = allowedGeminiVoices.has(params.voiceId) ? params.voiceId : 'Kore';
  const client = getAudioClient(key);
  const interaction = await client.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text,
        annotations: [{ type: 'speech_metadata', style: 'Clear, calm, friendly executive assistant voice' }],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ language: params.language || 'pt-BR', voice }] },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) throw new Error('O modelo Gemini TTS não retornou áudio.');
  return { buffer: Buffer.from(audio.data, 'base64'), contentType: audio.mime_type || 'audio/wav' };
}

function resolveExternalEndpointAndHeaders(provider: string): {
  endpoint: string;
  headers: Record<string, string>;
  label: string;
} {
  if (isCustomProviderId(provider)) {
    const entry = getCustomProviderInternal(provider);
    if (!entry) throw new Error('Provedor personalizado não encontrado.');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (entry.apiKey) headers.Authorization = `Bearer ${entry.apiKey}`;
    return {
      endpoint: `${entry.record.baseUrl.replace(/\/+$/, '')}/chat/completions`,
      headers,
      label: entry.record.name,
    };
  }
  const key = getProviderKey(provider as ProviderId);
  if (!key) {
    throw new Error(`Configure a chave de API do provedor ${PROVIDER_DISPLAY_NAMES[provider as ProviderId] || provider} em Settings → AI Models.`);
  }
  if (provider === 'anthropic') {
    return {
      endpoint: 'https://api.anthropic.com/v1/messages',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      label: 'Anthropic',
    };
  }
  const baseUrl = getBaseUrlForProvider(provider as Exclude<ChatAiProviderId, `custom-${string}`>);
  if (!baseUrl) {
    throw new Error(`Provedor não suportado: ${provider}`);
  }
  return {
    endpoint: `${baseUrl}/chat/completions`,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    label: PROVIDER_DISPLAY_NAMES[provider as ProviderId] || provider,
  };
}

export async function callExternalChatCompletion(params: {
  provider: string;
  model: string;
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  jsonMode?: boolean;
}): Promise<ChatCompletionResult> {
  const { endpoint, headers, label } = resolveExternalEndpointAndHeaders(params.provider);
  const promptText = params.systemInstruction + params.messages.map((m) => m.content).join('\n');

  if (params.provider === 'anthropic') {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        max_tokens: 4096,
        system: params.systemInstruction,
        messages: params.messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Anthropic HTTP ${res.status}: ${text.slice(0, 260)}`);
    }
    const data: any = await res.json();
    const contentBlocks = Array.isArray(data?.content) ? data.content : [];
    const text = contentBlocks
      .filter((b: any) => b?.type === 'text' && typeof b?.text === 'string')
      .map((b: any) => b.text)
      .join('\n')
      .trim();
    if (!text) throw new Error('A API Anthropic não retornou texto.');
    return {
      text,
      usage: {
        promptTokens: Number(data?.usage?.input_tokens) || approxTokensFromText(promptText),
        completionTokens: Number(data?.usage?.output_tokens) || approxTokensFromText(text),
      },
    };
  }

  const payload: Record<string, any> = {
    model: params.model,
    messages: [{ role: 'system', content: params.systemInstruction }, ...params.messages],
  };
  if (params.jsonMode) {
    payload.response_format = { type: 'json_object' };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${label} HTTP ${res.status}: ${text.slice(0, 260)}`);
  }

  const data: any = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(`O provedor ${label} não retornou texto.`);
  }
  return {
    text: content,
    usage: {
      promptTokens: Number(data?.usage?.prompt_tokens) || approxTokensFromText(promptText),
      completionTokens: Number(data?.usage?.completion_tokens) || approxTokensFromText(content),
    },
  };
}

export async function streamExternalChatCompletion(
  params: {
    provider: string;
    model: string;
    systemInstruction: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    signal?: AbortSignal;
  },
  onDelta: (chunk: string) => void
): Promise<ChatCompletionResult> {
  const { endpoint, headers, label } = resolveExternalEndpointAndHeaders(params.provider);
  const promptText = params.systemInstruction + params.messages.map((m) => m.content).join('\n');

  if (params.provider === 'anthropic') {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { ...headers, Accept: 'text/event-stream' },
      body: JSON.stringify({
        model: params.model,
        max_tokens: 4096,
        stream: true,
        system: params.systemInstruction,
        messages: params.messages.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal: params.signal,
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${res.status}: ${text.slice(0, 260)}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let inputTokens = 0;
    let outputTokens = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (parsed?.type === 'message_start' && parsed?.message?.usage?.input_tokens) {
            inputTokens = Number(parsed.message.usage.input_tokens);
          }
          if (parsed?.type === 'message_delta' && parsed?.usage?.output_tokens) {
            outputTokens = Number(parsed.usage.output_tokens);
          }
          const delta = parsed?.delta?.text;
          if (typeof delta === 'string' && delta.length > 0) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // Ignore partial SSE chunk
        }
      }
    }
    return {
      text: full,
      usage: {
        promptTokens: inputTokens || approxTokensFromText(promptText),
        completionTokens: outputTokens || approxTokensFromText(full),
      },
    };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { ...headers, Accept: 'text/event-stream' },
    body: JSON.stringify({
      model: params.model,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: params.systemInstruction }, ...params.messages],
    }),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    throw new Error(`${label} HTTP ${res.status}: ${text.slice(0, 260)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let promptTokens = 0;
  let completionTokens = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (parsed?.usage) {
          if (parsed.usage.prompt_tokens) promptTokens = Number(parsed.usage.prompt_tokens);
          if (parsed.usage.completion_tokens) completionTokens = Number(parsed.usage.completion_tokens);
        }
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          full += delta;
          onDelta(delta);
        }
      } catch {
        // Ignore partial SSE chunk
      }
    }
  }

  return {
    text: full,
    usage: {
      promptTokens: promptTokens || approxTokensFromText(promptText),
      completionTokens: completionTokens || approxTokensFromText(full),
    },
  };
}

export async function transcribeAudioBuffer(params: {
  buffer: Buffer;
  mimeType: string;
  language?: string;
}): Promise<{ text: string; provider: 'google' | 'groq' | 'openai' }> {
  const groqKey = getProviderKey('groq');
  const googleKey = getProviderKey('google');
  const openaiKey = getProviderKey('openai');
  const lang = params.language === 'en-US' ? 'en' : 'pt';

  if (groqKey) {
    const ext = params.mimeType.includes('wav') ? 'wav' : params.mimeType.includes('mp4') ? 'm4a' : params.mimeType.includes('ogg') ? 'ogg' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }), `speech.${ext}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', lang);
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqKey}` },
      body: form,
    });
    if (res.ok) {
      const data: any = await res.json();
      return { text: String(data?.text || '').trim(), provider: 'groq' };
    }
  }

  if (googleKey) {
    const client = new GoogleGenAI({
      apiKey: googleKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await client.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: [
        { type: 'audio', mime_type: params.mimeType, data: params.buffer.toString('base64') },
        {
          type: 'text',
          text:
            lang === 'en'
              ? 'Transcribe exactly what the user said in English. Output ONLY the plain spoken words, with no quotes or comments. If silent, output empty.'
              : 'Transcreva exatamente o que o usuário falou em português do Brasil. Retorne SOMENTE o texto falado, sem aspas ou comentários. Se houver apenas silêncio, retorne vazio.',
        },
      ],
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    return { text: (interaction.output_text || '').trim(), provider: 'google' };
  }

  if (openaiKey) {
    const ext = params.mimeType.includes('wav') ? 'wav' : params.mimeType.includes('mp4') ? 'm4a' : params.mimeType.includes('ogg') ? 'ogg' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }), `speech.${ext}`);
    form.append('model', 'whisper-1');
    form.append('language', lang);
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI Whisper HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    const data: any = await res.json();
    return { text: String(data?.text || '').trim(), provider: 'openai' };
  }

  const err: any = new Error(
    'Para transcrição de voz no aplicativo Windows, configure uma chave Groq, Google AI (Gemini) ou OpenAI em Settings → AI Models.'
  );
  err.code = 'STT_KEY_MISSING';
  err.status = 401;
  throw err;
}
