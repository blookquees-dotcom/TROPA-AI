import { GoogleGenAI } from '@google/genai';
import {
  getProviderKey,
  setProviderStatus,
  hasCustomProviderKey,
  type ProviderId,
} from './providerVault.ts';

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
  provider: 'google' | 'openai' | 'groq' | 'xai' | 'openrouter';
  description: string;
  isFree?: boolean;
}

export const PROVIDER_DISPLAY_NAMES: Record<ProviderId, string> = {
  google: 'Google AI (Gemini)',
  openai: 'OpenAI',
  groq: 'Groq (Ultra-rápido)',
  xai: 'xAI (Grok)',
  openrouter: 'OpenRouter',
  elevenlabs: 'ElevenLabs',
  cartesia: 'Cartesia',
  openai_tts: 'OpenAI TTS',
};

export const DEFAULT_MODEL_BY_PROVIDER: Record<'google' | 'openai' | 'groq' | 'xai' | 'openrouter', string> = {
  google: 'gemini-helium',
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  xai: 'grok-2-latest',
  openrouter: 'meta-llama/llama-3.1-8b-instruct:free',
};

export function isModelCompatibleWithProvider(
  provider: 'google' | 'openai' | 'groq' | 'xai' | 'openrouter',
  model: string
): boolean {
  const clean = (model || '').trim().toLowerCase();
  if (!clean) return false;
  if (provider === 'google') return clean.startsWith('gemini');
  if (provider === 'openai') return !clean.startsWith('gemini') && !clean.startsWith('grok');
  if (provider === 'groq') return !clean.startsWith('gemini-helium') && !clean.startsWith('gpt-');
  if (provider === 'xai') return clean.includes('grok') || (!clean.startsWith('gemini') && !clean.startsWith('gpt-'));
  // OpenRouter supports provider/model slugs and many aliases
  return !clean.startsWith('gemini-helium');
}

const GEMINI_TTS_VOICES: ServerVoiceOption[] = [
  {
    id: 'Kore',
    name: 'Kore',
    provider: 'google',
    gender: 'female',
    language: 'Multilíngue (pt-BR / en-US)',
    accent: 'Neutro claro',
    description: 'Voz feminina equilibrada e natural via Gemini 3.8 Flash Lite TTS.',
    tier: 'Conforme plano Google AI',
  },
  {
    id: 'Puck',
    name: 'Puck',
    provider: 'google',
    gender: 'male',
    language: 'Multilíngue (pt-BR / en-US)',
    accent: 'Jovial',
    description: 'Voz masculina dinâmica e expressiva via Gemini 3.8 Flash Lite TTS.',
    tier: 'Conforme plano Google AI',
  },
  {
    id: 'Charon',
    name: 'Charon',
    provider: 'google',
    gender: 'male',
    language: 'Multilíngue (pt-BR / en-US)',
    accent: 'Grave executivo',
    description: 'Voz masculina calma e profunda para assistente pessoal.',
    tier: 'Conforme plano Google AI',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    provider: 'google',
    gender: 'male',
    language: 'Multilíngue (pt-BR / en-US)',
    accent: 'Firme',
    description: 'Voz masculina assertiva com ótima dicção técnica.',
    tier: 'Conforme plano Google AI',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    provider: 'google',
    gender: 'female',
    language: 'Multilíngue (pt-BR / en-US)',
    accent: 'Suave',
    description: 'Voz feminina leve e acolhedora para conversação contínua.',
    tier: 'Conforme plano Google AI',
  },
];

