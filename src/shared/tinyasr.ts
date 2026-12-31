export type SpeechEngine = 'tinyasr' | 'realtime' | 'cloud-stt';

export interface TinyAsrPackDef {
  id: string;
  filename: string;
  label: string;
  languages: string[];
  primaryLanguage: string;
  sizeBytes: number;
  sha256: string;
  recommended?: boolean;
}

export interface TinyAsrAuxFileDef {
  id: 'vad' | 'para';
  filename: string;
  label: string;
  sizeBytes: number;
  sha256: string;
  required: boolean;
}

export const TINYASR_REPO_COMMIT = 'c2e03f26';
export const TINYASR_HF_BASE_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models';
export const TINYASR_SAMPLE_RATE = 16000;
export const TINYASR_PRE_ROLL_MS = 300;

export const TINYASR_AUX_FILES: Record<'vad' | 'para', TinyAsrAuxFileDef> = {
  vad: {
    id: 'vad',
    filename: 'silero_vad.onnx.gz',
    label: 'Silero VAD (required)',
    sizeBytes: 1_936_861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    required: true,
  },
  para: {
    id: 'para',
    filename: 'tinypar.tpar.gz',
    label: 'Paragraph formatter (optional)',
    sizeBytes: 714_826,
    sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50',
    required: false,
  },
};

/**
 * Extensible catalog of Telegram TinyASR INT4 Zipformer packs (Apache-2.0).
 * SHA-256 digests and sizes verified directly from TelegramMessenger/TinyASR (2026-12-30).
 */
export const TINYASR_PACKS: TinyAsrPackDef[] = [
  {
    id: 'en-ru-uk',
    filename: 'en-ru-uk.tzf.gz',
    label: 'English / Russian / Ukrainian',
    languages: ['en', 'ru', 'uk'],
    primaryLanguage: 'en',
    sizeBytes: 33_400_935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    recommended: true,
  },
  {
    id: 'hi-mr-ur',
    filename: 'hi-mr-ur.tzf.gz',
    label: 'Hindi / Marathi / Urdu',
    languages: ['hi', 'mr', 'ur'],
    primaryLanguage: 'hi',
    sizeBytes: 31_845_582,
    sha256: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed',
  },
  {
    id: 'en-es-it-pt',
    filename: 'en-es-it-pt.tzf.gz',
    label: 'English / Spanish / Italian / Portuguese',
    languages: ['en', 'es', 'it', 'pt'],
    primaryLanguage: 'es',
    sizeBytes: 32_201_841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
  },
  {
    id: 'fr-de',
    filename: 'fr-de.tzf.gz',
    label: 'French / German',
    languages: ['fr', 'de'],
    primaryLanguage: 'fr',
    sizeBytes: 32_274_593,
    sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
  },
];

export const TINYASR_LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  ru: 'Russian',
  uk: 'Ukrainian',
  hi: 'Hindi',
  mr: 'Marathi',
  ur: 'Urdu',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  fr: 'French',
  de: 'German',
};

export interface TinyAsrInstalledPack {
  id: string;
  sizeBytes: number;
  verified: boolean;
}

export interface TinyAsrStatus {
  modelsDir: string;
  vadDownloaded: boolean;
  vadSizeBytes: number;
  paraDownloaded: boolean;
  paraSizeBytes: number;
  installedPacks: TinyAsrInstalledPack[];
  totalSizeBytes: number;
  activeDownloadPackId: string | null;
}

export interface TinyAsrDownloadProgress {
  packId: string;
  phase: 'downloading' | 'verifying' | 'ready' | 'cancelled' | 'error';
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message?: string;
}

export function findPackForLanguage(
  language: string,
  installedPackIds: string[],
): TinyAsrPackDef | null {
  const lang = language.toLowerCase();
  const installed = new Set(installedPackIds);
  for (const pack of TINYASR_PACKS) {
    if (installed.has(pack.id) && pack.languages.includes(lang)) {
      return pack;
    }
  }
  return null;
}

export function getDefaultPackForLanguage(language: string): TinyAsrPackDef {
  const lang = language.toLowerCase();
  return (
    TINYASR_PACKS.find((p) => p.languages.includes(lang)) ??
    TINYASR_PACKS[0]
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type ResolvedSpeechRoute =
  | { engine: 'tinyasr'; packId: string; language: string }
  | { engine: 'tinyasr-needs-download'; pack: TinyAsrPackDef; language: string }
  | { engine: 'realtime' }
  | { engine: 'cloud-stt' }
  | { engine: 'none'; reason: string };

/**
 * Resolves the active speech input engine honoring the spec's strict fallback order
 * and zero silent cloud upload policy:
 * 1. TinyASR (offline) — default when pack downloaded (or explicit prompt when selected without pack).
 * 2. Provider realtime — unchanged for OpenAI Realtime / Gemini Live profiles.
 * 3. Cloud STT endpoint — only if user explicitly configured sttBaseUrl.
 */
export function resolveSpeechRoute(opts: {
  configuredEngine?: SpeechEngine;
  language?: string;
  installedPackIds: string[];
  vadDownloaded: boolean;
  isRealtimeProvider: boolean;
  hasCloudSttConfig: boolean;
}): ResolvedSpeechRoute {
  const lang = (opts.language || 'en').toLowerCase();
  const readyPack = opts.vadDownloaded ? findPackForLanguage(lang, opts.installedPackIds) : null;

  if (opts.configuredEngine === 'tinyasr') {
    if (readyPack) return { engine: 'tinyasr', packId: readyPack.id, language: lang };
    return {
      engine: 'tinyasr-needs-download',
      pack: getDefaultPackForLanguage(lang),
      language: lang,
    };
  }
  if (opts.configuredEngine === 'realtime') {
    if (opts.isRealtimeProvider) return { engine: 'realtime' };
    return {
      engine: 'none',
      reason: 'Selected provider does not support Realtime voice. Switch engine to TinyASR (offline) or configure a Cloud STT endpoint.',
    };
  }
  if (opts.configuredEngine === 'cloud-stt') {
    if (opts.hasCloudSttConfig) return { engine: 'cloud-stt' };
    return {
      engine: 'none',
      reason: 'Cloud STT endpoint is not configured for this provider. Add STT Base URL in Settings → Models or switch to TinyASR (offline).',
    };
  }

  // Default automatic order when unset:
  if (readyPack) return { engine: 'tinyasr', packId: readyPack.id, language: lang };
  if (opts.isRealtimeProvider) return { engine: 'realtime' };
  if (opts.hasCloudSttConfig) return { engine: 'cloud-stt' };
  return {
    engine: 'tinyasr-needs-download',
    pack: getDefaultPackForLanguage(lang),
    language: lang,
  };
}
