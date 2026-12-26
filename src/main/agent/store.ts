import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS } from '../../shared/defaults';
import type {
  MemoryItem,
  PersistedSession,
  ProviderProfile,
  SpaceDiveSettings,
} from '../../shared/types';

interface PersistedShape {
  settings: Partial<SpaceDiveSettings>;
  memory: MemoryItem[];
}

const ENV_KEY_MAP: Record<string, string> = {
  'openai-compat-default': 'OPENAI_API_KEY',
  'openai-realtime': 'OPENAI_API_KEY',
  'anthropic-default': 'ANTHROPIC_API_KEY',
  'gemini-rest': 'GEMINI_API_KEY',
  'gemini-live': 'GEMINI_API_KEY',
  'openrouter-default': 'OPENROUTER_API_KEY',
  'xai-grok': 'XAI_API_KEY',
  'deepseek-direct': 'DEEPSEEK_API_KEY',
  'groq-fast': 'GROQ_API_KEY',
  'mistral-api': 'MISTRAL_API_KEY',
};

/**
 * Privacy-first JSON store:
 * - Merges new default presets cleanly without wiping user keys
 * - Keeps environment-variable API keys EPHEMERAL (never written to disk!)
 * - Writes atomically with mode 0o600 permissions and backs up corrupt configs
 * - Screenshots, video frames, and microphone audio are NEVER persisted here.
 */