const OPENAI_TTS_VOICES: ServerVoiceOption[] = [
  { id: 'alloy', name: 'Alloy', provider: 'openai_tts', gender: 'neutral', language: 'Multilíngue', accent: 'Neutro', description: 'Voz versátil e equilibrada (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'echo', name: 'Echo', provider: 'openai_tts', gender: 'male', language: 'Multilíngue', accent: 'Claro', description: 'Voz masculina nítida (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'fable', name: 'Fable', provider: 'openai_tts', gender: 'neutral', language: 'Multilíngue', accent: 'Expressivo', description: 'Voz expressiva para explicações e leitura (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'onyx', name: 'Onyx', provider: 'openai_tts', gender: 'male', language: 'Multilíngue', accent: 'Grave', description: 'Voz masculina encorpada estilo assistente executivo (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'nova', name: 'Nova', provider: 'openai_tts', gender: 'female', language: 'Multilíngue', accent: 'Vibrante', description: 'Voz feminina natural e calorosa (modelo tts-1).', tier: 'Requer créditos OpenAI' },
  { id: 'shimmer', name: 'Shimmer', provider: 'openai_tts', gender: 'female', language: 'Multilíngue', accent: 'Suave', description: 'Voz feminina serena e fluida (modelo tts-1).', tier: 'Requer créditos OpenAI' },
];

const BUILTIN_GEMINI_MODELS: ServerModelOption[] = [
  {
    id: 'gemini-helium',
    name: 'Gemini Helium (Padrão)',
    provider: 'google',
    description: 'Rápido, multimodal e suporta raciocínio profundo (thinking_level high).',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    provider: 'google',
    description: 'Excelente equilíbrio entre raciocínio avançado e baixa latência.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    provider: 'google',
    description: 'Altíssima velocidade e baixo custo para tarefas rápidas.',
  },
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
      const res = await fetch('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': key },
      });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave ElevenLabs inválida ou sem permissão.' : `ElevenLabs HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.voices) ? data.voices.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado ao ElevenLabs. ${count} vozes encontradas na conta.` };
    }

    if (provider === 'cartesia') {
      const res = await fetch('https://api.cartesia.ai/voices', {
        headers: {
          'X-API-Key': key,
          'Cartesia-Version': '2024-06-10',
        },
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
      const count = Array.isArray(data?.models) ? data.models.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado ao Google AI Studio. ${count} modelos retornados.` };
    }

    if (provider === 'openai' || provider === 'openai_tts') {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave OpenAI inválida ou expirada.' : `OpenAI HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado à OpenAI. ${count} modelos acessíveis nesta conta.` };
    }

    if (provider === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const msg =
          res.status === 401
            ? 'Chave Groq inválida ou expirada.'
            : res.status === 429
              ? 'Limite de requisições da Groq atingido (429).'
              : `Groq HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado à Groq. ${count} modelos disponíveis na conta.` };
    }

    if (provider === 'xai') {
      const res = await fetch('https://api.x.ai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave xAI (Grok) inválida ou expirada.' : `xAI HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado à xAI Grok. ${count} modelos retornados.` };
    }

    if (provider === 'openrouter') {
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const msg = res.status === 401 ? 'Chave OpenRouter inválida.' : `OpenRouter HTTP ${res.status}`;
        setProviderStatus(provider, 'error', msg);
        return { ok: false, message: msg };
      }
      const data: any = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, 'connected');
      return { ok: true, message: `Conectado ao OpenRouter. ${count} modelos listados.` };
    }

    return { ok: false, message: 'Provedor não suportado.' };
  } catch (err: any) {
    const raw = String(err?.message || '');
    const msg =
      raw.includes('fetch failed') || raw.includes('ENOTFOUND') || raw.includes('ECONNREFUSED')
        ? `Sem conexão com ${PROVIDER_DISPLAY_NAMES[provider]}. Verifique sua internet.`
        : raw || 'Falha de rede ao verificar o provedor.';
    setProviderStatus(provider, 'error', msg);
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

  if (provider === 'google') {
    return GEMINI_TTS_VOICES;
  }

  if (provider === 'openai_tts') {
    return OPENAI_TTS_VOICES;
  }

  if (provider === 'elevenlabs') {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': key },
    });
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

  if (provider === 'cartesia') {
    const res = await fetch('https://api.cartesia.ai/voices', {
      headers: {
        'X-API-Key': key,
        'Cartesia-Version': '2024-06-10',
      },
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

  return [];
}

export async function fetchModelsForProvider(
  provider: 'google' | 'openai' | 'groq' | 'xai' | 'openrouter'
): Promise<ServerModelOption[]> {
  if (provider === 'google') {
    const key = getProviderKey('google');
    if (key && hasCustomProviderKey('google')) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
        );
        if (res.ok) {
          const data: any = await res.json();
          const raw: any[] = Array.isArray(data?.models) ? data.models : [];
          const liveModels: ServerModelOption[] = raw
            .filter((m) => {
              const name = String(m?.name || '');
              const methods = Array.isArray(m?.supportedGenerationMethods)
                ? m.supportedGenerationMethods
                : [];
              return (
                /^models\/gemini/i.test(name) &&
                !/(embedding|imagen|veo|tts|audio|live|aqa)/i.test(name) &&
                methods.includes('generateContent')
              );
            })
            .slice(0, 25)
            .map((m) => {
              const id = String(m.name).replace(/^models\//, '');
              return {
                id,
                name: String(m.displayName || id),
                provider: 'google' as const,
                description: String(m.description || 'Modelo retornado pela API Google AI Studio.').slice(0, 140),
              };
            });
          const seen = new Set(liveModels.map((m) => m.id));
          return [
            ...BUILTIN_GEMINI_MODELS.filter((b) => !seen.has(b.id)),
            ...liveModels,
          ];
        }
      } catch {
        // Fallback cleanly to built-in Gemini catalog if live fetch fails
      }
    }
    return BUILTIN_GEMINI_MODELS;
  }

  const key = getProviderKey(provider);
  if (!key) {
    throw new Error('Configure e verifique a chave de API deste provedor primeiro.');
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status} ao listar modelos.`);
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];
    return raw
      .filter((m) => /^(gpt-|o1|o3|o4)/i.test(String(m.id || '')))
      .filter((m) => !/(realtime|audio|transcribe|tts|whisper|embedding|image)/i.test(String(m.id || '')))
      .slice(0, 40)
      .map((m) => ({
        id: String(m.id),
        name: String(m.id),
        provider: 'openai',
        description: 'Modelo retornado diretamente pela API OpenAI da sua conta.',
      }));
  }

  if (provider === 'groq') {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) {
      throw new Error(
        res.status === 401
          ? 'Chave Groq inválida.'
          : res.status === 429
            ? 'Limite de taxa da Groq atingido (429).'
            : `Groq HTTP ${res.status} ao listar modelos.`
      );
    }
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];
    return raw
      .filter((m) => m?.active !== false)
      .filter((m) => !/(whisper|guard|tts|playai)/i.test(String(m.id || '')))
      .slice(0, 40)
      .map((m) => ({
        id: String(m.id),
        name: String(m.id),
        provider: 'groq',
        description: 'Modelo de baixíssima latência retornado diretamente pela API Groq.',
      }));
  }

  if (provider === 'xai') {
    const res = await fetch('https://api.x.ai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw new Error(`xAI HTTP ${res.status} ao listar modelos.`);
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];
    return raw.map((m) => ({
      id: String(m.id),
      name: String(m.id),
      provider: 'xai',
      description: 'Modelo Grok retornado diretamente pela API xAI.',
    }));
  }

  if (provider === 'openrouter') {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status} ao listar modelos.`);
    const data: any = await res.json();
    const raw: any[] = Array.isArray(data?.data) ? data.data : [];
    const sorted = raw.sort((a, b) => {
      const aFree = a?.pricing?.prompt === '0' && a?.pricing?.completion === '0';
      const bFree = b?.pricing?.prompt === '0' && b?.pricing?.completion === '0';
      return Number(bFree) - Number(aFree);
    });
    return sorted.slice(0, 50).map((m) => {
      const isFree = m?.pricing?.prompt === '0' && m?.pricing?.completion === '0';
      return {
        id: String(m.id),
        name: String(m.name || m.id),
        provider: 'openrouter',
        isFree,
        description: isFree
          ? 'Listado como gratuito pelo OpenRouter (sujeito a limites de taxa).'
          : 'Modelo compatível via OpenRouter.',
      };
    });
  }

  return [];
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
  if (!text) {
    throw new Error('Texto vazio para síntese de voz.');
  }

  if (params.provider === 'elevenlabs') {
    const voiceId = params.voiceId.trim();
    if (!/^[A-Za-z0-9_-]{4,80}$/.test(voiceId)) {
      throw new Error('ID de voz ElevenLabs inválido.');
    }
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?optimize_streaming_latency=3`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      }
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`ElevenLabs falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: 'audio/mpeg' };
  }

  if (params.provider === 'cartesia') {
    const res = await fetch('https://api.cartesia.ai/tts/bytes', {
      method: 'POST',
      headers: {
        'X-API-Key': key,
        'Cartesia-Version': '2024-06-10',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model_id: 'sonic-2',
        transcript: text,
        voice: { mode: 'id', id: params.voiceId },
        output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 24000 },
        language: params.language?.startsWith('en') ? 'en' : 'pt',
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Cartesia falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: 'audio/wav' };
  }

  if (params.provider === 'openai_tts') {
    const allowedVoices = new Set(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']);
    const voice = allowedVoices.has(params.voiceId) ? params.voiceId : 'onyx';
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'tts-1',
        input: text,
        voice,
        response_format: 'mp3',
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI TTS falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: 'audio/mpeg' };
  }

  // Google AI / Gemini 3.8 Flash Lite TTS via v1beta audioAi
  const allowedGeminiVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
  const voice = allowedGeminiVoices.has(params.voiceId) ? params.voiceId : 'Kore';
  const client = getAudioClient(key);
  const interaction = await client.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text,
        annotations: [
          {
            type: 'speech_metadata',
            style: 'Clear, calm, friendly executive assistant voice',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: params.language || 'pt-BR',
          voice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('O modelo Gemini TTS não retornou áudio.');
  }
  return {
    buffer: Buffer.from(audio.data, 'base64'),
    contentType: audio.mime_type || 'audio/wav',
  };
}

export async function callExternalChatCompletion(params: {
  provider: 'openai' | 'groq' | 'xai' | 'openrouter';
  model: string;
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  jsonMode?: boolean;
}): Promise<string> {
  const key = getProviderKey(params.provider);
  if (!key) {
    throw new Error(`Configure a chave de API do provedor ${params.provider} nas Configurações.`);
  }

  const endpointMap = {
    openai: 'https://api.openai.com/v1/chat/completions',
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    xai: 'https://api.x.ai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  };

  const payload: Record<string, any> = {
    model: params.model,
    messages: [
      { role: 'system', content: params.systemInstruction },
      ...params.messages,
    ],
  };
  if (params.jsonMode) {
    payload.response_format = { type: 'json_object' };
  }

  const res = await fetch(endpointMap[params.provider], {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${params.provider} HTTP ${res.status}: ${text.slice(0, 260)}`);
  }

  const data: any = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(`O provedor ${params.provider} não retornou texto.`);
  }
  return content;
}

