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
export type AiProviderId =
  | 'google'
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'qwen'
  | 'openrouter'
  | 'local'
  | `custom-${string}`;
export type ProviderId = VoiceProviderId | Exclude<AiProviderId, `custom-${string}`>;

export interface ProviderStatusInfo {
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  usesServerDefault?: boolean;
  baseUrl?: string;
}

export interface CustomProviderInfo {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  configured: boolean;
  maskedKey: string;
  status: 'unverified' | 'connected' | 'error';
  lastVerifiedAt?: string;
  lastError?: string;
  createdAt: string;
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
  tier?: 'free_tier' | 'paid' | 'custom';
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  contextWindow?: string;
  rateLimitNote?: string;
  category?: 'fast' | 'balanced' | 'pro' | 'coding' | 'free' | 'paid' | 'custom';
}

export interface CatalogProviderEntry {
  id: string;
  vaultProvider: Exclude<AiProviderId, `custom-${string}`>;
  name: string;
  vendor: string;
  category: 'free' | 'paid';
  billingSummary: string;
  officialDocsUrl: string;
  defaultModel: string;
  supportsCustomBaseUrl?: boolean;
  defaultBaseUrl?: string;
  models: AiModelOption[];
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

export type CursorPresetId =
  | 'system'
  | 'classic_modern'
  | 'neon_red'
  | 'futuristic_blue'
  | 'sword'
  | 'katana'
  | 'energy_ball'
  | 'red_orb'
  | 'custom_emoji'
  | 'futuristic_hand'
  | 'gaming'
  | 'pixel'
  | 'fire'
  | 'electric'
  | 'space'
  | 'minimal_white'
  // TROPA AI 5.0 — 21 new distinct cursor styles
  | 'neon_green'
  | 'neon_purple'
  | 'neon_gold'
  | 'cyber_arrow'
  | 'laser_crimson'
  | 'holo_triangle'
  | 'plasma_sword'
  | 'lightsaber_red'
  | 'scythe_shadow'
  | 'trident_cyber'
  | 'plasma_orb'
  | 'void_sphere'
  | 'solar_flare'
  | 'phoenix_flame'
  | 'storm_bolt'
  | 'pixel_sword'
  | 'pixel_heart'
  | 'radar_crosshair'
  | 'diamond_sharp'
  | 'rocket_cursor'
  | 'phantom_claw'
  | 'custom';

export type CursorScopeMode = 'app_only' | 'windows_global';

export interface CustomImportedCursor {
  id: string;
  name: string;
  dataUrl: string;
  rawBase64?: string;
  format: 'png' | 'cur' | 'ani' | 'ico' | 'webp';
  aspectRatio?: number;
}

export interface CursorSettings {
  presetId: CursorPresetId;
  scope: CursorScopeMode;
  enabled: boolean;
  size: number;           // 20 .. 64 px
  hotspotX: number;       // 0 .. 100 %
  hotspotY: number;       // 0 .. 100 %
  animated: boolean;
  animationSpeed: number; // 0.4 .. 2.0
  emojiChar: string;
  importedCursor: CustomImportedCursor | null;
}

export type BackgroundEffectId =
  | 'minimal_black'
  | 'red_particles'
  | 'space'
  | 'stars'
  | 'energy_waves'
  | 'futuristic_lines'
  | 'smoke'
  | 'luminous_particles'
  | 'custom_image';

export interface MouseEffectSettings {
  enabled: boolean;
  followParticles: boolean;
  glowTrail: boolean;
  clickRipples: boolean;
  fadingSparks: boolean;
  energyField: boolean;
  particleAttraction: boolean;
  hoverGlow: boolean;
  intensity: number; // 0.2 .. 2.0
  speed: number;     // 0.2 .. 2.0
}

export interface BackgroundSettings {
  effectId: BackgroundEffectId;
  customImageDataUrl: string | null;
  customImageOpacity: number; // 0.1 .. 0.85
  mouseEffects: MouseEffectSettings;
}

export type CompanionPillState =
  | 'idle'
  | 'activating'
  | 'listening'
  | 'thinking'
  | 'executing'
  | 'awaiting_auth'
  | 'done'
  | 'error';

export interface CompanionSoundSettings {
  enabled: boolean;
  volume: number;         // 0.0 .. 1.0
  activityTicks: boolean;
  events: Record<Exclude<CompanionPillState, 'idle'>, boolean>;
}

export interface PowerPreferences {
  skipRestartConfirmation: boolean;
  skipShutdownConfirmation: boolean;
  countdownSeconds: number; // 5 .. 60
}

export interface DesktopCompanionSettings {
  enabled: boolean;
  alwaysOnTop: boolean;
  autoCollapseIdle: boolean;
  scale: number;            // 0.8 .. 1.35
  opacity: number;          // 0.45 .. 1.0
  positionX: number | null; // null = centered
  positionY: number | null; // null = top edge (16px)
  visionEnabled: boolean;
  pushToTalkMode: boolean;
  pushToTalkHotkey: string;
  selectedOutputDeviceId: string;
  lockedScreenBehavior: 'pause' | 'limited';
  gameOverlayMode: 'borderless_top' | 'hide_fullscreen';
  sounds: CompanionSoundSettings;
  powerPrefs: PowerPreferences;
  accentColor?: string;
  rgbMode?: 'solid' | 'rgb_cycle';
  micEnabled?: boolean;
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
  codingAiProvider?: AiProviderId;
  codingAiModel?: string;
  economyAiProvider?: AiProviderId;
  economyAiModel?: string;
  autoModelRouting?: boolean;
  fallbackAiProvider?: AiProviderId | '';
  fallbackAiModel?: string;
  selectedMicDeviceId: string;
  avatar: AvatarSettings;
  orb: OrbCustomSettings;
  cursor?: CursorSettings;
  background?: BackgroundSettings;
  companion?: DesktopCompanionSettings;
  wakeWord: WakeWordSettings;
  thinkingLevel: ThinkingDepth;
  autonomyMode: AutonomyMode;
  language: 'pt-BR' | 'en-US';
  lowRamMode: boolean;
  localModels?: LocalModelDefaults;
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
  | 'inspect_tab'
  | 'interact_tab'
  | 'capture_screenshot'
  | 'open_editor'
  | 'compare_versions'
  | 'run_command'
  | 'mcp_call_tool'
  | 'create_alarm'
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

export interface TaskScreenshot {
  id: string;
  label: string;
  phase: 'before' | 'after' | 'step' | 'manual';
  dataUrl?: string;
  url?: string;
  relativePath?: string;
  savedInProject?: boolean;
  sourceTitle?: string;
  capturedAt: string;
}

export interface TaskProgressStep {
  id: string;
  title: string;
  toolLabel: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'aborted' | 'awaiting_confirmation';
  detail?: string;
  result?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface TokenUsageBadge {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  tier: 'free_tier' | 'paid' | 'custom' | 'local';
  modelUsed: string;
  provider: string;
  warning?: string;
  fallbackFrom?: string;
}

export interface BackgroundTask {
  id: string;
  title: string;
  goal: string;
  status: 'running' | 'completed' | 'failed' | 'aborted' | 'awaiting_confirmation';
  startedAt: string;
  finishedAt?: string;
  currentApp?: string;
  modifiedFiles: string[];
  createdFiles: string[];
  backups: string[];
  steps: TaskProgressStep[];
  screenshots: TaskScreenshot[];
  artifacts: GeneratedArtifact[];
  errors: Array<{ stepTitle: string; message: string }>;
  testsPassed: string[];
  testsFailed: string[];
  pendingUserActions: string[];
  tokenUsage?: TokenUsageBadge;
  summary?: string;
  assistantMessage?: string;
  youtubeResult?: YouTubeSearchResult | null;
  openedUrls: string[];
}

export interface UnifiedAgentResponse {
  assistantMessage: string;
  mode: 'chat' | 'task';
  taskTitle?: string;
  actions: UnifiedActionItem[];
  spokenSummary?: string;
  modelUsed?: string;
  provider?: AiProviderId;
  usage?: TokenUsageBadge;
  warning?: string;
}

export interface UnifiedExecutionResult {
  assistantMessage: string;
  spokenSummary: string;
  mode: 'chat' | 'task';
  taskTitle?: string;
  steps: TaskProgressStep[];
  artifacts: GeneratedArtifact[];
  screenshots: TaskScreenshot[];
  modifiedFiles: string[];
  createdFiles: string[];
  backups: string[];
  testsPassed: string[];
  testsFailed: string[];
  pendingUserActions: string[];
  currentApp?: string;
  youtubeResult: YouTubeSearchResult | null;
  openedUrls: string[];
  aborted: boolean;
  summary: string;
  usage?: TokenUsageBadge;
  warning?: string;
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

export interface McpCapabilities {
  playToolName?: string;
  stopToolName?: string;
  screenshotToolName?: string;
  logsToolName?: string;
  hasPlayTest: boolean;
  hasStopTest: boolean;
  hasScreenshot: boolean;
  hasLogs: boolean;
}

export interface McpErrorEntry {
  at: string;
  message: string;
  context?: string;
}

export interface McpConnectionSummary {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  hasSecrets: boolean;
  connected: boolean;
  status: 'disconnected' | 'connected' | 'error';
  lastError?: string;
  lastTestedAt?: string;
  errorHistory?: McpErrorEntry[];
  capabilities?: McpCapabilities;
  tools: McpToolInfo[];
  rawConfigPreview: string;
  expandedPreview?: string;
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

export interface UsageSummaryResponse {
  budget: {
    dailyLimitUsd: number;
    monthlyLimitUsd: number;
    warningThresholdPct: number;
    blockWhenLimitReached: boolean;
    authorizedPaidProviders: string[];
  };
  totals: {
    dailyCostUsd: number;
    dailyTokens: number;
    monthlyCostUsd: number;
    monthlyTokens: number;
    dailyWarning: boolean;
    monthlyWarning: boolean;
    dailyLimitHit: boolean;
    monthlyLimitHit: boolean;
  };
  totalRequests: number;
  byProvider: Record<string, { tokens: number; costUsd: number; requests: number }>;
  byConversation: Array<{ id: string; tokens: number; costUsd: number; requests: number; lastAt: string }>;
  byTask: Array<{ id: string; label: string; tokens: number; costUsd: number; requests: number; lastAt: string }>;
  recent: Array<{
    id: string;
    timestamp: string;
    mode: string;
    provider: string;
    model: string;
    totalTokens: number;
    estimatedCostUsd: number;
    tier: string;
    taskLabel?: string;
  }>;
}

// ---- TROPA AI: Local Models & Free Library ----
export type LocalModelFormat = 'gguf' | 'safetensors' | 'ollama_managed' | 'unknown';
export type LocalModelCapability = 'text' | 'vision' | 'audio' | 'code' | 'multimodal' | 'tools' | 'thinking' | 'embedding';
export type LocalModelRuntimeId = 'ollama' | 'safetensors_adapter' | 'none';
export type LocalCompatibilityLevel = 'green' | 'yellow' | 'red';

export interface LocalCompatibilityReport {
  level: LocalCompatibilityLevel;
  label: string;
  explanation: string;
  estimatedRuntimeRamBytes: number;
  estimatedDiskBytes: number;
  usesGpu: boolean;
  risks: string[];
  allowUserTest: boolean;
}

export type LocalModelStatus =
  | 'installed'
  | 'ready'
  | 'loaded'
  | 'needs_runtime'
  | 'needs_conversion'
  | 'incomplete'
  | 'error';

export interface LocalModelDefaults {
  activeMode: 'online' | 'local';
  defaultChatModelId: string;
  defaultVisionModelId: string;
  defaultCodingModelId: string;
}

export interface LocalHardwareInfo {
  platform: string;
  arch: string;
  ramTotalBytes: number;
  ramFreeBytes: number;
  diskTotalBytes: number;
  diskFreeBytes: number;
  gpuName: string | null;
  gpuVramTotalBytes: number | null;
  gpuVramFreeBytes: number | null;
  cpuCores: number;
  cpuModel?: string | null;
}

export interface LocalRuntimeStatus {
  ollamaInstalled: boolean;
  ollamaRunning: boolean;
  ollamaVersion: string | null;
  ollamaEndpoint: string;
  installedTags: string[];
  loadedModels: Array<{ name: string; sizeBytes: number; sizeVramBytes: number; expiresAt?: string }>;
  installUrl: string;
  checkedAt: string;
  error?: string;
}

export interface LocalModelInspectionResult {
  ok: boolean;
  sourcePath: string;
  isDirectory: boolean;
  exists: boolean;
  empty: boolean;
  format: LocalModelFormat;
  formatRecognized: boolean;
  complete: boolean;
  runtimeCompatible: boolean;
  compatibleRuntime: LocalModelRuntimeId;
  runtimeNote: string;
  name: string;
  family: string;
  version: string;
  quantization: string;
  architecture: string;
  capabilities: LocalModelCapability[];
  supportsVision: boolean;
  visionEvidence: string;
  totalSizeBytes: number;
  estimatedRamBytes: number;
  hasEnoughDisk: boolean;
  hasEnoughRam: boolean;
  memoryWarning: string | null;
  filesFound: Array<{ relativePath: string; sizeBytes: number }>;
  missingFiles: string[];
  dangerousFilesIgnored: string[];
  sha256: string | null;
  sha256MatchesExpected: boolean | null;
  integrityStatus: 'verified_sha256' | 'mismatch_sha256' | 'structural_only' | 'invalid';
  integrityNote: string;
  mmprojRelativePath: string | null;
  duplicateOf: { id: string; name: string; installedAt: string; sizeBytes: number } | null;
  errors: string[];
  warnings: string[];
  diagnosticText: string;
}

export interface LocalModelEntry {
  id: string;
  name: string;
  family: string;
  families?: string[];
  version: string;
  quantization: string;
  architecture: string;
  parameterSize?: string | null;
  contextLength?: number | null;
  rawCapabilities?: string[];
  metadataSource?: 'ollama_show' | 'gguf_header' | 'safetensors_config' | 'catalog_fallback';
  format: LocalModelFormat;
  runtime: LocalModelRuntimeId;
  ollamaTag: string | null;
  capabilities: LocalModelCapability[];
  supportsVision: boolean;
  visionEvidence: string;
  sizeBytes: number;
  estimatedRamBytes: number;
  compatibility?: LocalCompatibilityReport;
  managedPath: string;
  entryFileRelative: string | null;
  mmprojRelativePath: string | null;
  sha256: string | null;
  integrityStatus: 'verified_sha256' | 'mismatch_sha256' | 'structural_only' | 'invalid';
  integrityNote: string;
  status: LocalModelStatus;
  sourceOrigin: 'import_file' | 'import_folder' | 'download_ollama' | 'download_direct' | 'ollama_detected';
  sourceUrl?: string;
  license?: string;
  installedAt: string;
  lastTestedAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastError?: string;
}

export interface LocalModelCatalogItem {
  id: string;
  name: string;
  developer: string;
  ollamaTag: string;
  sizeLabel: string;
  approxSizeBytes: number;
  format: LocalModelFormat;
  supportsVision: boolean;
  capabilities: LocalModelCapability[];
  requirements: string;
  approxRamGb: number;
  license: string;
  runtimeCompatible: boolean;
  runtime: LocalModelRuntimeId;
  officialUrl: string;
  description: string;
  downloadMode: 'ollama_pull' | 'direct_https';
  directDownloadUrl?: string;
  expectedSha256?: string;
  compatibility?: LocalCompatibilityReport;
}

export interface LocalTransferJob {
  id: string;
  kind: 'import' | 'download';
  modelName: string;
  ollamaTag?: string;
  status: 'queued' | 'running' | 'paused' | 'verifying' | 'registering' | 'completed' | 'failed' | 'canceled';
  progressPct: number;
  bytesDone: number;
  bytesTotal: number;
  speedBytesPerSec: number;
  message: string;
  error?: string;
  diagnosticText?: string;
  startedAt: string;
  updatedAt: string;
  resultModelId?: string;
  canPause: boolean;
  canResume: boolean;
  sourcePath?: string;
  catalogId?: string;
  stagingPath?: string;
  recoverable?: boolean;
}

export interface LocalModelTestResult {
  ok: boolean;
  modelId: string;
  kind: 'text' | 'vision';
  prompt: string;
  responseText: string;
  latencyMs: number;
  error?: string;
  diagnosticText: string;
  testedAt: string;
}

