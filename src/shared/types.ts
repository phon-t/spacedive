export type Platform = 'darwin' | 'win32' | 'linux';

export type SessionMode = 'act' | 'teach';

export type ReplyMode = 'text' | 'voice';

export type SessionState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'acting'
  | 'awaiting_confirm'
  | 'paused'
  | 'error';

export type ActionSpeed = 'deliberate' | 'balanced' | 'fast';

export type ModelSpeed = 'default' | 'fastest';

export type ThemeMode = 'system' | 'dark' | 'light';

export type ProviderKind =
  | 'openai-compatible'
  | 'openai-realtime'
  | 'anthropic'
  | 'gemini'
  | 'gemini-live';

export interface ProviderProfile {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  fastestModel?: string;
  /** Companion REST model when a realtime-only profile is used in text mode. */
  companionModel?: string;
  voice?: string;
  supportsVision: boolean;
  supportsRealtimeVoice: boolean;
  docsUrl?: string;
  setupHint?: string;
  /** True when the key came from process.env (kept ephemeral, never saved to disk). */
  apiKeyFromEnv?: boolean;
  headers?: Record<string, string>;
  /** Optional custom STT endpoint (OpenAI-compatible /audio/transcriptions). */
  sttBaseUrl?: string;
  sttApiKey?: string;
  sttModel?: string;
  /** Optional custom TTS endpoint (OpenAI-compatible /audio/speech). */
  ttsBaseUrl?: string;
  ttsApiKey?: string;
  ttsModel?: string;
  ttsVoice?: string;
  /** Optional user-configured pricing (USD per 1M tokens). 0 means explicitly free. */
  inputPricePer1M?: number;
  outputPricePer1M?: number;
  /** Optional per-provider HTTP timeout in seconds (defaults to 180s). */
  requestTimeoutSec?: number;
}

export type OverlayFontFamily = 'sans' | 'serif' | 'mono' | 'handwriting';
export type OverlayFontWeight = 'normal' | 'medium' | 'semibold' | 'bold';

export interface OverlayStyle {
  noteBackground: string;
  noteTextColor: string;
  accentColor: string;
  strokeWidth: number;
  fontSize: number;
  fontFamily?: OverlayFontFamily;
  fontWeight?: OverlayFontWeight;
  /** When true, show optional element labels on draw_canvas illustrations (default false so portrait faces stay clean). */
  showCanvasLabels?: boolean;
}

export type CursorShape = 'skydive' | 'arrow' | 'dot' | 'crosshair' | 'ring';
export type CursorSize = 'sm' | 'md' | 'lg' | 'xl';
export type CursorLook = 'obsidian' | 'paper' | 'amber' | 'emerald' | 'cobalt' | 'rose' | 'custom';
export type PointerMode = 'parked' | 'system';
export type AccentPreset = 'monochrome' | 'amber' | 'emerald' | 'cobalt' | 'rose';
export type HudCornerStyle = 'pill' | 'rounded';
export type HudWidthPreset = 'slim' | 'standard' | 'wide';
export type HudEmblem = 'orb' | 'mascot';

export type MascotPaletteId = 'crimson' | 'mono' | 'blue' | 'violet' | 'emerald' | 'solar' | 'custom';
export type MascotEyeStyle = 'oval' | 'spikey';

export interface MascotConfig {
  palette: MascotPaletteId;
  /** Custom hue (0..360) used when palette === 'custom'. */
  hue: number;
  /** Flame intensity multiplier (0.4..1.6). */
  intensity: number;
  eyeStyle: MascotEyeStyle;
  /** When true, suppresses outer colored flames/embers and renders only the low-intensity small white core flame. */
  flameOff: boolean;
  /** Pause idle animation (still reacts smoothly to palette/eye changes). */
  paused: boolean;
}

export interface HudPosition {
  x: number;
  y: number;
}

export interface CursorStyle {
  shape: CursorShape;
  size: CursorSize;
  look: CursorLook;
  customColor?: string;
  /** 'parked' = independent virtual agent cursor that keeps user's real OS pointer parked; 'system' = moves system cursor directly. */
  pointerMode?: PointerMode;
  showLabel: boolean;
  showRipple: boolean;
  showTrail: boolean;
}

export interface HudAppearance {
  width: HudWidthPreset;
  /** Surface opacity for the floating bar & drawer (0.6..0.98). */
  opacity: number;
  corner: HudCornerStyle;
  /** When true, rest as a sleek floating orb/emblem and expand to command bar on hover. */
  autoCollapse?: boolean;
  /** Visual emblem in the floating pill: refined optical 'orb' (default) or legacy 'mascot'. */
  emblem?: HudEmblem;
}

