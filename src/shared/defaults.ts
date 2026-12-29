import type {
  ActionSpeed,
  ModelSpeed,
  ProviderProfile,
  SpaceDiveSettings,
} from './types';

export interface ActionSpeedProfile {
  label: string;
  description: string;
  cursorGlideMs: number;
  preClickPauseMs: number;
  postActionDelayMs: number;
  typeCharDelayMs: number;
  dragDurationMs: number;
}

export const ACTION_SPEED_PROFILES: Record<ActionSpeed, ActionSpeedProfile> = {
  deliberate: {
    label: 'Deliberate',
    description: 'Smooth, easy-to-follow cursor glide and gentle typing cadence.',
    cursorGlideMs: 260,
    preClickPauseMs: 90,
    postActionDelayMs: 180,
    typeCharDelayMs: 18,
    dragDurationMs: 380,
  },
  balanced: {
    label: 'Balanced',
    description: 'Snappy real-time Skydive pace with GPU cursor glide.',
    cursorGlideMs: 75,
    preClickPauseMs: 0,
    postActionDelayMs: 8,
    typeCharDelayMs: 1,
    dragDurationMs: 100,
  },
  fast: {
    label: 'Fast',
    description: 'Zero artificial pacing — maximum throughput (300+ actions/min).',
    cursorGlideMs: 0,
    preClickPauseMs: 0,
    postActionDelayMs: 4,
    typeCharDelayMs: 0,
    dragDurationMs: 55,
  },
};

export interface ModelSpeedProfile {
  label: string;
  description: string;
  maxCaptureWidth: number;
  jpegQuality: number;
  frameIntervalMs: number;
  maxTokens: number;
  reasoningEffort: 'low' | 'medium';
}

export const MODEL_SPEED_PROFILES: Record<ModelSpeed, ModelSpeedProfile> = {
  default: {
    label: 'Default',
    description: 'Balanced sharp screenshots (1440px, Q84) with high grounding accuracy.',
    maxCaptureWidth: 1440,
    jpegQuality: 84,
    frameIntervalMs: 480,
    maxTokens: 4096,
    reasoningEffort: 'low',
  },
  fastest: {
    label: 'Fastest',
    description: 'Compact fast frames (1152px, Q70), 1-frame history, and minimal reasoning.',
    maxCaptureWidth: 1152,
    jpegQuality: 70,
    frameIntervalMs: 240,
    maxTokens: 2048,
    reasoningEffort: 'low',
  },
};

/**
 * Verified December 2026 provider presets & API model IDs.
 * Users can also click "Test" in Settings to dynamically fetch every model available to their key.
 */
