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
  | 'mcp'
  | 'media'
  | 'system_power'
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
export type AiProviderId = 'google' | 'openai' | 'groq' | 'xai' | 'openrouter';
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
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted';

export type LiveMicState = 'listening' | 'muted_manual' | 'muted_speaking';

export interface AudioFrame {
  level: number;   // 0..1 overall RMS/energy
  bass: number;    // 0..1 low frequencies
  mid: number;     // 0..1 vocal mid frequencies
  treble: number;  // 0..1 high shimmer frequencies
  bins: Uint8Array | null;
}

export type PermissionCapability =
  | 'microphone'
  | 'screen_capture'
  | 'file_access'
  | 'browser_automation'
  | 'mouse_keyboard'
  | 'app_launching'
  | 'powershell'
  | 'network_access';

export type PermissionDecision = 'ask' | 'always_allow' | 'deny';
export type PermissionResolution = 'allow_once' | 'always_allow' | 'deny';

export interface PermissionEntry {
  capability: PermissionCapability;
  decision: PermissionDecision;
  updatedAt: string;
  lastGrantedAt?: string;
}

export type PermissionStore = Record<PermissionCapability, PermissionEntry>;

export interface PermissionRequest {
  id: string;
  capability: PermissionCapability;
  reason: string;
  operationDetail?: string;
  requiresElevation?: boolean;
  onResolve: (resolution: PermissionResolution) => void;
}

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

export type OrbColorPresetId =
  | 'red'
  | 'blue'
  | 'purple'
  | 'green'
  | 'cyan'
  | 'white'
  | 'amber'
  | 'pink'
  | 'custom';

export interface OrbCustomSettings {
  presetId: OrbColorPresetId;
  colorHex: string;
  glowIntensity: number;  // 0.4 .. 1.8
  animationSpeed: number; // 0.4 .. 2.0
}

export interface TropaPersistentSettings {
  selectedVoiceProvider: VoiceProviderId;
  selectedVoiceId: string;
  selectedVoiceName: string;
  voiceSpeed?: number;
  autoSpeakResponses: boolean;
  selectedAiProvider: AiProviderId;
  selectedAiModel: string;
  liveCallAiProvider: AiProviderId;
  liveCallAiModel: string;
  selectedMicDeviceId: string;
  avatar: AvatarSettings;
  orb: OrbCustomSettings;
  wakeWord: WakeWordSettings;
  thinkingLevel: ThinkingDepth;
  autonomyMode: AutonomyMode;
  language: 'pt-BR' | 'en-US';
  lowRamMode: boolean;
}

export interface WorkspaceFileInfo {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: string;
  extension: string;
  kind: 'file' | 'folder' | 'zip' | 'image' | 'pdf' | 'code' | 'document';
  downloadUrl?: string;
}

export interface GeneratedArtifact {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  mimeType: string;
  kind: 'file' | 'zip' | 'project';
  downloadUrl: string;
  createdAt: string;
}

export interface YouTubeCandidate {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  views: string;
  url: string;
  thumbnailUrl?: string;
  matchScore: number;
  matchReason: string;
}

export interface YouTubeSearchResult {
  query: string;
  bestMatch: YouTubeCandidate | null;
  candidates: YouTubeCandidate[];
  searchUrl: string;
  source: 'youtube_direct' | 'fallback_link';
  note?: string;
}

export type UnifiedActionType =
  | 'create_folder'
  | 'write_file'
  | 'edit_file'
  | 'read_file'
  | 'list_files'
  | 'copy_file'
  | 'move_file'
  | 'rename_file'
  | 'delete_file'
  | 'create_zip'
  | 'extract_zip'
  | 'create_project'
  | 'analyze_files'
  | 'youtube_search_play'
  | 'open_url'
  | 'read_webpage'
  | 'web_search'
  | 'launch_app'
  | 'close_app'
  | 'media_control'
  | 'system_power'
  | 'list_windows'
  | 'focus_window'
  | 'list_tabs'
  | 'switch_tab'
  | 'run_command'
  | 'mcp_call_tool'
  | 'bridge_step';

export interface UnifiedActionItem {
  id: string;
  type: UnifiedActionType;
  title: string;
  description: string;
  target?: string;
  params: Record<string, any>;
  riskLevel: RiskLevel;
  requiresConfirmation: boolean;
  reversible: boolean;
  toolLabel: string;
}

export interface TaskProgressStep {
  id: string;
  title: string;
  toolLabel: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'aborted' | 'awaiting_confirmation';
  detail?: string;
  error?: string;
}

export interface UnifiedAgentResponse {
  assistantMessage: string;
  mode: 'chat' | 'task';
  actions: UnifiedActionItem[];
  spokenSummary?: string;
  modelUsed?: string;
  provider?: AiProviderId;
}

export interface UnifiedExecutionResult {
  assistantMessage: string;
  spokenSummary: string;
  mode: 'chat' | 'task';
  steps: TaskProgressStep[];
  artifacts: GeneratedArtifact[];
  youtubeResult: YouTubeSearchResult | null;
  openedUrls: string[];
  aborted: boolean;
  summary: string;
  pendingConfirmation?: PendingConfirmation | null;
}

export interface AuthorizedFolderEntry {
  path: string;
  label: string;
  addedAt: string;
}

export interface DesktopWindowInfo {
  processId: number;
  processName: string;
  title: string;
}

export interface DesktopCommandResult {
  ok: boolean;
  code?: number | null;
  stdout: string;
  stderr: string;
  error?: string;
  aborted?: boolean;
}

export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
  active: boolean;
  updatedAt: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, any>;
  approved: boolean;
}

export interface McpConnectionSummary {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  hasSecrets: boolean;
  connected: boolean;
  status: 'disconnected' | 'connected' | 'error';
  lastError?: string;
  lastTestedAt?: string;
  tools: McpToolInfo[];
  rawConfigPreview: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrivateCallEntry {
  id: string;
  startedAt: string;
  endedAt?: string;
  summary: string;
  messages: Array<{
    role: 'user' | 'assistant';
    text: string;
    timestamp: string;
  }>;
}

export interface PrivateCallStatus {
  configured: boolean;
  unlocked: boolean;
  retentionDays: number;
  count: number;
}