export interface HotkeyConfig {
  toggleSession: string;
  toggleHud?: string;
  switchInputMode: string;
  toggleMute: string;
  clearOverlay: string;
}

export interface SafetyConfig {
  confirmHighRisk: boolean;
  /** Seconds before auto-cancelling (0 = wait indefinitely until human acts). */
  confirmTimeoutSec: number;
  /** Auto-pause execution if human moves mouse noticeably. */
  humanInputPriority: boolean;
  /** Minimum physical cursor delta (logical px) to pause (reduces jitter false positives). */
  mouseTakeoverThresholdPx?: number;
  /** Additional user-defined patterns that always require confirmation. */
  customConfirmKeywords: string[];
  /** Actions auto-approved for the rest of the session (kept in RAM only). */
  sessionAllowedCategories: RiskCategory[];
  /** Internal one-time migration marker ensuring mouse movement never stops runs by default. */
  mouseTakeoverOffV2Applied?: boolean;
  /** Internal one-time migration marker switching confirmTimeoutSec default from 30 -> 0. */
  confirmNoTimeoutV2Applied?: boolean;
}

export interface UsageBudgetConfig {
  /** Soft cap in minutes per session (0 = unlimited). */
  maxSessionMinutes: number;
  /** Soft cap in tool steps per task (0 = unlimited). */
  maxStepsPerTask: number;
  /** Warn when reaching this fraction of the budget (0..1). */
  warnThreshold: number;
  /** Internal one-time migration marker removing legacy 40-step task limit. */
  unlimitedTaskStepsV2Applied?: boolean;
}

export interface PrivacyConfig {
  /** Never write screenshots or audio to disk (always true by default). */
  ephemeralMediaOnly: boolean;
  /** Keep text transcript in memory only for the current session. */
  saveTranscriptHistory: boolean;
  /** Start every app launch with a clean empty session instead of restoring prior session history. */
  clearSessionOnLaunch?: boolean;
  /** Exclude SpaceDive overlay windows from screen shares/recordings (default false; SpaceDive always hides itself for its own AI screenshots). */
  excludeOverlayFromCapture: boolean;
  /** Internal one-time migration marker for switching default screen-share visibility to visible. */
  screenShareDefaultV2Applied?: boolean;
  /** App window titles to redact/skip capturing. */
  blockedWindowPatterns: string[];
}

export interface MemoryItem {
  id: string;
  text: string;
  createdAt: number;
}

export interface SpaceDiveSettings {
  activeProviderId: string;
  fallbackProviderId?: string;
  providers: ProviderProfile[];
  mode: SessionMode;
  /** Independent control: reply via on-screen text vs spoken audio. */
  replyMode: ReplyMode;
  actionSpeed: ActionSpeed;
  modelSpeed: ModelSpeed;
  theme: ThemeMode;
  customInstructions: string;
  voiceEnabled: boolean;
  autoSpeakReplies: boolean;
  vadThreshold: number;
  overlayStyle: OverlayStyle;
  hotkeys: HotkeyConfig;
  safety: SafetyConfig;
  usage: UsageBudgetConfig;
  privacy: PrivacyConfig;
  inputDriver: 'auto' | 'native' | 'mock';
  dryRun: boolean;
  preferredDisplayId?: string;
  frameDiffEnabled?: boolean;
  /** Remembers whether the floating HUD panel was left expanded or collapsed. */
  hudExpanded?: boolean;
  /** First-run setup wizard completion flag. */
  onboardingComplete?: boolean;
  /** Subtle UI accent preset (defaults to restrained monochrome). */
  accentPreset?: AccentPreset;
  /** Custom virtual mouse pointer appearance & behavior. */
  cursorStyle?: CursorStyle;
  /** Compact floating bar sizing, translucency, and corner shape. */
  hudAppearance?: HudAppearance;
  /** Animated Flame Skull mascot customization. */
  mascot?: MascotConfig;
  /** Saved screen coordinates for the draggable floating HUD window. */
  hudPosition?: HudPosition;
  /** IDs of default/built-in provider presets intentionally deleted by the user (skipped on restart). */
  removedProviderIds?: string[];
  /** Speech input engine preference: 'tinyasr' (offline WASM), 'realtime', or 'cloud-stt'. */
  speechEngine?: 'tinyasr' | 'realtime' | 'cloud-stt';
  /** Active language code for TinyASR offline STT (e.g. 'en', 'hi', 'es', 'fr', 'de'). */
  tinyAsrLanguage?: string;
  /** Optional ~700 KB paragraph formatter model for TinyASR. */
  tinyAsrUsePara?: boolean;
}

