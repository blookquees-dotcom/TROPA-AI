import type { AvatarPresetId, TropaPersistentSettings } from '../types';

export const SETTINGS_STORAGE_KEY = 'tropa_ai_settings_v2';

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
  autoSpeakResponses: true,
  selectedAiProvider: 'google',
  selectedAiModel: 'gemini-helium',
  selectedMicDeviceId: '',
  avatar: {
    presetId: 'futuristic',
    displayName: 'TROPA',
    accentColor: 'sky',
    enableBlinking: true,
    enableLipSync: true,
    stayOnTop: true,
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
      avatar: { ...DEFAULT_TROPA_SETTINGS.avatar, ...(parsed?.avatar || {}) },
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
