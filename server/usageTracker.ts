import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface TokenUsageInput {
  conversationId?: string;
  taskId?: string;
  taskLabel?: string;
  mode: 'chat' | 'live' | 'coding' | 'agent' | 'stt' | 'tts';
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  tier: 'free_tier' | 'paid' | 'custom';
  pricingKnown: boolean;
}

export interface UsageRecord extends TokenUsageInput {
  id: string;
  timestamp: string;
  totalTokens: number;
}

export interface BudgetSettings {
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  warningThresholdPct: number;
  blockWhenLimitReached: boolean;
  authorizedPaidProviders: string[];
}

interface PersistedUsagePayload {
  version: 1;
  budget: BudgetSettings;
  records: UsageRecord[];
}

const DEFAULT_USAGE_FILE = path.join(os.tmpdir(), 'tropa-ai-usage.json');
const MAX_RECORDS = 1500;

export const DEFAULT_BUDGET_SETTINGS: BudgetSettings = {
  dailyLimitUsd: 2.0,
  monthlyLimitUsd: 20.0,
  warningThresholdPct: 80,
  blockWhenLimitReached: true,
  authorizedPaidProviders: [],
};

function getUsageFilePath(): string {
  return process.env.TROPA_USAGE_FILE || DEFAULT_USAGE_FILE;
}