export type RiskCategory =
  | 'destructive_file'
  | 'send_message'
  | 'financial'
  | 'publish_export'
  | 'system_command'
  | 'credential_sensitive'
  | 'custom_rule';

export interface RiskAssessment {
  requiresConfirm: boolean;
  level: 'low' | 'medium' | 'high';
  category?: RiskCategory;
  reason?: string;
}

export type AnnotationKind =
  | 'pointer'
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'line'
  | 'arrow'
  | 'path'
  | 'svg_path'
  | 'note'
  | 'badge'
  | 'icon'
  | 'spotlight';

export interface StepEvent {
  id: string;
  label: string;
  phase: 'observe' | 'plan' | 'act' | 'teach' | 'gate' | 'done';
  status: 'running' | 'ok' | 'blocked' | 'error';
  durationMs?: number;
  timestamp: number;
}

export interface OverlayPoint {
  x: number; // Normalized 0..1 relative to captured display
  y: number; // Normalized 0..1 relative to captured display
}

export interface OverlayAnnotation {
  id: string;
  kind: AnnotationKind;
  /** Optional group ID so multi-stroke sketches/diagrams/scoreboards update or clear atomically. */
  groupId?: string;
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
  x2?: number; // For arrow/rect/line end
  y2?: number;
  radius?: number; // Normalized radius relative to min(width, height)
  rx?: number; // Normalized horizontal radius for ellipse
  ry?: number; // Normalized vertical radius for ellipse
  points?: OverlayPoint[]; // For freehand ink path
  /** Normalized 0..1000 SVG path command string for expressive vector drawings. */
  svgPath?: string;
  /** Smooth Catmull-Rom Bezier curve fitting for paths (default true). */
  smooth?: boolean;
  /** Graceful curved arc for arrows. */
  curved?: boolean;
  /** Optional fill color and opacity for shapes/paths. */
  fill?: string;
  fillOpacity?: number;
  dashed?: boolean;
  closed?: boolean;
  /** Built-in crisp vector icon name (rock, paper, scissors, check, cross, star, heart, trophy, camera, spark, thumbs_up, warning). */
  iconName?: string;
  text?: string;
  label?: string;
  /** Controls whether optional element labels are rendered visually on draw_canvas elements (default false). */
  showLabel?: boolean;
  /** Floating glass badge/scoreboard value & subtitle (e.g. score "0" -> "1"). */
  badgeValue?: string;
  badgeSubtitle?: string;
  align?: 'left' | 'center' | 'right';
  color?: string;
  background?: string;
  textColor?: string;
  strokeWidth?: number;
  fontSize?: number;
  fontFamily?: OverlayFontFamily | string;
  fontWeight?: OverlayFontWeight | number;
  maxWidth?: number;
  padding?: number;
  opacity?: number;
  /** True for ephemeral white-backed spoken/assistant replies that auto-erase. */
  isSpeech?: boolean;
  createdAt: number;
  expiresAt?: number;
}

export interface ActionCursorState {
  visible: boolean;
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
  label?: string;
  clicking?: boolean;
  dragging?: boolean;
  dragFromX?: number;
  dragFromY?: number;
  glideMs?: number;
  pointerMode?: PointerMode;
  simulated?: boolean;
  mode: SessionMode;
}

export interface ComputerAction {
  type:
    | 'click'
    | 'double_click'
    | 'right_click'
    | 'middle_click'
    | 'move_mouse'
    | 'drag'
    | 'drag_path'
    | 'scroll'
    | 'type_text'
    | 'press_key'
    | 'key_burst'
    | 'hotkey'
    | 'wait';
  /** Normalized 0..1 coordinates when targeting a point. */
  x?: number;
  y?: number;
  endX?: number;
  endY?: number;
  /** Multi-point continuous stroke coordinates (normalized 0..1) for drag_path in paint apps. */
  points?: Array<{ x: number; y: number }>;
  dx?: number;
  dy?: number;
  text?: string;
  key?: string;
  keys?: string[];
  intervalMs?: number;
  durationMs?: number;
  label?: string;
}

export interface PendingConfirmation {
  id: string;
  actionName: string;
  summary: string;
  risk: RiskAssessment;
  toolCall: ToolCall;
  /** Normalized 0..1 target coordinates so the review pill anchors directly beside the button on screen (e.g. Gmail Send). */
  x?: number;
  y?: number;
  createdAt: number;
  expiresAt?: number;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  name: string;
  ok: boolean;
  output: string;
  imageBase64?: string;
  imageMime?: string;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'action' | 'system';
  text: string;
  timestamp: number;
  source?: 'voice' | 'text' | 'tool';
  status?: 'ok' | 'blocked' | 'paused' | 'error';
}

