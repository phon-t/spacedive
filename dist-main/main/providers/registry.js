"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isRealtimeProvider = isRealtimeProvider;
exports.createTurnAdapter = createTurnAdapter;
exports.createRealtimeSession = createRealtimeSession;
exports.testProviderConnection = testProviderConnection;
const anthropic_1 = require("./anthropic");
const gemini_1 = require("./gemini");
const openai_compat_1 = require("./openai-compat");
const realtime_1 = require("./realtime");
function isRealtimeProvider(profile) {
    return profile.kind === 'openai-realtime' || profile.kind === 'gemini-live';
}
function createTurnAdapter(profile) {
    switch (profile.kind) {
        case 'anthropic':
            return new anthropic_1.AnthropicAdapter(profile);
        case 'gemini':
            return new gemini_1.GeminiAdapter(profile);
        case 'gemini-live': {
            // Automatically route REST text turns to companion model (never send Live-only ID to generateContent).
            const companion = profile.companionModel?.trim() || 'gemini-4-hydrogen';
            return new gemini_1.GeminiAdapter({ ...profile, kind: 'gemini', model: companion, companionModel: companion });
        }
        case 'openai-compatible':
            return new openai_compat_1.OpenAICompatibleAdapter(profile);
        case 'openai-realtime': {
            const companion = profile.companionModel?.trim() || 'gpt-6.2-sol';
            return new openai_compat_1.OpenAICompatibleAdapter({
                ...profile,
                kind: 'openai-compatible',
                model: companion,
                companionModel: companion,
            });
        }
        default:
            throw new Error(`Unsupported provider protocol: "${String(profile.kind)}"`);
    }
}
function createRealtimeSession(profile, systemPrompt, tools, callbacks, modelSpeed = 'default', replyMode = 'voice') {
    if (profile.kind === 'openai-realtime') {
        return new realtime_1.OpenAIRealtimeSession(profile, systemPrompt, tools, callbacks, modelSpeed, replyMode);
    }
    if (profile.kind === 'gemini-live') {
        return new realtime_1.GeminiLiveSession(profile, systemPrompt, tools, callbacks, modelSpeed, replyMode);
    }
    return null;
}
async function testProviderConnection(profile) {
    if (profile.kind === 'anthropic') {
        return (0, anthropic_1.testAnthropic)(profile);
    }
    if (profile.kind === 'gemini' || profile.kind === 'gemini-live') {
        return (0, gemini_1.testGemini)(profile);
    }
    if (profile.kind === 'openai-compatible' || profile.kind === 'openai-realtime') {
        return (0, openai_compat_1.testOpenAICompatible)(profile);
    }
    return { ok: false, latencyMs: 0, message: `Unknown protocol: ${String(profile.kind)}` };
}
//# sourceMappingURL=registry.js.map