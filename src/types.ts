export type ThinkingDepth = 'low' | 'medium' | 'high';

export type AutonomyMode = 'supervised' | 'autonomous';

export type RiskLevel = 'low' | 'medium' | 'high';

export type ActionCategory =
  | 'mouse_keyboard'
  | 'apps'
  | 'browser'
  | 'powershell'
  | 'files'
  | 'install'
  | 'processes'
  | 'vision'
  | 'blender_mcp'
  | 'gmail'
  | 'voice';

export type StepStatus =
  | 'pending'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'ready_for_bridge';

export interface AgentStep {
  id: string;
  title: string;
  category: ActionCategory;
  description: string;
  tool: string;
  command: string;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  reversible: boolean;
  expectedOutcome: string;
  fallbackHint: string;
  status?: StepStatus;
  output?: string;
  error?: string;
  executedAt?: string;
}

export interface AgentPlan {
  id: string;
  goal: string;
  createdAt: string;
  thinkingLevel: ThinkingDepth;
  modelUsed: string;
  assistantMessage: string;
  reasoningSummary: string;
  needsUserApproval: boolean;
  errorRecoveryNote: string;
  steps: AgentStep[];
}

export type AuditSeverity = 'info' | 'success' | 'warning' | 'error' | 'security';

export interface AuditEntry {
  id: string;
  timestamp: string;
  category: ActionCategory | 'system' | 'auth';
  title: string;
  detail: string;
  severity: AuditSeverity;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyText: string;
}

export interface BridgeTelemetry {
  connected: boolean;
  version: string;
  os: string;
  hostname: string;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPercent: number;
  cpuPercent: number;
  activeWindow: string;
  blenderMcpConnected: boolean;
  processCount: number;
  checkedAt: string;
}

export interface BridgeConfig {
  url: string;
  pairingToken: string;
}

export interface PendingConfirmation {
  id: string;
  kind: 'step' | 'gmail_send';
  title: string;
  description: string;
  riskLabel: string;
  details: Array<{ label: string; value: string }>;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onCancel?: () => void;
}

export type WorkspaceTab =
  | 'console'
  | 'live'
  | 'gmail'
  | 'vision'
  | 'bridge'
  | 'settings';

export type SettingsSection =
  | 'voice'
  | 'models'
  | 'avatar'
  | 'wakeword'
  | 'microphone'
  | 'automation'
  | 'account'
  | 'general';

export type VoiceProviderId = 'elevenlabs' | 'cartesia' | 'google' | 'openai_tts';
export type AiProviderId = 'google' | 'openai' | 'xai' | 'openrouter';
export type ProviderId = VoiceProviderId | AiProviderId;

export interface ProviderStatusInfo {
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  usesServerDefault?: boolean;
}

export interface VoiceOption {
  id: string;
  name: string;
  provider: VoiceProviderId;
  gender: 'male' | 'female' | 'neutral';
  language: string;
  accent: string;
  description: string;
  tier: string;
  previewText?: string;
}

export interface AiModelOption {
  id: string;
  name: string;
  provider: AiProviderId;
  description: string;
  isFree?: boolean;
}

export type AvatarPresetId = 'exec_male' | 'exec_female' | 'futuristic';
export type AvatarState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface AvatarSettings {
  presetId: AvatarPresetId;
  displayName: string;
  accentColor: 'sky' | 'emerald' | 'slate';
  enableBlinking: boolean;
  enableLipSync: boolean;
  stayOnTop: boolean;
}

export interface WakeWordSettings {
  enabled: boolean;
  phrase: string;
  autoOpenLiveCall: boolean;
  greetingText: string;
}

export interface TropaPersistentSettings {
  selectedVoiceProvider: VoiceProviderId;
  selectedVoiceId: string;
  selectedVoiceName: string;
  autoSpeakResponses: boolean;
  selectedAiProvider: AiProviderId;
  selectedAiModel: string;
  selectedMicDeviceId: string;
  avatar: AvatarSettings;
  wakeWord: WakeWordSettings;
  thinkingLevel: ThinkingDepth;
  autonomyMode: AutonomyMode;
  language: 'pt-BR' | 'en-US';
  lowRamMode: boolean;
}