export interface SessionSnapshot {
  sessionId: string;
  state: SessionState;
  mode: SessionMode;
  inputMode: 'voice' | 'text';
  replyMode: ReplyMode;
  muted: boolean;
  speaking: boolean;
  activeProviderName: string;
  /** Display label of the provider that actually answered the latest turn (shows failover cleanly). */
  activeProviderAnswered?: string;
  activeModel: string;
  isRealtime: boolean;
  actionSpeed: ActionSpeed;
  modelSpeed: ModelSpeed;
  stepCount: number;
  taskStepCount?: number;
  taskStepLimit?: number;
  taskCapReached?: boolean;
  /** Active step number (1-indexed) and start timestamp for live elapsed timer. */
  activeStepNumber?: number;
  stepStartedAt?: number;
  /** Live partial text streamed from the model before the full turn completes. */
  streamingText?: string;
  /** Notice displayed when SpaceDive recovered from an unclean previous exit or process crash. */
  crashRecoveryNotice?: string;
  canResume?: boolean;
  queuedPrompt?: string;
  elapsedSec: number;
  lastLatencyMs?: number;
  lastTimings?: {
    captureMs: number;
    modelMs: number;
    actionMs: number;
    totalMs: number;
  };
  estimatedCostUsd?: number;
  costKnown?: boolean;
  costIsFree?: boolean;
  visionEnabled?: boolean;
  dryRun?: boolean;
  canRetry?: boolean;
  voiceError?: boolean;
  skippedFrames?: number;
  overlayStyle: OverlayStyle;
  cursorStyle?: CursorStyle;
  lastError?: string;
  failedHotkeys?: string[];
  pendingConfirmation?: PendingConfirmation;
  statusLine: string;
  budgetWarning?: string;
  cursor: ActionCursorState;
  annotations: OverlayAnnotation[];
  transcript: TranscriptEntry[];
  timeline?: StepEvent[];
  memory: MemoryItem[];
}

export interface PersistedSession {
  sessionId: string;
  sessionStartedAt: number;
  stepCount: number;
  estimatedCostUsd: number;
  costKnown: boolean;
  costIsFree: boolean;
  lastLatencyMs?: number;
  transcript: TranscriptEntry[];
  timeline: StepEvent[];
}

export interface DisplayInfo {
  id: string;
  label: string;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  /** Exact physical pixel bounds (used by DPI-aware native input drivers on Windows). */
  physicalBounds?: { x: number; y: number; width: number; height: number };
}

export interface PermissionStatus {
  platform: Platform;
  displayServer: 'x11' | 'wayland' | 'aqua' | 'windows' | 'unknown';
  screenRecording: 'granted' | 'denied' | 'not-determined' | 'unknown';
  accessibility: 'granted' | 'denied' | 'unknown';
  microphone: 'granted' | 'denied' | 'not-determined' | 'unknown';
  inputBackend: string;
  notes: string[];
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  detectedModels?: string[];
  modelFound?: boolean;
}

export interface CaptureFrame {
  base64: string;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  displayId: string;
  capturedAt: number;
  activeWindowTitle?: string;
  /** Optional pixel-level delta vs previous frame computed BEFORE drawing any click crosshair. */
  delta?: {
    changed: boolean;
    diffRatio: number;
    changedBox?: { x1: number; y1: number; x2: number; y2: number };
    caretOnly?: boolean;
  };
}

export type ConfirmDecision = 'approve' | 'approve_session' | 'deny';

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  assetName?: string;
  assetSize?: number;
  downloadUrl?: string;
  publishedAt?: string;
  error?: string;
}

export interface UpdateProgress {
  phase: 'idle' | 'checking' | 'downloading' | 'verifying' | 'installing' | 'done' | 'error';
  percent: number;
  message: string;
  downloadedBytes?: number;
  totalBytes?: number;
}

export interface DiagnosticsInfo {
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  activeProviderName: string;
  activeProviderId: string;
  activeModel: string;
  configuredFallbackCount: number;
  inputBackend: string;
  inputWorkerStatus: 'ready' | 'warming' | 'idle' | 'error' | 'n/a';
  inputWorkerDetail?: string;
  crashLogPath: string;
  crashLogTail: string;
  lastCrashNotice?: string;
  collectedAt: string;
}

