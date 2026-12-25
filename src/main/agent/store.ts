import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { MemoryItem, SpaceDiveSettings } from '../../shared/types';

interface PersistedShape {
  settings: Partial<SpaceDiveSettings>;
  memory: MemoryItem[];
}

/**
 * Privacy-first JSON store: persists configuration and user-approved memory items only.
 * Screenshots, video frames, and microphone audio are NEVER persisted here.
 */
export class SpaceDiveStore {
  private readonly filePath: string;
  private settings: SpaceDiveSettings;
  private memory: MemoryItem[] = [];

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'spacedive-config.json');
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) {
        this.applyEnvFallbacks();
        return;
      }
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedShape>;
      if (raw.settings) {
        this.settings = {
          ...structuredClone(DEFAULT_SETTINGS),
          ...raw.settings,
          overlayStyle: { ...DEFAULT_SETTINGS.overlayStyle, ...(raw.settings.overlayStyle ?? {}) },
          hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(raw.settings.hotkeys ?? {}) },
          safety: {
            ...DEFAULT_SETTINGS.safety,
            ...(raw.settings.safety ?? {}),
            sessionAllowedCategories: [], // Never persist session-only bypasses across restarts
          },
          usage: { ...DEFAULT_SETTINGS.usage, ...(raw.settings.usage ?? {}) },
          privacy: { ...DEFAULT_SETTINGS.privacy, ...(raw.settings.privacy ?? {}) },
          providers:
            Array.isArray(raw.settings.providers) && raw.settings.providers.length > 0
              ? raw.settings.providers
              : structuredClone(DEFAULT_SETTINGS.providers),
        };
      }
      if (Array.isArray(raw.memory)) {
        this.memory = raw.memory.filter(
          (m) => typeof m?.id === 'string' && typeof m?.text === 'string',
        );
      }
    } catch {
      this.settings = structuredClone(DEFAULT_SETTINGS);
      this.memory = [];
    }
    this.applyEnvFallbacks();
  }

  private applyEnvFallbacks(): void {
    // Allow zero-config startup when API keys are set in environment variables.
    const envMap: Record<string, string | undefined> = {
      'openai-compat-default': process.env.OPENAI_API_KEY,
      'openai-realtime': process.env.OPENAI_API_KEY,
      'anthropic-default': process.env.ANTHROPIC_API_KEY,
      'gemini-rest': process.env.GEMINI_API_KEY,
      'gemini-live': process.env.GEMINI_API_KEY,
      'openrouter-default': process.env.OPENROUTER_API_KEY,
    };
    for (const p of this.settings.providers) {
      if (!p.apiKey && envMap[p.id]) {
        p.apiKey = envMap[p.id]!;
      }
    }
    if (process.env.OLLAMA_BASE_URL) {
      const ollama = this.settings.providers.find((p) => p.id === 'ollama-local');
      if (ollama) ollama.baseUrl = process.env.OLLAMA_BASE_URL;
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const data: PersistedShape = {
        settings: {
          ...this.settings,
          safety: { ...this.settings.safety, sessionAllowedCategories: [] },
        },
        memory: this.memory,
      };
      writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Ignore write failures in read-only environments
    }
  }

  getSettings(): SpaceDiveSettings {
    return structuredClone(this.settings);
  }

  updateSettings(patch: Partial<SpaceDiveSettings>): SpaceDiveSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      overlayStyle: patch.overlayStyle
        ? { ...this.settings.overlayStyle, ...patch.overlayStyle }
        : this.settings.overlayStyle,
      hotkeys: patch.hotkeys ? { ...this.settings.hotkeys, ...patch.hotkeys } : this.settings.hotkeys,
      safety: patch.safety ? { ...this.settings.safety, ...patch.safety } : this.settings.safety,
      usage: patch.usage ? { ...this.settings.usage, ...patch.usage } : this.settings.usage,
      privacy: patch.privacy ? { ...this.settings.privacy, ...patch.privacy } : this.settings.privacy,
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
}