function loadPayload(): PersistedUsagePayload {
  try {
    const fp = getUsageFilePath();
    if (!fs.existsSync(fp)) {
      return { version: 1, budget: { ...DEFAULT_BUDGET_SETTINGS }, records: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed?.version !== 1) {
      return { version: 1, budget: { ...DEFAULT_BUDGET_SETTINGS }, records: [] };
    }
    return {
      version: 1,
      budget: {
        ...DEFAULT_BUDGET_SETTINGS,
        ...(parsed.budget || {}),
        authorizedPaidProviders: Array.isArray(parsed?.budget?.authorizedPaidProviders)
          ? parsed.budget.authorizedPaidProviders.map(String)
          : [],
      },
      records: Array.isArray(parsed.records) ? parsed.records.slice(-MAX_RECORDS) : [],
    };
  } catch {
    return { version: 1, budget: { ...DEFAULT_BUDGET_SETTINGS }, records: [] };
  }
}

function savePayload(payload: PersistedUsagePayload): void {
  try {
    const fp = getUsageFilePath();
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Ignore read-only write errors
  }
}

let state: PersistedUsagePayload = loadPayload();

// Official per-1M-token USD pricing table (matched by prefix/exact ID).
// Never pretends paid models are free!
export interface ModelPricingEntry {
  inputPerMillion: number;
  outputPerMillion: number;
  tier: 'free_tier' | 'paid';
  freeTierNote?: string;
}

const MODEL_PRICING_RULES: Array<{ match: RegExp; pricing: ModelPricingEntry }> = [
  // Google Gemini Flash (Free Tier eligible with Google AI Studio limits)
  {
    match: /^gemini-3\.5-flash-lite|^gemini-3\.1-flash-lite/i,
    pricing: {
      inputPerMillion: 0.25,
      outputPerMillion: 1.5,
      tier: 'free_tier',
      freeTierNote: 'Elegível ao nível gratuito Google AI Studio (com limites de taxa; dados podem ser usados pelo Google no nível gratuito).',
    },
  },
  {
    match: /^gemini-2\.5-flash-lite/i,
    pricing: {
      inputPerMillion: 0.1,
      outputPerMillion: 0.4,
      tier: 'free_tier',
      freeTierNote: 'Elegível ao nível gratuito Google AI Studio com limites de taxa.',
    },
  },
  {
    match: /^gemini-2\.5-flash|^gemini-2\.0-flash/i,
    pricing: {
      inputPerMillion: 0.3,
      outputPerMillion: 2.5,
      tier: 'free_tier',
      freeTierNote: 'Elegível ao nível gratuito Google AI Studio com limites de taxa.',
    },
  },
  {
    match: /^gemini-3\.8-flash|^gemini-3\.7-flash|^gemini-3\.6-flash|^gemini-helium/i,
    pricing: {
      inputPerMillion: 0.75,
      outputPerMillion: 3.75,
      tier: 'free_tier',
      freeTierNote: 'Cota gratuita sujeita à região/conta Google AI Studio; acima da cota cobra por token.',
    },
  },
  {
    match: /^gemini-4-hydrogen/i,
    pricing: { inputPerMillion: 1.5, outputPerMillion: 7.5, tier: 'paid' },
  },
  {
    match: /^gemini-4-neon/i,
    pricing: { inputPerMillion: 3.0, outputPerMillion: 15.0, tier: 'paid' },
  },
  {
    match: /^gemini-4-carbon/i,
    pricing: { inputPerMillion: 4.0, outputPerMillion: 20.0, tier: 'paid' },
  },
  {
    match: /^gemini-3\.1-pro/i,
    pricing: { inputPerMillion: 2.0, outputPerMillion: 12.0, tier: 'paid' },
  },
  {
    match: /^gemini-2\.5-pro/i,
    pricing: { inputPerMillion: 1.25, outputPerMillion: 10.0, tier: 'paid' },
  },
  // Groq (Free Tier available with rate limits)
  {
    match: /^openai\/gpt-oss-120b/i,
    pricing: {
      inputPerMillion: 0.15,
      outputPerMillion: 0.6,
      tier: 'free_tier',
      freeTierNote: 'Plano gratuito Groq: ~10–30 RPM, 100–1.000 RPD, 8K TPM, 200K TPD (sem cartão). Acima disso: pago por token.',
    },
  },
  {
    match: /^llama-3\.3-70b-versatile|^llama-3\.1-8b-instant|^openai\/gpt-oss-20b/i,
    pricing: {
      inputPerMillion: 0.05,
      outputPerMillion: 0.15,
      tier: 'free_tier',
      freeTierNote: 'Plano gratuito Groq disponível com limites de requisições/tokens por minuto e dia.',
    },
  },
  // OpenAI (Paid)
  { match: /^gpt-6\.3-astra|^gpt-6\.2-astra/i, pricing: { inputPerMillion: 8.0, outputPerMillion: 40.0, tier: 'paid' } },
  { match: /^gpt-6\.2-sol/i, pricing: { inputPerMillion: 2.0, outputPerMillion: 10.0, tier: 'paid' } },
  { match: /^gpt-6\.1-terra/i, pricing: { inputPerMillion: 1.0, outputPerMillion: 5.0, tier: 'paid' } },
  { match: /^gpt-6-luna/i, pricing: { inputPerMillion: 0.1, outputPerMillion: 0.5, tier: 'paid' } },
  { match: /^gpt-4o-mini/i, pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6, tier: 'paid' } },
  { match: /^gpt-4o/i, pricing: { inputPerMillion: 2.5, outputPerMillion: 10.0, tier: 'paid' } },
  // Anthropic Claude (Paid)
  { match: /^claude-fable-5-2/i, pricing: { inputPerMillion: 8.0, outputPerMillion: 40.0, tier: 'paid' } },
  { match: /^claude-opus-5-5/i, pricing: { inputPerMillion: 4.0, outputPerMillion: 20.0, tier: 'paid' } },
  { match: /^claude-sonnet-5-5|^claude-sonnet-5/i, pricing: { inputPerMillion: 2.0, outputPerMillion: 10.0, tier: 'paid' } },
  { match: /^claude-haiku-5-5/i, pricing: { inputPerMillion: 0.1, outputPerMillion: 0.5, tier: 'paid' } },
  { match: /^claude-haiku-4-5/i, pricing: { inputPerMillion: 1.0, outputPerMillion: 5.0, tier: 'paid' } },
  // xAI Grok (Paid)
  { match: /^grok-4\.7|^grok-4\.6|^grok-4\.5/i, pricing: { inputPerMillion: 2.0, outputPerMillion: 6.0, tier: 'paid' } },
  { match: /^grok-4\.3|^grok-4\.20/i, pricing: { inputPerMillion: 1.25, outputPerMillion: 2.5, tier: 'paid' } },
  { match: /^grok-build-0\.1/i, pricing: { inputPerMillion: 1.0, outputPerMillion: 2.0, tier: 'paid' } },
  // DeepSeek (Paid)
  { match: /^deepseek-v4-pro/i, pricing: { inputPerMillion: 1.32, outputPerMillion: 3.96, tier: 'paid' } },
  { match: /^deepseek-flash/i, pricing: { inputPerMillion: 0.3, outputPerMillion: 1.2, tier: 'paid' } },
  // Mistral (Paid)
  { match: /^mistral-medium-3\.5/i, pricing: { inputPerMillion: 1.5, outputPerMillion: 7.5, tier: 'paid' } },
  { match: /^mistral-large-4/i, pricing: { inputPerMillion: 1.36, outputPerMillion: 4.18, tier: 'paid' } },
  { match: /^mistral-large/i, pricing: { inputPerMillion: 0.5, outputPerMillion: 1.5, tier: 'paid' } },
  { match: /^codestral/i, pricing: { inputPerMillion: 0.3, outputPerMillion: 0.9, tier: 'paid' } },
  { match: /^mistral-small/i, pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6, tier: 'paid' } },
  { match: /^ministral/i, pricing: { inputPerMillion: 0.15, outputPerMillion: 0.15, tier: 'paid' } },
  // Alibaba Cloud Qwen (Paid after optional trial quota)
  { match: /^qwen4-max|^qwen3\.8-max|^qwen3\.7-max/i, pricing: { inputPerMillion: 1.8, outputPerMillion: 7.2, tier: 'paid' } },
  { match: /^qwen3\.8-plus|^qwen3\.7-plus|^qwen-plus/i, pricing: { inputPerMillion: 0.4, outputPerMillion: 1.2, tier: 'paid' } },
  { match: /^qwen3\.8-flash|^qwen3\.6-flash|^qwen3\.5-flash|^qwen-turbo/i, pricing: { inputPerMillion: 0.08, outputPerMillion: 0.3, tier: 'paid' } },
];