export interface SpaceDiveAPI {
  // State & settings
  getSnapshot(): Promise<SessionSnapshot>;
  getSettings(): Promise<SpaceDiveSettings>;
  updateSettings(patch: Partial<SpaceDiveSettings>): Promise<SpaceDiveSettings>;
  testProvider(profile: ProviderProfile): Promise<ConnectionTestResult>;
  listDisplays(): Promise<DisplayInfo[]>;
  getPermissions(): Promise<PermissionStatus>;
  openPermissionSettings(target: 'screen' | 'accessibility' | 'mic'): Promise<void>;
  openExternal(url: string): Promise<void>;

  // Diagnostics & crash logs
  getDiagnostics?(): Promise<DiagnosticsInfo>;
  clearCrashLog?(): Promise<void>;
  testInputWorker?(): Promise<{ ok: boolean; status: string; latencyMs: number; message: string }>;

  // App updates
  checkForUpdates(): Promise<UpdateCheckResult>;
  installUpdate(): Promise<{ ok: boolean; message: string }>;
  getAppVersion(): Promise<string>;

  // Session & steering
  startSession(): Promise<void>;
  newSession(): Promise<void>;
  retryLastTurn(): Promise<void>;
  resumeSession(): Promise<void>;
  extendTaskSteps(extra?: number): Promise<void>;
  stopSession(reason?: string): Promise<void>;
  sendUserText(text: string, source?: 'text' | 'voice'): Promise<void>;
  interrupt(reason?: string): Promise<void>;
  setMode(mode: SessionMode): Promise<void>;
  setInputMode(mode: 'voice' | 'text'): Promise<void>;
  setReplyMode(mode: ReplyMode): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  setSpeeds(patch: { actionSpeed?: ActionSpeed; modelSpeed?: ModelSpeed }): Promise<void>;
  resolveConfirmation(id: string, decision: ConfirmDecision): Promise<void>;

  // Overlay controls
  dismissAnnotation(id: string): Promise<void>;
  clearAnnotations(): Promise<void>;
  setOverlayInteractive(interactive: boolean): Promise<void>;

  // Audio bridge (Realtime/Live WS + universal STT fallback for REST providers)
  sendAudioChunk(pcm16Base64: string, sampleRate?: number): Promise<void>;
  commitAudio(): Promise<void>;
  transcribeUtterance(
    pcm16Base64: string,
    sampleRate: number,
  ): Promise<{ ok: boolean; text?: string; error?: string; backend?: string }>;
  reportVoiceError(message: string): Promise<void>;

  // Offline TinyASR STT model pack manager
  tinyAsrGetStatus?(): Promise<import('./tinyasr').TinyAsrStatus>;
  tinyAsrDownloadPack?(packId: string, includePara?: boolean): Promise<import('./tinyasr').TinyAsrStatus>;
  tinyAsrCancelDownload?(packId?: string): Promise<boolean>;
  tinyAsrDeletePack?(packId: string): Promise<{ freedBytes: number; status: import('./tinyasr').TinyAsrStatus }>;
  tinyAsrLoadPack?(packId: string, includePara?: boolean): Promise<{ packId: string; model: Uint8Array; vad: Uint8Array; para?: Uint8Array }>;

  // Memory
  addMemory(text: string): Promise<MemoryItem[]>;
  deleteMemory(id: string): Promise<MemoryItem[]>;
  resetMemory(): Promise<MemoryItem[]>;

  // Window management
  openSettings(): Promise<void>;
  hideHud(): Promise<void>;
  setHudExpanded(expanded: boolean): Promise<void>;
  setHudHeight(heightPx: number): Promise<void>;
  setHudInteractive(interactive: boolean): Promise<void>;
  startHudDrag?(grabOffsetX?: number, grabOffsetY?: number): void;
  endHudDrag?(commit?: boolean): void;
  moveHudBy(dx: number, dy: number, commit?: boolean): Promise<void>;
  resetHudPosition(): Promise<void>;
  quitApp(): Promise<void>;
  reportRendererError?(source: string, message: string, stack?: string): void;

  // Event subscriptions
  onSnapshot(cb: (snapshot: SessionSnapshot) => void): () => void;
  onSettings(cb: (settings: SpaceDiveSettings) => void): () => void;
  onAudioOutput(cb: (pcm16Base64: string, sampleRate: number) => void): () => void;
  onSpeakText(cb: (text: string) => void): () => void;
  onStopAudio(cb: () => void): () => void;
  onTriggerEscape(cb: () => void): () => void;
  onUpdateAvailable(cb: (info: UpdateCheckResult) => void): () => void;
  onUpdateProgress(cb: (progress: UpdateProgress) => void): () => void;
  onTinyAsrProgress?(cb: (progress: import('./tinyasr').TinyAsrDownloadProgress) => void): () => void;
}
