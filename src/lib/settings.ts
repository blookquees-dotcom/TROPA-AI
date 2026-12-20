import type { AvatarPresetId, OrbColorPresetId, TropaPersistentSettings } from '../types';

export const SETTINGS_STORAGE_KEY = 'tropa_ai_settings_v2';

export const ORB_COLOR_PRESETS: Array<{
  id: OrbColorPresetId;
  label: string;
  hex: string;
}> = [
  { id: 'red', label: 'Vermelho', hex: '#ef4444' },
  { id: 'blue', label: 'Azul', hex: '#3b82f6' },
  { id: 'purple', label: 'Roxo', hex: '#a855f7' },
  { id: 'green', label: 'Verde', hex: '#22c55e' },
  { id: 'cyan', label: 'Ciano', hex: '#06b6d4' },
  { id: 'white', label: 'Branco', hex: '#f4f4f5' },
  { id: 'amber', label: 'Âmbar', hex: '#f59e0b' },
  { id: 'pink', label: 'Rosa', hex: '#ec4899' },
];

export const AVATAR_PRESETS: Array<{
  id: AvatarPresetId;
  label: string;
  description: string;
  imageUrl: string;
}> = [
  {
    id: 'exec_male',
    label: 'Executivo Clássico',
    description: 'Visual profissional sereno e confiante.',
    imageUrl: '/src/assets/images/tropa_avatar_exec_male_1797723851641.jpg',
  },
  {
    id: 'exec_female',
    label: 'Especialista Studio',
    description: 'Expressão acolhedora e postura executiva.',
    imageUrl: '/src/assets/images/tropa_avatar_exec_female_1797723851541.jpg',
  },
  {
    id: 'futuristic',
    label: 'Assistente Digital',
    description: 'Estética minimalista em iluminação fria.',
    imageUrl: '/src/assets/images/tropa_avatar_futuristic_1797723852242.jpg',
  },
];

export const DEFAULT_TROPA_SETTINGS: TropaPersistentSettings = {
  selectedVoiceProvider: 'google',
  selectedVoiceId: 'Kore',
  selectedVoiceName: 'Kore',
  voiceSpeed: 1,
  autoSpeakResponses: true,
  selectedAiProvider: 'google',
  selectedAiModel: 'gemini-helium',
  liveCallAiProvider: 'google',
  liveCallAiModel: 'gemini-3.5-flash-lite',
  selectedMicDeviceId: '',
  avatar: {
    presetId: 'futuristic',
    displayName: 'TROPA',
    accentColor: 'sky',
    enableBlinking: true,
    enableLipSync: true,
    stayOnTop: true,
  },
  orb: {
    presetId: 'red',
    colorHex: '#ef4444',
    glowIntensity: 1,
    animationSpeed: 1,
  },
  wakeWord: {
    enabled: false,
    phrase: 'tropa',
    autoOpenLiveCall: true,
    greetingText: 'Senhor, o que posso fazer por você?',
  },
  thinkingLevel: 'high',
  autonomyMode: 'supervised',
  language: 'pt-BR',
  lowRamMode: true,
};

export function loadTropaSettings(): TropaPersistentSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_TROPA_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_TROPA_SETTINGS,
      ...parsed,
      liveCallAiProvider: parsed?.liveCallAiProvider || parsed?.selectedAiProvider || DEFAULT_TROPA_SETTINGS.liveCallAiProvider,
      liveCallAiModel: parsed?.liveCallAiModel || parsed?.selectedAiModel || DEFAULT_TROPA_SETTINGS.liveCallAiModel,
      avatar: { ...DEFAULT_TROPA_SETTINGS.avatar, ...(parsed?.avatar || {}) },
      orb: { ...DEFAULT_TROPA_SETTINGS.orb, ...(parsed?.orb || {}) },
      wakeWord: { ...DEFAULT_TROPA_SETTINGS.wakeWord, ...(parsed?.wakeWord || {}) },
    };
  } catch {
    return DEFAULT_TROPA_SETTINGS;
  }
}

export function saveTropaSettings(settings: TropaPersistentSettings): void {
  try {
    // Only non-secret UI preferences are stored in localStorage.
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function getAvatarImageUrl(presetId: AvatarPresetId): string {
  return AVATAR_PRESETS.find((p) => p.id === presetId)?.imageUrl || AVATAR_PRESETS[2].imageUrl;
}
