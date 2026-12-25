"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpaceDiveStore = void 0;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const defaults_1 = require("../../shared/defaults");
const ENV_KEY_MAP = {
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
class SpaceDiveStore {
    filePath;
    settings;
    memory = [];
    constructor(userDataDir) {
        this.filePath = (0, node_path_1.join)(userDataDir, 'spacedive-config.json');
        this.settings = structuredClone(defaults_1.DEFAULT_SETTINGS);
        this.load();
    }
    mergeProviders(saved) {
        if (!Array.isArray(saved) || saved.length === 0) {
            return structuredClone(defaults_1.DEFAULT_PROVIDERS);
        }
        const byId = new Map();
        for (const def of defaults_1.DEFAULT_PROVIDERS) {
            byId.set(def.id, structuredClone(def));
        }
        const merged = [];
        for (const userP of saved) {
            if (!userP || typeof userP.id !== 'string')
                continue;
            const def = byId.get(userP.id);
            if (def) {
                merged.push({
                    ...def,
                    ...userP,
                    apiKey: typeof userP.apiKey === 'string' ? userP.apiKey : '',
                    apiKeyFromEnv: false,
                    // Always pick up docs/hints and companion models from latest defaults if missing.
                    docsUrl: userP.docsUrl || def.docsUrl,
                    setupHint: def.setupHint,
                    companionModel: userP.companionModel || def.companionModel,
                });
                byId.delete(userP.id);
            }
            else {
                merged.push({
                    ...userP,
                    apiKey: typeof userP.apiKey === 'string' ? userP.apiKey : '',
                    apiKeyFromEnv: false,
                });
            }
        }
        // Append any newly added default presets that weren't present in older configs.
        for (const remainingDef of byId.values()) {
            merged.push(remainingDef);
        }
        return merged;
    }
    load() {
        try {
            if (!(0, node_fs_1.existsSync)(this.filePath))
                return;
            const raw = JSON.parse((0, node_fs_1.readFileSync)(this.filePath, 'utf8'));
            if (raw.settings) {
                const providers = this.mergeProviders(raw.settings.providers);
                const activeProviderId = providers.some((p) => p.id === raw.settings?.activeProviderId)
                    ? raw.settings.activeProviderId
                    : providers[0].id;
                const fallbackProviderId = raw.settings.fallbackProviderId &&
                    raw.settings.fallbackProviderId !== activeProviderId &&
                    providers.some((p) => p.id === raw.settings?.fallbackProviderId)
                    ? raw.settings.fallbackProviderId
                    : undefined;
                this.settings = {
                    ...structuredClone(defaults_1.DEFAULT_SETTINGS),
                    ...raw.settings,
                    providers,
                    activeProviderId,
                    fallbackProviderId,
                    overlayStyle: { ...defaults_1.DEFAULT_SETTINGS.overlayStyle, ...(raw.settings.overlayStyle ?? {}) },
                    hotkeys: { ...defaults_1.DEFAULT_SETTINGS.hotkeys, ...(raw.settings.hotkeys ?? {}) },
                    safety: {
                        ...defaults_1.DEFAULT_SETTINGS.safety,
                        ...(raw.settings.safety ?? {}),
                        sessionAllowedCategories: [],
                    },
                    usage: { ...defaults_1.DEFAULT_SETTINGS.usage, ...(raw.settings.usage ?? {}) },
                    privacy: { ...defaults_1.DEFAULT_SETTINGS.privacy, ...(raw.settings.privacy ?? {}) },
                };
            }
            if (Array.isArray(raw.memory)) {
                this.memory = raw.memory.filter((m) => typeof m?.id === 'string' && typeof m?.text === 'string');
            }
        }
        catch {
            try {
                if ((0, node_fs_1.existsSync)(this.filePath)) {
                    (0, node_fs_1.copyFileSync)(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
                }
            }
            catch {
                // Ignore backup errors
            }
            this.settings = structuredClone(defaults_1.DEFAULT_SETTINGS);
            this.memory = [];
        }
    }
    applyEnvOverlay(s) {
        const out = structuredClone(s);
        for (const p of out.providers) {
            if (p.apiKey.trim())
                continue;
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
    save() {
        try {
            (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(this.filePath), { recursive: true });
            const sanitizedProviders = this.settings.providers.map((p) => ({
                ...p,
                apiKey: p.apiKeyFromEnv ? '' : p.apiKey,
                apiKeyFromEnv: undefined,
            }));
            const data = {
                settings: {
                    ...this.settings,
                    providers: sanitizedProviders,
                    safety: { ...this.settings.safety, sessionAllowedCategories: [] },
                },
                memory: this.memory,
            };
            const tmp = `${this.filePath}.tmp`;
            (0, node_fs_1.writeFileSync)(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
            (0, node_fs_1.renameSync)(tmp, this.filePath);
        }
        catch {
            // Ignore write errors in read-only environments
        }
    }
    getSettings() {
        return this.applyEnvOverlay(this.settings);
    }
    updateSettings(patch) {
        // Only persist session-scoped flags in memory; strip env-injected keys before saving.
        const incomingProviders = Array.isArray(patch.providers) && patch.providers.length > 0
            ? patch.providers.map((p) => ({
                ...p,
                apiKey: p.apiKeyFromEnv ? '' : (p.apiKey ?? ''),
                apiKeyFromEnv: undefined,
            }))
            : this.settings.providers;
        const activeProviderId = incomingProviders.some((p) => p.id === (patch.activeProviderId ?? this.settings.activeProviderId))
            ? (patch.activeProviderId ?? this.settings.activeProviderId)
            : incomingProviders[0].id;
        const rawFallback = 'fallbackProviderId' in patch ? patch.fallbackProviderId : this.settings.fallbackProviderId;
        const fallbackProviderId = rawFallback &&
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
        };
        this.save();
        return this.getSettings();
    }
    getMemory() {
        return structuredClone(this.memory);
    }
    addMemory(text) {
        const clean = text.trim();
        if (!clean)
            return this.getMemory();
        this.memory.push({
            id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            text: clean,
            createdAt: Date.now(),
        });
        this.save();
        return this.getMemory();
    }
    deleteMemory(id) {
        this.memory = this.memory.filter((m) => m.id !== id);
        this.save();
        return this.getMemory();
    }
    resetMemory() {
        this.memory = [];
        this.save();
        return [];
    }
}
exports.SpaceDiveStore = SpaceDiveStore;
//# sourceMappingURL=store.js.map