export async function streamExternalChatCompletion(
  params: {
    provider: 'openai' | 'groq' | 'xai' | 'openrouter';
    model: string;
    systemInstruction: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    signal?: AbortSignal;
  },
  onDelta: (chunk: string) => void
): Promise<string> {
  const key = getProviderKey(params.provider);
  if (!key) {
    throw new Error(`Configure a chave de API do provedor ${params.provider} nas Configurações.`);
  }

  const endpointMap = {
    openai: 'https://api.openai.com/v1/chat/completions',
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    xai: 'https://api.x.ai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  };

  const res = await fetch(endpointMap[params.provider], {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model: params.model,
      stream: true,
      messages: [
        { role: 'system', content: params.systemInstruction },
        ...params.messages,
      ],
    }),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    throw new Error(`${params.provider} HTTP ${res.status}: ${text.slice(0, 260)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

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

  return full;
}

/**
 * Server-side speech-to-text fallback used when Electron's built-in Chromium
 * Web Speech API returns 'network' / 'service-not-allowed' or is unavailable.
 * Uses the user's configured Google AI (Gemini) or OpenAI (Whisper) key.
 */
export async function transcribeAudioBuffer(params: {
  buffer: Buffer;
  mimeType: string;
  language?: string;
}): Promise<{ text: string; provider: 'google' | 'groq' | 'openai' }> {
  const groqKey = getProviderKey('groq');
  const googleKey = getProviderKey('google');
  const openaiKey = getProviderKey('openai');
  const lang = params.language === 'en-US' ? 'en' : 'pt';

  // Prefer Groq Whisper Turbo when configured for ultra-low voice latency
  if (groqKey) {
    const ext = params.mimeType.includes('wav')
      ? 'wav'
      : params.mimeType.includes('mp4')
        ? 'm4a'
        : params.mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
    const form = new FormData();
    const fileBytes = new Uint8Array(params.buffer);
    form.append('file', new Blob([fileBytes], { type: params.mimeType }), `speech.${ext}`);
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
        {
          type: 'audio',
          mime_type: params.mimeType,
          data: params.buffer.toString('base64'),
        },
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
    const ext = params.mimeType.includes('wav')
      ? 'wav'
      : params.mimeType.includes('mp4')
        ? 'm4a'
        : params.mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
    const form = new FormData();
    const fileBytes = new Uint8Array(params.buffer);
    form.append('file', new Blob([fileBytes], { type: params.mimeType }), `speech.${ext}`);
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
    'Para transcrição de voz no aplicativo Windows, configure uma chave Groq, Google AI (Gemini) ou OpenAI em Configurações → Provedor de IA.'
  );
  err.code = 'STT_KEY_MISSING';
  err.status = 401;
  throw err;
}