export function lookupModelPricing(provider: string, model: string): {
  entry: ModelPricingEntry | null;
  tier: 'free_tier' | 'paid' | 'custom';
  pricingKnown: boolean;
} {
  if (provider.startsWith('custom-')) {
    return { entry: null, tier: 'custom', pricingKnown: false };
  }
  if (provider === 'openrouter' && /:free$/i.test(model)) {
    return {
      entry: {
        inputPerMillion: 0,
        outputPerMillion: 0,
        tier: 'free_tier',
        freeTierNote: 'Listado como gratuito pelo OpenRouter (sujeito a limites de taxa).',
      },
      tier: 'free_tier',
      pricingKnown: true,
    };
  }
  for (const rule of MODEL_PRICING_RULES) {
    if (rule.match.test(model)) {
      return { entry: rule.pricing, tier: rule.pricing.tier, pricingKnown: true };
    }
  }
  const freeProvider = provider === 'groq' || (provider === 'google' && /flash/i.test(model));
  return {
    entry: null,
    tier: freeProvider ? 'free_tier' : 'paid',
    pricingKnown: false,
  };
}

export function estimateCostUsd(
  provider: string,
  model: string,
  promptTokens: number,
  completionTokens: number
): { costUsd: number; tier: 'free_tier' | 'paid' | 'custom'; pricingKnown: boolean } {
  const info = lookupModelPricing(provider, model);
  if (!info.entry) {
    return { costUsd: 0, tier: info.tier, pricingKnown: false };
  }
  const cost =
    (Math.max(0, promptTokens) / 1_000_000) * info.entry.inputPerMillion +
    (Math.max(0, completionTokens) / 1_000_000) * info.entry.outputPerMillion;
  return {
    costUsd: Number(cost.toFixed(6)),
    tier: info.tier,
    pricingKnown: true,
  };
}

