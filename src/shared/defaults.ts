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
    description: 'Slow, easy-to-follow cursor glide and typing pauses.',
    cursorGlideMs: 360,
    preClickPauseMs: 220,
    postActionDelayMs: 420,
    typeCharDelayMs: 28,
    dragDurationMs: 520,
  },
  balanced: {
    label: 'Balanced',
    description: 'Smooth real-time pace for everyday desktop workflows.',
    cursorGlideMs: 140,
    preClickPauseMs: 65,
    postActionDelayMs: 140,
    typeCharDelayMs: 8,
    dragDurationMs: 260,
  },
  fast: {
    label: 'Fast',
    description: 'Minimal pacing for maximum throughput.',
    cursorGlideMs: 25,
    preClickPauseMs: 10,
    postActionDelayMs: 35,
    typeCharDelayMs: 0,
    dragDurationMs: 110,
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
    description: 'Higher visual clarity with balanced latency and token cost.',
    maxCaptureWidth: 1280,
    jpegQuality: 78,
    frameIntervalMs: 750,
    maxTokens: 1024,
    reasoningEffort: 'medium',
  },
  fastest: {
    label: 'Fastest',
    description: 'Lower-latency frames and compact reasoning for rapid iteration.',
    maxCaptureWidth: 960,
    jpegQuality: 60,
    frameIntervalMs: 320,
    maxTokens: 512,
    reasoningEffort: 'low',
  },
};

export const DEFAULT_PROVIDERS: ProviderProfile[] = [
  {
    id: 'openai-compat-default',
    name: 'OpenAI (GPT-5.4 / Vision)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4.1-mini',
    fastestModel: 'gpt-4.1-nano',
    supportsVision: true,
    supportsRealtimeVoice: false,
    sttBaseUrl: 'https://api.openai.com/v1',
    sttModel: 'whisper-1',
    ttsBaseUrl: 'https://api.openai.com/v1',
    ttsModel: 'gpt-4o-mini-tts',
    ttsVoice: 'alloy',
  },
  {
    id: 'openai-realtime',
    name: 'OpenAI Realtime (Live Voice)',
    kind: 'openai-realtime',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-realtime',
    fastestModel: 'gpt-realtime-mini',
    voice: 'marin',
    supportsVision: true,
    supportsRealtimeVoice: true,
  },
  {
    id: 'gemini-live',
    name: 'Google Gemini Live (Voice + Video)',
    kind: 'gemini-live',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: '',
    model: 'gemini-2.5-flash-native-audio-preview-09-2025',
    voice: 'Aoede',
    supportsVision: true,
    supportsRealtimeVoice: true,
  },
  {
    id: 'gemini-rest',
    name: 'Google Gemini (API)',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-2.5-flash',
    fastestModel: 'gemini-2.5-flash-lite',
    supportsVision: true,
    supportsRealtimeVoice: false,
  },
  {
    id: 'anthropic-default',
    name: 'Anthropic Claude (Computer Use)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: '',
    model: 'claude-sonnet-4-5',
    fastestModel: 'claude-haiku-4-5',
    supportsVision: true,
    supportsRealtimeVoice: false,
  },
  {
    id: 'openrouter-default',
    name: 'OpenRouter (Any Model)',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    model: 'google/gemini-2.5-flash',
    fastestModel: 'openai/gpt-4.1-nano',
    supportsVision: true,
    supportsRealtimeVoice: false,
    headers: {
      'HTTP-Referer': 'https://github.com/spacedive-oss/spacedive',
      'X-Title': 'SpaceDive',
    },
  },
  {
    id: 'ollama-local',
    name: 'Ollama (Local / Offline)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: 'ollama',
    model: 'qwen2.5vl:7b',
    fastestModel: 'qwen2.5vl:3b',
    supportsVision: true,
    supportsRealtimeVoice: false,
  },
  {
    id: 'custom-endpoint',
    name: 'Custom OpenAI-Compatible API',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    apiKey: '',
    model: 'local-model',
    supportsVision: true,
    supportsRealtimeVoice: false,
  },
];

export const DEFAULT_SETTINGS: SpaceDiveSettings = {
  activeProviderId: 'openai-compat-default',
  providers: DEFAULT_PROVIDERS,
  mode: 'act',
  actionSpeed: 'balanced',
  modelSpeed: 'default',
  theme: 'dark',
  customInstructions:
    'Be concise, fast, and helpful. When asked to teach or explain, switch to annotations and circle exact UI controls before acting. Ask before deleting files, sending messages, or exporting.',
  voiceEnabled: true,
  autoSpeakReplies: true,
  vadThreshold: 0.025,
  overlayStyle: {
    noteBackground: '#131820',
    noteTextColor: '#f3f6fb',
    accentColor: '#38bdf8',
    strokeWidth: 3,
    fontSize: 14,
  },
  hotkeys: {
    toggleSession: 'CommandOrControl+Shift+Space',
    switchInputMode: 'CommandOrControl+D',
    toggleMute: 'CommandOrControl+Shift+M',
    clearOverlay: 'CommandOrControl+Shift+C',
  },
  safety: {
    confirmHighRisk: true,
    confirmTimeoutSec: 30,
    humanInputPriority: true,
    customConfirmKeywords: [],
    sessionAllowedCategories: [],
  },
  usage: {
    maxSessionMinutes: 60,
    maxStepsPerTask: 40,
    warnThreshold: 0.8,
  },
  privacy: {
    ephemeralMediaOnly: true,
    saveTranscriptHistory: false,
    excludeOverlayFromCapture: true,
    blockedWindowPatterns: ['1Password', 'Bitwarden', 'KeePass', 'Keychain Access'],
  },
  inputDriver: 'auto',
  dryRun: false,
  frameDiffEnabled: true,
};

export const NOTE_COLOR_PRESETS = [
  { name: 'Slate', background: '#131820', textColor: '#f3f6fb', accentColor: '#38bdf8' },
  { name: 'Amber', background: '#fef3c7', textColor: '#1f2937', accentColor: '#d97706' },
  { name: 'Mint', background: '#dcfce7', textColor: '#0f291e', accentColor: '#16a34a' },
  { name: 'Sky', background: '#e0f2fe', textColor: '#0c2338', accentColor: '#0284c7' },
  { name: 'Coral', background: '#ffe4e6', textColor: '#3b0a15', accentColor: '#e11d48' },
  { name: 'Paper', background: '#ffffff', textColor: '#111827', accentColor: '#0f172a' },
];