export class SpaceDiveStore {
  private readonly filePath: string;
  private readonly sessionFilePath: string;
  private settings: SpaceDiveSettings;
  private memory: MemoryItem[] = [];

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'spacedive-config.json');
    this.sessionFilePath = join(userDataDir, 'spacedive-session.json');
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.load();
  }

  private mergeProviders(saved?: ProviderProfile[]): ProviderProfile[] {
    if (!Array.isArray(saved) || saved.length === 0) {
      return structuredClone(DEFAULT_PROVIDERS);
    }

    const byId = new Map<string, ProviderProfile>();
    for (const def of DEFAULT_PROVIDERS) {
      byId.set(def.id, structuredClone(def));
    }

    const merged: ProviderProfile[] = [];
    for (const userP of saved) {
      if (!userP || typeof userP.id !== 'string') continue;
      const def = byId.get(userP.id);
      if (def) {
        merged.push({
          ...def,
          ...userP,
          apiKey: typeof userP.apiKey === 'string' ? userP.apiKey : '',
          apiKeyFromEnv: false,
          supportsVision: typeof userP.supportsVision === 'boolean' ? userP.supportsVision : def.supportsVision,
          // Always pick up docs/hints, companion models, and local $0 pricing if missing.
          docsUrl: userP.docsUrl || def.docsUrl,
          setupHint: def.setupHint,
          companionModel: userP.companionModel || def.companionModel,
          inputPricePer1M:
            typeof userP.inputPricePer1M === 'number' ? userP.inputPricePer1M : def.inputPricePer1M,
          outputPricePer1M:
            typeof userP.outputPricePer1M === 'number' ? userP.outputPricePer1M : def.outputPricePer1M,
        });
        byId.delete(userP.id);
      } else {
        merged.push({
          ...userP,
          apiKey: typeof userP.apiKey === 'string' ? userP.apiKey : '',
          apiKeyFromEnv: false,
          supportsVision: typeof userP.supportsVision === 'boolean' ? userP.supportsVision : true,
        });
      }
    }

    // Append any newly added default presets that weren't present in older configs.
    for (const remainingDef of byId.values()) {
      merged.push(remainingDef);
    }
    return merged;
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedShape>;
      if (raw.settings) {
        const providers = this.mergeProviders(raw.settings.providers);
        const activeProviderId =
          providers.some((p) => p.id === raw.settings?.activeProviderId)
            ? raw.settings!.activeProviderId!
            : providers[0].id;
        const fallbackProviderId =
          raw.settings.fallbackProviderId &&
          raw.settings.fallbackProviderId !== activeProviderId &&
          providers.some((p) => p.id === raw.settings?.fallbackProviderId)
            ? raw.settings.fallbackProviderId
            : undefined;

        this.settings = {
          ...structuredClone(DEFAULT_SETTINGS),
          ...raw.settings,
          providers,
          activeProviderId,
          fallbackProviderId,
          overlayStyle: { ...DEFAULT_SETTINGS.overlayStyle, ...(raw.settings.overlayStyle ?? {}) },
          hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(raw.settings.hotkeys ?? {}) },
          safety: {
            ...DEFAULT_SETTINGS.safety,
            ...(raw.settings.safety ?? {}),
            sessionAllowedCategories: [],
          },
          usage: { ...DEFAULT_SETTINGS.usage, ...(raw.settings.usage ?? {}) },
          privacy: { ...DEFAULT_SETTINGS.privacy, ...(raw.settings.privacy ?? {}) },
          cursorStyle: { ...DEFAULT_SETTINGS.cursorStyle!, ...(raw.settings.cursorStyle ?? {}) },
          hudAppearance: { ...DEFAULT_SETTINGS.hudAppearance!, ...(raw.settings.hudAppearance ?? {}) },
          mascot: { ...DEFAULT_SETTINGS.mascot!, ...(raw.settings.mascot ?? {}) },
          accentPreset: raw.settings.accentPreset ?? DEFAULT_SETTINGS.accentPreset,
          // Existing users upgrading from earlier versions skip the first-run wizard automatically.
          onboardingComplete: raw.settings.onboardingComplete ?? true,
        };
      }
      if (Array.isArray(raw.memory)) {
        this.memory = raw.memory.filter(
          (m) => typeof m?.id === 'string' && typeof m?.text === 'string',
        );
      }
    } catch {
      try {
        if (existsSync(this.filePath)) {
          copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
        }
      } catch {
        // Ignore backup errors
      }
      this.settings = structuredClone(DEFAULT_SETTINGS);
      this.memory = [];
    }
  }

  private applyEnvOverlay(s: SpaceDiveSettings): SpaceDiveSettings {
    const out = structuredClone(s);
    for (const p of out.providers) {
      if (p.apiKey.trim()) continue;
      let envVal = process.env[ENV_KEY_MAP[p.id] ?? ''];
      if (!envVal && (p.id === 'gemini-rest' || p.id === 'gemini-live')) {
        envVal = process.env.GOOGLE_API_KEY;
      }
      if (envVal?.trim()) {
        p.apiKey = envVal.trim();
        p.apiKeyFromEnv = true;
      }
    }
    if (process.env.OLLAMA_BASE_URL) {
      const ollama = out.providers.find((p) => p.id === 'ollama-local');
      if (ollama && !ollama.baseUrl.includes(process.env.OLLAMA_BASE_URL)) {
        const b = process.env.OLLAMA_BASE_URL.replace(/\/+$/, '');
        ollama.baseUrl = /\/v1$/i.test(b) ? b : `${b}/v1`;
      }
    }
    return out;
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const sanitizedProviders = this.settings.providers.map((p) => ({
        ...p,
        apiKey: p.apiKeyFromEnv ? '' : p.apiKey,
        apiKeyFromEnv: undefined,
      }));
      const data: PersistedShape = {
        settings: {
          ...this.settings,
          providers: sanitizedProviders,
          safety: { ...this.settings.safety, sessionAllowedCategories: [] },
        },
        memory: this.memory,
      };
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, this.filePath);
    } catch {
      // Ignore write errors in read-only environments
    }
  }

  getSettings(): SpaceDiveSettings {
    return this.applyEnvOverlay(this.settings);
  }

  updateSettings(patch: Partial<SpaceDiveSettings>): SpaceDiveSettings {
    // Only persist session-scoped flags in memory; strip env-injected keys before saving.
    const incomingProviders =
      Array.isArray(patch.providers) && patch.providers.length > 0
        ? patch.providers.map((p) => ({
            ...p,
            apiKey: p.apiKeyFromEnv ? '' : (p.apiKey ?? ''),
            apiKeyFromEnv: undefined,
          }))
        : this.settings.providers;

    const activeProviderId = incomingProviders.some(
      (p) => p.id === (patch.activeProviderId ?? this.settings.activeProviderId),
    )
      ? (patch.activeProviderId ?? this.settings.activeProviderId)
      : incomingProviders[0].id;

    const rawFallback =
      'fallbackProviderId' in patch ? patch.fallbackProviderId : this.settings.fallbackProviderId;
    const fallbackProviderId =
      rawFallback &&
      rawFallback !== activeProviderId &&
      incomingProviders.some((p) => p.id === rawFallback)
        ? rawFallback
        : undefined;

    this.settings = {
      ...this.settings,
      ...patch,
      providers: incomingProviders,
      activeProviderId,
      fallbackProviderId,
      overlayStyle: patch.overlayStyle
        ? { ...this.settings.overlayStyle, ...patch.overlayStyle }
        : this.settings.overlayStyle,
      hotkeys: patch.hotkeys ? { ...this.settings.hotkeys, ...patch.hotkeys } : this.settings.hotkeys,
      safety: patch.safety ? { ...this.settings.safety, ...patch.safety } : this.settings.safety,
      usage: patch.usage ? { ...this.settings.usage, ...patch.usage } : this.settings.usage,
      privacy: patch.privacy ? { ...this.settings.privacy, ...patch.privacy } : this.settings.privacy,
      cursorStyle: patch.cursorStyle
        ? { ...DEFAULT_SETTINGS.cursorStyle!, ...this.settings.cursorStyle, ...patch.cursorStyle }
        : this.settings.cursorStyle,
      hudAppearance: patch.hudAppearance
        ? { ...DEFAULT_SETTINGS.hudAppearance!, ...this.settings.hudAppearance, ...patch.hudAppearance }
        : this.settings.hudAppearance,
      mascot: patch.mascot
        ? { ...DEFAULT_SETTINGS.mascot!, ...this.settings.mascot, ...patch.mascot }
        : this.settings.mascot,
    };
    this.save();
    return this.getSettings();
  }

  getMemory(): MemoryItem[] {
    return structuredClone(this.memory);
  }

  addMemory(text: string): MemoryItem[] {
    const clean = text.trim();
    if (!clean) return this.getMemory();
    this.memory.push({
      id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      text: clean,
      createdAt: Date.now(),
    });
    this.save();
    return this.getMemory();
  }

  deleteMemory(id: string): MemoryItem[] {
    this.memory = this.memory.filter((m) => m.id !== id);
    this.save();
    return this.getMemory();
  }

  resetMemory(): MemoryItem[] {
    this.memory = [];
    this.save();
    return [];
  }

  /** Restores transcript, timeline, and step counters across restarts (never screenshots/audio). */
  loadSession(): PersistedSession | null {
    try {
      if (!existsSync(this.sessionFilePath)) return null;
      const parsed = JSON.parse(readFileSync(this.sessionFilePath, 'utf8')) as Partial<PersistedSession>;
      if (!parsed || typeof parsed.sessionId !== 'string') return null;
      return {
        sessionId: parsed.sessionId,
        sessionStartedAt: typeof parsed.sessionStartedAt === 'number' ? parsed.sessionStartedAt : 0,
        stepCount: typeof parsed.stepCount === 'number' ? parsed.stepCount : 0,
        estimatedCostUsd: typeof parsed.estimatedCostUsd === 'number' ? parsed.estimatedCostUsd : 0,
        costKnown: Boolean(parsed.costKnown),
        costIsFree: Boolean(parsed.costIsFree),
        lastLatencyMs: typeof parsed.lastLatencyMs === 'number' ? parsed.lastLatencyMs : undefined,
        transcript: Array.isArray(parsed.transcript) ? parsed.transcript.slice(-200) : [],
        timeline: Array.isArray(parsed.timeline) ? parsed.timeline.slice(-100) : [],
      };
    } catch {
      return null;
    }
  }

  saveSession(session: PersistedSession): void {
    try {
      mkdirSync(dirname(this.sessionFilePath), { recursive: true });
      const tmp = `${this.sessionFilePath}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify(
          {
            ...session,
            transcript: session.transcript.slice(-200),
            timeline: session.timeline.slice(-100),
          },
          null,
          2,
        ),
        { encoding: 'utf8', mode: 0o600 },
      );
      renameSync(tmp, this.sessionFilePath);
    } catch {
      // Ignore write errors in read-only environments
    }
  }

  clearSession(): void {
    try {
      if (existsSync(this.sessionFilePath)) {
        writeFileSync(this.sessionFilePath, JSON.stringify({}), { encoding: 'utf8', mode: 0o600 });
      }
    } catch {
      // Ignore write errors
    }
  }
}