export function approxTokensFromText(text: string): number {
  const clean = String(text || '');
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function getBudgetSettings(): BudgetSettings {
  return { ...state.budget, authorizedPaidProviders: [...state.budget.authorizedPaidProviders] };
}

export function updateBudgetSettings(partial: Partial<BudgetSettings>): BudgetSettings {
  const next: BudgetSettings = {
    dailyLimitUsd:
      typeof partial.dailyLimitUsd === 'number' && partial.dailyLimitUsd >= 0
        ? Number(partial.dailyLimitUsd.toFixed(2))
        : state.budget.dailyLimitUsd,
    monthlyLimitUsd:
      typeof partial.monthlyLimitUsd === 'number' && partial.monthlyLimitUsd >= 0
        ? Number(partial.monthlyLimitUsd.toFixed(2))
        : state.budget.monthlyLimitUsd,
    warningThresholdPct:
      typeof partial.warningThresholdPct === 'number' &&
      partial.warningThresholdPct >= 10 &&
      partial.warningThresholdPct <= 100
        ? Math.round(partial.warningThresholdPct)
        : state.budget.warningThresholdPct,
    blockWhenLimitReached:
      typeof partial.blockWhenLimitReached === 'boolean'
        ? partial.blockWhenLimitReached
        : state.budget.blockWhenLimitReached,
    authorizedPaidProviders: Array.isArray(partial.authorizedPaidProviders)
      ? Array.from(new Set(partial.authorizedPaidProviders.map(String)))
      : state.budget.authorizedPaidProviders,
  };
  state.budget = next;
  savePayload(state);
  return getBudgetSettings();
}

export function isPaidProviderAuthorized(provider: string, model: string): boolean {
  const pricing = lookupModelPricing(provider, model);
  if (pricing.tier === 'free_tier' || pricing.tier === 'custom') return true;
  return state.budget.authorizedPaidProviders.includes(provider) ||
    (provider === 'google' && state.budget.authorizedPaidProviders.includes('google_pro'));
}

export function recordUsage(input: Omit<TokenUsageInput, 'estimatedCostUsd' | 'tier' | 'pricingKnown'>): UsageRecord {
  const est = estimateCostUsd(input.provider, input.model, input.promptTokens, input.completionTokens);
  const record: UsageRecord = {
    ...input,
    id: `use-${crypto.randomBytes(5).toString('hex')}`,
    timestamp: new Date().toISOString(),
    promptTokens: Math.max(0, Math.round(input.promptTokens)),
    completionTokens: Math.max(0, Math.round(input.completionTokens)),
    totalTokens: Math.max(0, Math.round(input.promptTokens + input.completionTokens)),
    estimatedCostUsd: est.costUsd,
    tier: est.tier,
    pricingKnown: est.pricingKnown,
  };
  state.records.push(record);
  if (state.records.length > MAX_RECORDS) {
    state.records = state.records.slice(-MAX_RECORDS);
  }
  savePayload(state);
  return record;
}

export function getSpendTotals(): {
  dailyCostUsd: number;
  dailyTokens: number;
  monthlyCostUsd: number;
  monthlyTokens: number;
  dailyWarning: boolean;
  monthlyWarning: boolean;
  dailyLimitHit: boolean;
  monthlyLimitHit: boolean;
} {
  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const monthKey = now.toISOString().slice(0, 7);

  let dailyCostUsd = 0;
  let dailyTokens = 0;
  let monthlyCostUsd = 0;
  let monthlyTokens = 0;

  for (const r of state.records) {
    if (r.timestamp.startsWith(monthKey)) {
      monthlyCostUsd += r.estimatedCostUsd;
      monthlyTokens += r.totalTokens;
      if (r.timestamp.startsWith(dayKey)) {
        dailyCostUsd += r.estimatedCostUsd;
        dailyTokens += r.totalTokens;
      }
    }
  }

  const b = state.budget;
  const warnRatio = b.warningThresholdPct / 100;
  return {
    dailyCostUsd: Number(dailyCostUsd.toFixed(6)),
    dailyTokens,
    monthlyCostUsd: Number(monthlyCostUsd.toFixed(6)),
    monthlyTokens,
    dailyWarning: b.dailyLimitUsd > 0 && dailyCostUsd >= b.dailyLimitUsd * warnRatio,
    monthlyWarning: b.monthlyLimitUsd > 0 && monthlyCostUsd >= b.monthlyLimitUsd * warnRatio,
    dailyLimitHit: b.dailyLimitUsd > 0 && dailyCostUsd >= b.dailyLimitUsd,
    monthlyLimitHit: b.monthlyLimitUsd > 0 && monthlyCostUsd >= b.monthlyLimitUsd,
  };
}

export function checkBudgetBeforeCall(provider: string, model: string): {
  allowed: boolean;
  warning?: string;
  code?: string;
  error?: string;
} {
  const pricing = lookupModelPricing(provider, model);
  if (pricing.tier === 'paid' && !isPaidProviderAuthorized(provider, model)) {
    return {
      allowed: false,
      code: 'PAID_NOT_AUTHORIZED',
      error: `O modelo pago "${model}" (${provider}) exige sua autorização explícita em Settings → AI Models antes de enviar requisições.`,
    };
  }
  const totals = getSpendTotals();
  const b = state.budget;
  if (pricing.tier === 'paid' && b.blockWhenLimitReached) {
    if (totals.dailyLimitHit) {
      return {
        allowed: false,
        code: 'DAILY_BUDGET_LIMIT',
        error: `Limite diário de gastos atingido ($${totals.dailyCostUsd.toFixed(4)} / $${b.dailyLimitUsd.toFixed(2)}). Use um modelo gratuito ou ajuste o orçamento em AI Models.`,
      };
    }
    if (totals.monthlyLimitHit) {
      return {
        allowed: false,
        code: 'MONTHLY_BUDGET_LIMIT',
        error: `Limite mensal de gastos atingido ($${totals.monthlyCostUsd.toFixed(4)} / $${b.monthlyLimitUsd.toFixed(2)}). Use um modelo gratuito ou ajuste o orçamento em AI Models.`,
      };
    }
  }

  let warning: string | undefined;
  if (totals.dailyWarning) {
    warning = `Aviso de orçamento: ${Math.round((totals.dailyCostUsd / Math.max(0.01, b.dailyLimitUsd)) * 100)}% do limite diário utilizado.`;
  } else if (totals.monthlyWarning) {
    warning = `Aviso de orçamento: ${Math.round((totals.monthlyCostUsd / Math.max(0.01, b.monthlyLimitUsd)) * 100)}% do limite mensal utilizado.`;
  }
  return { allowed: true, warning };
}

export function getUsageSummary() {
  const totals = getSpendTotals();
  const byProvider: Record<string, { tokens: number; costUsd: number; requests: number }> = {};
  const byConversation: Record<string, { tokens: number; costUsd: number; requests: number; lastAt: string }> = {};
  const byTask: Record<string, { label: string; tokens: number; costUsd: number; requests: number; lastAt: string }> = {};

  for (const r of state.records) {
    const prov = (byProvider[r.provider] ||= { tokens: 0, costUsd: 0, requests: 0 });
    prov.tokens += r.totalTokens;
    prov.costUsd = Number((prov.costUsd + r.estimatedCostUsd).toFixed(6));
    prov.requests += 1;

    if (r.conversationId) {
      const conv = (byConversation[r.conversationId] ||= {
        tokens: 0,
        costUsd: 0,
        requests: 0,
        lastAt: r.timestamp,
      });
      conv.tokens += r.totalTokens;
      conv.costUsd = Number((conv.costUsd + r.estimatedCostUsd).toFixed(6));
      conv.requests += 1;
      conv.lastAt = r.timestamp;
    }

    if (r.taskId) {
      const t = (byTask[r.taskId] ||= {
        label: r.taskLabel || r.taskId,
        tokens: 0,
        costUsd: 0,
        requests: 0,
        lastAt: r.timestamp,
      });
      t.tokens += r.totalTokens;
      t.costUsd = Number((t.costUsd + r.estimatedCostUsd).toFixed(6));
      t.requests += 1;
      t.lastAt = r.timestamp;
    }
  }

  return {
    budget: getBudgetSettings(),
    totals,
    totalRequests: state.records.length,
    byProvider,
    byConversation: Object.entries(byConversation)
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
      .slice(0, 12),
    byTask: Object.entries(byTask)
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
      .slice(0, 15),
    recent: state.records.slice(-25).reverse(),
  };
}

export function resetUsageHistory(): void {
  state.records = [];
  savePayload(state);
}