export const DEFAULT_PROVIDERS: ProviderProfile[] = [
  {
    id: 'openai-compat-default',
    name: 'OpenAI (GPT-6.2 Sol / 6.3 Astra)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-6.2-sol',
    fastestModel: 'gpt-6-luna',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://platform.openai.com/api-keys',
    setupHint: 'Recommended: gpt-6.2-sol (balanced), gpt-6.3-astra (hardest tasks), or gpt-6-luna (fastest). Uses max_completion_tokens automatically.',
    sttBaseUrl: 'https://api.openai.com/v1',
    sttModel: 'gpt-4o-mini-transcribe',
    ttsBaseUrl: 'https://api.openai.com/v1',
    ttsModel: 'gpt-4o-mini-tts',
    ttsVoice: 'marin',
  },
  {
    id: 'openai-realtime',
    name: 'OpenAI Realtime (2.1 Live Voice)',
    kind: 'openai-realtime',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-realtime-2.1',
    fastestModel: 'gpt-realtime-2.1-mini',
    companionModel: 'gpt-6.2-sol',
    voice: 'marin',
    supportsVision: true,
    supportsRealtimeVoice: true,
    docsUrl: 'https://developers.openai.com/api/docs/guides/realtime-conversations',
    setupHint: 'Low-latency speech-to-speech over WebSocket (24 kHz PCM). Automatically uses gpt-6.2-sol when switched to text-only REST turns.',
  },
  {
    id: 'anthropic-default',
    name: 'Anthropic Claude (Sonnet 5.6)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: '',
    model: 'claude-sonnet-5-6',
    fastestModel: 'claude-haiku-5-5',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://console.anthropic.com/settings/keys',
    setupHint: 'Latest Dec 2026 models: claude-sonnet-5-6 (default), claude-opus-5-6 (flagship), claude-haiku-5-5 (fastest).',
  },
  {
    id: 'gemini-rest',
    name: 'Google Gemini (4 Hydrogen / Neon)',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-4-hydrogen',
    fastestModel: 'gemini-4-neon',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://aistudio.google.com/apikey',
    setupHint: 'gemini-2.5-flash/pro were deprecated Dec 2026. Use gemini-4-hydrogen (default), gemini-4-neon (fast), or gemini-3.8-flash.',
  },
  {
    id: 'gemini-live',
    name: 'Google Gemini Live (Live 1 / 4 Live)',
    kind: 'gemini-live',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-live-1',
    fastestModel: 'gemini-4-live',
    companionModel: 'gemini-4-hydrogen',
    voice: 'Aoede',
    supportsVision: true,
    supportsRealtimeVoice: true,
    docsUrl: 'https://aistudio.google.com/docs/live-api',
    setupHint: 'Bidirectional voice + screen WebSocket (16 kHz PCM in). Automatically uses gemini-4-hydrogen for REST text turns.',
  },
  {
    id: 'openrouter-default',
    name: 'OpenRouter (Any Cloud Model)',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    model: 'deepseek/deepseek-v4.1-flash-1214',
    fastestModel: 'google/gemini-3.8-flash',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://openrouter.ai/keys',
    setupHint: 'One key for 800+ models. Top Dec 2026 computer-use picks: deepseek/deepseek-v4.1-flash-1214, openai/gpt-6.2-sol, anthropic/claude-sonnet-5-6.',
    headers: {
      'HTTP-Referer': 'https://github.com/phon-t/spacedive',
      'X-Title': 'SpaceDive',
    },
  },
  {
    id: 'xai-grok',
    name: 'xAI / SpaceXSI Grok (4.7)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    apiKey: '',
    model: 'grok-4.7',
    fastestModel: 'grok-4.3',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://docs.grok.com/developers/quickstart',
    setupHint: 'Supports text + image input (500k context). Use grok-4.7 (default) or grok-4.3 (lower cost).',
  },
  {
    id: 'deepseek-direct',
    name: 'DeepSeek (V4.1 Flash)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-v4.1-flash',
    fastestModel: 'deepseek-v4.1-flash',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://platform.deepseek.com/api_keys',
    setupHint: 'Ultra-low-cost computer-use & parallel tool-calling model.',
  },
  {
    id: 'groq-fast',
    name: 'Groq (Ultra-Low Latency)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: '',
    model: 'meta-llama/llama-4-scout-17b-16e-instruct',
    fastestModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://console.groq.com/keys',
    setupHint: 'Click Test to auto-fetch all currently enabled vision/tool models on your Groq account.',
  },
  {
    id: 'mistral-api',
    name: 'Mistral AI',
    kind: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    apiKey: '',
    model: 'mistral-medium-latest',
    fastestModel: 'mistral-small-latest',
    supportsVision: true,
    supportsRealtimeVoice: false,
    docsUrl: 'https://console.mistral.ai/api-keys',
    setupHint: 'Uses OpenAI-compatible protocol with strict 9-char tool IDs (normalized automatically).',
  },
  {
    id: 'ollama-local',
    name: 'Ollama (Local / Offline)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'qwen3.8:27b',
    fastestModel: 'qwen3.5:9b',
    supportsVision: true,
    supportsRealtimeVoice: false,
    inputPricePer1M: 0,
    outputPricePer1M: 0,
    docsUrl: 'https://ollama.com/library/qwen3.8',
    setupHint: 'No API key required. Dec 2026 picks: qwen3.8:27b (32GB RAM), qwen4:35b-a3b (24GB VRAM), or qwen3.5:9b (16GB RAM).',
  },
  {
    id: 'lmstudio-local',
    name: 'LM Studio (Local Server)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    apiKey: '',
    model: '',
    supportsVision: true,
    supportsRealtimeVoice: false,
    inputPricePer1M: 0,
    outputPricePer1M: 0,
    docsUrl: 'https://lmstudio.ai/docs/app/api',
    setupHint: 'Start the Local Server in LM Studio, then click Test to auto-populate the loaded model ID.',
  },
];

