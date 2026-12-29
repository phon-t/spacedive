import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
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

  private mergeProviders(saved?: ProviderProfile[], removedIds?: string[]): ProviderProfile[] {
    if (!Array.isArray(saved) || saved.length === 0) {
      return structuredClone(DEFAULT_PROVIDERS);
    }

    const removedSet = new Set(
      Array.isArray(removedIds) ? removedIds.filter((id): id is string => typeof id === 'string') : [],
    );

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

    // Append genuinely new default presets, skipping any the user deliberately deleted.
    for (const remainingDef of byId.values()) {
      if (!removedSet.has(remainingDef.id)) {
        merged.push(remainingDef);
      }
    }
    return merged.length > 0 ? merged : structuredClone(DEFAULT_PROVIDERS);
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedShape> & Partial<SpaceDiveSettings>;
      const rawSettings: Partial<SpaceDiveSettings> | undefined =
        raw.settings && typeof raw.settings === 'object'
          ? raw.settings
          : Array.isArray(raw.providers) || typeof raw.activeProviderId === 'string'
            ? raw
            : undefined;
      if (rawSettings) {
        const removedProviderIds = Array.isArray(rawSettings.removedProviderIds)
          ? Array.from(
              new Set(
                rawSettings.removedProviderIds.filter((id): id is string => typeof id === 'string'),
              ),
            )
          : [];
        const providers = this.mergeProviders(rawSettings.providers, removedProviderIds);
        const activeProviderId =
          providers.some((p) => p.id === rawSettings.activeProviderId)
            ? rawSettings.activeProviderId!
            : providers[0].id;
        const fallbackProviderId =
          rawSettings.fallbackProviderId &&
          rawSettings.fallbackProviderId !== activeProviderId &&
          providers.some((p) => p.id === rawSettings.fallbackProviderId)
            ? rawSettings.fallbackProviderId
            : undefined;

        this.settings = {
          ...structuredClone(DEFAULT_SETTINGS),
          ...rawSettings,
          providers,
          removedProviderIds,
          activeProviderId,
          fallbackProviderId,
          overlayStyle: { ...DEFAULT_SETTINGS.overlayStyle, ...(rawSettings.overlayStyle ?? {}) },
          hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(rawSettings.hotkeys ?? {}) },
          safety: {
            ...DEFAULT_SETTINGS.safety,
            ...(rawSettings.safety ?? {}),
            humanInputPriority: rawSettings.safety?.mouseTakeoverOffV2Applied
              ? Boolean(rawSettings.safety.humanInputPriority)
              : false,
            mouseTakeoverOffV2Applied: true,
            confirmTimeoutSec: rawSettings.safety?.confirmNoTimeoutV2Applied
              ? (typeof rawSettings.safety.confirmTimeoutSec === 'number'
                  ? rawSettings.safety.confirmTimeoutSec
                  : 0)
              : (rawSettings.safety?.confirmTimeoutSec === 30
                  ? 0
                  : (rawSettings.safety?.confirmTimeoutSec ?? 0)),
            confirmNoTimeoutV2Applied: true,
            sessionAllowedCategories: [],
          },
          usage: {
            ...DEFAULT_SETTINGS.usage,
            ...(rawSettings.usage ?? {}),
            maxStepsPerTask: rawSettings.usage?.unlimitedTaskStepsV2Applied
              ? (typeof rawSettings.usage.maxStepsPerTask === 'number'
                  ? rawSettings.usage.maxStepsPerTask
                  : 0)
              : (rawSettings.usage?.maxStepsPerTask === 40
                  ? 0
                  : (rawSettings.usage?.maxStepsPerTask ?? 0)),
            unlimitedTaskStepsV2Applied: true,
          },
          privacy: {
            ...DEFAULT_SETTINGS.privacy,
            ...(rawSettings.privacy ?? {}),
            clearSessionOnLaunch:
              typeof rawSettings.privacy?.clearSessionOnLaunch === 'boolean'
                ? rawSettings.privacy.clearSessionOnLaunch
                : (DEFAULT_SETTINGS.privacy.clearSessionOnLaunch ?? true),
            excludeOverlayFromCapture: rawSettings.privacy?.screenShareDefaultV2Applied
              ? Boolean(rawSettings.privacy.excludeOverlayFromCapture)
              : false,
            screenShareDefaultV2Applied: true,
          },
          cursorStyle: { ...DEFAULT_SETTINGS.cursorStyle!, ...(rawSettings.cursorStyle ?? {}) },
          hudAppearance: { ...DEFAULT_SETTINGS.hudAppearance!, ...(rawSettings.hudAppearance ?? {}) },
          mascot: { ...DEFAULT_SETTINGS.mascot!, ...(rawSettings.mascot ?? {}) },
          accentPreset: rawSettings.accentPreset ?? DEFAULT_SETTINGS.accentPreset,
          // Existing users upgrading from earlier versions skip the first-run wizard automatically.
          onboardingComplete: rawSettings.onboardingComplete ?? true,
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
      if ((p.apiKey ?? '').trim()) {
        p.apiKeyFromEnv = false;
        continue;
      }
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
      if (ollama && typeof ollama.baseUrl === 'string' && !ollama.baseUrl.includes(process.env.OLLAMA_BASE_URL)) {
        const b = process.env.OLLAMA_BASE_URL.replace(/\/+$/, '');
        ollama.baseUrl = /\/v1$/i.test(b) ? b : `${b}/v1`;
      }
    }
    return out;
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp`;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const sanitizedProviders = this.settings.providers.map((p) => ({
        ...p,
        apiKey: p.apiKeyFromEnv ? '' : (typeof p.apiKey === 'string' ? p.apiKey : ''),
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
      writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, this.filePath);
    } catch (err) {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        // Ignore temp cleanup failures
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to save settings to ${this.filePath}: ${detail}`);
    }
  }

  getSettings(): SpaceDiveSettings {
    return this.applyEnvOverlay(this.settings);
  }

  updateSettings(patch: Partial<SpaceDiveSettings>): SpaceDiveSettings {
    const prevSettings = this.settings;
    const prevById = new Map(this.settings.providers.map((p) => [p.id, p]));
    // Preserve persisted disk keys if an incoming provider object carries apiKeyFromEnv=true
    // (never wipe an existing saved apiKey when editing another provider or setting!).
    const hasProvidersPatch = Array.isArray(patch.providers) && patch.providers.length > 0;
    const incomingProviders = hasProvidersPatch
      ? patch.providers!.map((p) => {
          const prevDiskKey = prevById.get(p.id)?.apiKey ?? '';
          const envKey = (
            process.env[ENV_KEY_MAP[p.id] ?? ''] ||
            ((p.id === 'gemini-rest' || p.id === 'gemini-live') ? process.env.GOOGLE_API_KEY : undefined) ||
            ''
          ).trim();
          const incomingKey = typeof p.apiKey === 'string' ? p.apiKey : '';
          // Only strip the key if it is genuinely an ephemeral env-injected key AND there was no saved disk key.
          const isPureEnvOverlay = Boolean(p.apiKeyFromEnv) && (!incomingKey.trim() || incomingKey.trim() === envKey);
          return {
            ...p,
            apiKey: isPureEnvOverlay ? prevDiskKey : incomingKey,
            apiKeyFromEnv: undefined,
          };
        })
      : this.settings.providers;

    // Track deliberate provider deletions so deleted built-in presets stay gone after restart.
    const removedSet = new Set<string>([
      ...(Array.isArray(this.settings.removedProviderIds) ? this.settings.removedProviderIds : []),
      ...(Array.isArray(patch.removedProviderIds) ? patch.removedProviderIds : []),
    ]);
    if (hasProvidersPatch) {
      const nextIds = new Set(incomingProviders.map((p) => p.id));
      for (const prev of this.settings.providers) {
        if (!nextIds.has(prev.id)) {
          removedSet.add(prev.id);
        }
      }
      for (const id of nextIds) {
        removedSet.delete(id);
      }
    }
    const removedProviderIds = Array.from(removedSet);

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
      removedProviderIds,
      activeProviderId,
      fallbackProviderId,
      overlayStyle: patch.overlayStyle
        ? { ...this.settings.overlayStyle, ...patch.overlayStyle }
        : this.settings.overlayStyle,
      hotkeys: patch.hotkeys ? { ...this.settings.hotkeys, ...patch.hotkeys } : this.settings.hotkeys,
      safety: patch.safety
        ? {
            ...this.settings.safety,
            ...patch.safety,
            sessionAllowedCategories: [],
            mouseTakeoverOffV2Applied: true,
            confirmNoTimeoutV2Applied: true,
          }
        : this.settings.safety,
      usage: patch.usage
        ? { ...this.settings.usage, ...patch.usage, unlimitedTaskStepsV2Applied: true }
        : this.settings.usage,
      privacy: patch.privacy
        ? { ...this.settings.privacy, ...patch.privacy, screenShareDefaultV2Applied: true }
        : this.settings.privacy,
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
    try {
      this.save();
    } catch (err) {
      // Roll back in-memory state so callers never observe unpersisted values as saved.
      this.settings = prevSettings;
      throw err;
    }
    return this.getSettings();
  }

  getMemory(): MemoryItem[] {
    return structuredClone(this.memory);
  }

  addMemory(text: string): MemoryItem[] {
    const clean = text.trim();
    if (!clean) return this.getMemory();
    const prev = this.memory;
    this.memory = [
      ...this.memory,
      {
        id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        text: clean,
        createdAt: Date.now(),
      },
    ];
    try {
      this.save();
    } catch (err) {
      this.memory = prev;
      throw err;
    }
    return this.getMemory();
  }

  deleteMemory(id: string): MemoryItem[] {
    const prev = this.memory;
    this.memory = this.memory.filter((m) => m.id !== id);
    try {
      this.save();
    } catch (err) {
      this.memory = prev;
      throw err;
    }
    return this.getMemory();
  }

  resetMemory(): MemoryItem[] {
    const prev = this.memory;
    this.memory = [];
    try {
      this.save();
    } catch (err) {
      this.memory = prev;
      throw err;
    }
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
