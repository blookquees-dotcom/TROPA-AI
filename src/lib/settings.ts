import type {
  AvatarPresetId,
  BackgroundSettings,
  CursorSettings,
  DesktopCompanionSettings,
  LocalModelDefaults,
  OrbColorPresetId,
  TropaPersistentSettings,
} from '../types';

export const DEFAULT_LOCAL_MODELS: LocalModelDefaults = {
  activeMode: 'online',
  defaultChatModelId: '',
  defaultVisionModelId: '',
  defaultCodingModelId: '',
};

export const DEFAULT_COMPANION_SETTINGS: DesktopCompanionSettings = {
  enabled: true,
  alwaysOnTop: true,
  autoCollapseIdle: true,
  scale: 1,
  opacity: 0.94,
  positionX: null,
  positionY: null,
  visionEnabled: false,
  pushToTalkMode: false,
  pushToTalkHotkey: 'Alt+Space',
  selectedOutputDeviceId: '',
  lockedScreenBehavior: 'pause',
  gameOverlayMode: 'borderless_top',
  sounds: {
    enabled: true,
    volume: 0.45,
    activityTicks: true,
    events: {
      activating: true,
      listening: true,
      thinking: true,
      executing: true,
      awaiting_auth: true,
      done: true,
      error: true,
    },
  },
  powerPrefs: {
    skipRestartConfirmation: false,
    skipShutdownConfirmation: false,
    countdownSeconds: 10,
  },
  accentColor: '#ef4444',
  rgbMode: 'rgb_cycle',
  micEnabled: true,
};

export const DEFAULT_CURSOR_SETTINGS: CursorSettings = {
  presetId: 'system',
  scope: 'app_only',
  enabled: false,
  size: 32,
  hotspotX: 10,
  hotspotY: 8,
  animated: true,
  animationSpeed: 1,
  emojiChar: '🔥',
  importedCursor: null,
};

export const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = {
  effectId: 'minimal_black',
  customImageDataUrl: null,
  customImageOpacity: 0.35,
  mouseEffects: {
    enabled: false,
    followParticles: true,
    glowTrail: true,
    clickRipples: true,
    fadingSparks: true,
    energyField: false,
    particleAttraction: true,
    hoverGlow: true,
    intensity: 1,
    speed: 1,
  },
};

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
  codingAiProvider: 'google',
  codingAiModel: 'gemini-helium',
  economyAiProvider: 'google',
  economyAiModel: 'gemini-3.5-flash-lite',
  autoModelRouting: true,
  fallbackAiProvider: 'groq',
  fallbackAiModel: 'openai/gpt-oss-120b',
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
  cursor: DEFAULT_CURSOR_SETTINGS,
  background: DEFAULT_BACKGROUND_SETTINGS,
  companion: DEFAULT_COMPANION_SETTINGS,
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
  localModels: DEFAULT_LOCAL_MODELS,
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
      codingAiProvider: parsed?.codingAiProvider || parsed?.selectedAiProvider || DEFAULT_TROPA_SETTINGS.codingAiProvider,
      codingAiModel: parsed?.codingAiModel || parsed?.selectedAiModel || DEFAULT_TROPA_SETTINGS.codingAiModel,
      economyAiProvider: parsed?.economyAiProvider || DEFAULT_TROPA_SETTINGS.economyAiProvider,
      economyAiModel: parsed?.economyAiModel || DEFAULT_TROPA_SETTINGS.economyAiModel,
      autoModelRouting: typeof parsed?.autoModelRouting === 'boolean' ? parsed.autoModelRouting : DEFAULT_TROPA_SETTINGS.autoModelRouting,
      fallbackAiProvider: parsed?.fallbackAiProvider !== undefined ? parsed.fallbackAiProvider : DEFAULT_TROPA_SETTINGS.fallbackAiProvider,
      fallbackAiModel: parsed?.fallbackAiModel !== undefined ? parsed.fallbackAiModel : DEFAULT_TROPA_SETTINGS.fallbackAiModel,
      avatar: { ...DEFAULT_TROPA_SETTINGS.avatar, ...(parsed?.avatar || {}) },
      orb: { ...DEFAULT_TROPA_SETTINGS.orb, ...(parsed?.orb || {}) },
      cursor: {
        ...DEFAULT_CURSOR_SETTINGS,
        ...(parsed?.cursor || {}),
        importedCursor: parsed?.cursor?.importedCursor || null,
      },
      background: {
        ...DEFAULT_BACKGROUND_SETTINGS,
        ...(parsed?.background || {}),
        mouseEffects: {
          ...DEFAULT_BACKGROUND_SETTINGS.mouseEffects,
          ...(parsed?.background?.mouseEffects || {}),
        },
      },
      companion: {
        ...DEFAULT_COMPANION_SETTINGS,
        ...(parsed?.companion || {}),
        sounds: {
          ...DEFAULT_COMPANION_SETTINGS.sounds,
          ...(parsed?.companion?.sounds || {}),
          events: {
            ...DEFAULT_COMPANION_SETTINGS.sounds.events,
            ...(parsed?.companion?.sounds?.events || {}),
          },
        },
        powerPrefs: {
          ...DEFAULT_COMPANION_SETTINGS.powerPrefs,
          ...(parsed?.companion?.powerPrefs || {}),
        },
      },
      wakeWord: { ...DEFAULT_TROPA_SETTINGS.wakeWord, ...(parsed?.wakeWord || {}) },
      localModels: { ...DEFAULT_LOCAL_MODELS, ...(parsed?.localModels || {}) },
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