export const DEFAULT_SETTINGS: SpaceDiveSettings = {
  activeProviderId: 'openai-compat-default',
  providers: DEFAULT_PROVIDERS,
  mode: 'act',
  replyMode: 'text',
  actionSpeed: 'balanced',
  modelSpeed: 'default',
  theme: 'system',
  customInstructions:
    'Be concise, fast, and accurate. Double-check the target UI element label before clicking. When asked to teach or explain, use spotlight/circles/notes instead of acting. Ask before deleting files, sending messages, or exporting.',
  voiceEnabled: true,
  autoSpeakReplies: false,
  vadThreshold: 0.025,
  overlayStyle: {
    noteBackground: '#fcfcfb',
    noteTextColor: '#18181b',
    accentColor: '#f4f4f5',
    strokeWidth: 2.5,
    fontSize: 13.5,
    fontFamily: 'sans',
    fontWeight: 'medium',
  },
  hotkeys: {
    toggleSession: 'CommandOrControl+Shift+Space',
    toggleHud: 'CommandOrControl+Shift+H',
    switchInputMode: 'CommandOrControl+Shift+D',
    toggleMute: 'CommandOrControl+Shift+M',
    clearOverlay: 'CommandOrControl+Shift+C',
  },
  safety: {
    confirmHighRisk: true,
    // 0 = wait cleanly for human approval instead of silently auto-denying after 30s.
    confirmTimeoutSec: 0,
    // Off by default so mouse movement/jitter never interrupts runs.
    humanInputPriority: false,
    mouseTakeoverThresholdPx: 72,
    customConfirmKeywords: [],
    sessionAllowedCategories: [],
  },
  usage: {
    // 0 = unlimited session duration (no irritating 60m interruption; still configurable in Settings).
    maxSessionMinutes: 0,
    // 0 = unlimited steps per task (users can still set a custom cap in Settings).
    maxStepsPerTask: 0,
    warnThreshold: 0.8,
  },
  privacy: {
    ephemeralMediaOnly: true,
    saveTranscriptHistory: false,
    clearSessionOnLaunch: true,
    // Visible in screen shares (Discord/Zoom/Meet) by default; SpaceDive uses non-blinking
    // static compositor exclusion when enabled instead of strobing opacity/DWM per frame.
    excludeOverlayFromCapture: false,
    blockedWindowPatterns: ['1Password', 'Bitwarden', 'KeePass', 'Keychain Access'],
  },
  inputDriver: 'auto',
  dryRun: false,
  frameDiffEnabled: true,
  hudExpanded: false,
  onboardingComplete: false,
  accentPreset: 'monochrome',
  cursorStyle: {
    shape: 'skydive',
    size: 'md',
    look: 'obsidian',
    customColor: '#18181b',
    showLabel: true,
    showRipple: true,
    showTrail: true,
  },
  hudAppearance: {
    width: 'slim',
    opacity: 0.88,
    corner: 'pill',
    autoCollapse: true,
  },
  mascot: {
    palette: 'crimson',
    hue: 352,
    intensity: 1.0,
    eyeStyle: 'oval',
    flameOff: false,
    paused: false,
  },
};

export const CURSOR_SIZE_PX = {
  sm: 18,
  md: 24,
  lg: 32,
  xl: 40,
} as const;

export const HUD_WIDTH_PX = {
  slim: 368,
  standard: 408,
  wide: 456,
} as const;

export const CURSOR_LOOK_PRESETS = [
  { id: 'obsidian', name: 'Obsidian', fill: '#18181b', stroke: '#f4f4f5', halo: 'rgba(24,24,27,0.22)' },
  { id: 'paper', name: 'Paper', fill: '#fcfcfb', stroke: '#18181b', halo: 'rgba(255,255,255,0.28)' },
  { id: 'amber', name: 'Amber', fill: '#d97706', stroke: '#1c1917', halo: 'rgba(217,119,6,0.26)' },
  { id: 'emerald', name: 'Emerald', fill: '#059669', stroke: '#022c22', halo: 'rgba(5,150,105,0.26)' },
  { id: 'cobalt', name: 'Cobalt', fill: '#2563eb', stroke: '#f8fafc', halo: 'rgba(37,99,235,0.25)' },
  { id: 'rose', name: 'Rose', fill: '#e11d48', stroke: '#fff1f2', halo: 'rgba(225,29,72,0.25)' },
] as const;

export const ACCENT_PRESETS = [
  { id: 'monochrome', name: 'Monochrome', dark: '#f4f4f5', light: '#18181b' },
  { id: 'amber', name: 'Amber', dark: '#f59e0b', light: '#b45309' },
  { id: 'emerald', name: 'Emerald', dark: '#10b981', light: '#047857' },
  { id: 'cobalt', name: 'Cobalt', dark: '#60a5fa', light: '#1d4ed8' },
  { id: 'rose', name: 'Rose', dark: '#fb7185', light: '#be123c' },
] as const;

export const NOTE_COLOR_PRESETS = [
  { name: 'Paper', background: '#fcfcfb', textColor: '#18181b', accentColor: '#f4f4f5' },
  { name: 'Graphite', background: '#161617', textColor: '#f4f4f5', accentColor: '#e4e4e7' },
  { name: 'Amber', background: '#fef3c7', textColor: '#1c1917', accentColor: '#d97706' },
  { name: 'Mint', background: '#ecfdf5', textColor: '#064e3b', accentColor: '#10b981' },
  { name: 'Slate', background: '#f1f5f9', textColor: '#0f172a', accentColor: '#475569' },
  { name: 'Coral', background: '#fff1f2', textColor: '#4c0519', accentColor: '#e11d48' },
];
