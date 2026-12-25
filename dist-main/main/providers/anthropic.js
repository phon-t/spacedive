"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AnthropicAdapter = void 0;
exports.testAnthropic = testAnthropic;
const defaults_1 = require("../../shared/defaults");
const tools_1 = require("../../shared/tools");
const base_1 = require("./base");
function buildAnthropicHeaders(profile) {
    const headers = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(profile.headers ?? {}),
    };
    const key = profile.apiKey?.trim();
    if (key && !Object.keys(headers).some((k) => k.toLowerCase() === 'authorization')) {
        headers['x-api-key'] = key;
    }
    return headers;
}
class AnthropicAdapter {
    profile;
    constructor(profile) {
        this.profile = profile;
    }
    async runTurn(req) {
        const key = this.profile.apiKey?.trim();
        if (!key) {
            throw new Error(`Missing API key for "${this.profile.name}". Add it in Settings → Providers & APIs.`);
        }
        const model = (0, base_1.pickModel)(this.profile, req.modelSpeed);
        const speedProfile = defaults_1.MODEL_SPEED_PROFILES[req.modelSpeed];
        const messages = [];
        const pushMerged = (role, blocks, toolResultsFirst = false) => {
            if (blocks.length === 0)
                return;
            const last = messages[messages.length - 1];
            if (last && last.role === role) {
                last.content = toolResultsFirst ? [...blocks, ...last.content] : [...last.content, ...blocks];
            }
            else {
                messages.push({ role, content: blocks });
            }
        };
        for (const msg of req.messages) {
            if (msg.role === 'user') {
                const blocks = [];
                if (msg.image && this.profile.supportsVision) {
                    blocks.push({
                        type: 'image',
                        source: {
                            type: 'base64',
                            media_type: msg.image.mimeType,
                            data: msg.image.base64,
                        },
                    });
                }
                if (msg.text?.trim())
                    blocks.push({ type: 'text', text: msg.text });
                pushMerged('user', blocks.length ? blocks : [{ type: 'text', text: 'Continue.' }]);
            }
            else if (msg.role === 'assistant') {
                let blocks = [];
                if (msg.rawProviderKind === 'anthropic' &&
                    Array.isArray(msg.rawAssistant) &&
                    msg.rawAssistant.length > 0) {
                    // Replay verbatim thinking/redacted_thinking + tool_use blocks when continuing same family.
                    blocks = msg.rawAssistant.filter((b) => b && typeof b === 'object' && 'type' in b);
                }
                else {
                    if (msg.text?.trim())
                        blocks.push({ type: 'text', text: msg.text });
                    for (const tc of msg.toolCalls ?? []) {
                        blocks.push({
                            type: 'tool_use',
                            id: tc.id,
                            name: tc.name,
                            input: tc.args,
                        });
                    }
                }
                pushMerged('assistant', blocks);
            }
            else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
                const blocks = msg.toolResults.map((tr) => {
                    const inner = [
                        { type: 'text', text: tr.output?.trim() || (tr.ok ? 'OK' : 'Error') },
                    ];
                    if (tr.imageBase64 && this.profile.supportsVision) {
                        inner.push({
                            type: 'image',
                            source: {
                                type: 'base64',
                                media_type: tr.imageMime ?? 'image/jpeg',
                                data: tr.imageBase64,
                            },
                        });
                    }
                    return {
                        type: 'tool_result',
                        tool_use_id: tr.toolCallId,
                        content: inner,
                        is_error: !tr.ok,
                    };
                });
                pushMerged('user', blocks, true);
            }
        }
        const body = {
            model,
            system: req.systemPrompt,
            max_tokens: Math.max(1024, speedProfile.maxTokens),
            messages,
        };
        if (req.tools.length > 0) {
            body.tools = (0, tools_1.toAnthropicTools)(req.tools);
        }
        const url = (0, base_1.joinUrl)(this.profile.baseUrl, '/messages');
        const timeout = (0, base_1.combineAbortWithTimeout)(req.signal, 60000);
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: buildAnthropicHeaders(this.profile),
                body: JSON.stringify(body),
                signal: timeout.signal,
            });
            if (!res.ok) {
                const errText = await res.text().catch(() => '');
                throw new Error((0, base_1.extractErrorMessage)(errText, res.status, res.statusText));
            }
            const data = await (0, base_1.parseJsonSafe)(res);
            const textParts = [];
            const toolCalls = [];
            for (const block of data.content ?? []) {
                if (block.type === 'text' && block.text)
                    textParts.push(block.text);
                else if (block.type === 'tool_use' && block.name) {
                    toolCalls.push({
                        id: block.id || `tc_${Date.now()}_${toolCalls.length}`,
                        name: block.name,
                        args: block.input && typeof block.input === 'object' ? block.input : {},
                    });
                }
            }
            let text = textParts.join('\n').trim();
            if (!text && toolCalls.length === 0 && data.stop_reason === 'max_tokens') {
                text = 'Response hit token limit before finishing. Try again or use Default speed.';
            }
            return { text, toolCalls, rawAssistant: data.content };
        }
        finally {
            timeout.cleanup();
        }
    }
}
exports.AnthropicAdapter = AnthropicAdapter;
async function testAnthropic(profile) {
    const start = Date.now();
    if (!profile.apiKey?.trim()) {
        return { ok: false, latencyMs: 0, message: 'Enter an Anthropic API key first.' };
    }
    try {
        const res = await fetch(`${(0, base_1.joinUrl)(profile.baseUrl, '/models')}?limit=100`, {
            headers: buildAnthropicHeaders(profile),
            signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            return { ok: false, latencyMs, message: (0, base_1.extractErrorMessage)(txt, res.status, res.statusText) };
        }
        const json = await (0, base_1.parseJsonSafe)(res);
        const detectedModels = (json.data ?? []).map((m) => m.id).filter((id) => Boolean(id));
        const targetModel = profile.model.trim();
        const modelFound = !targetModel ? undefined : detectedModels.includes(targetModel);
        return {
            ok: true,
            latencyMs,
            message: modelFound === false
                ? `Connected (${detectedModels.length} models), but "${targetModel}" was not found — pick one below.`
                : `Connected to Anthropic (${detectedModels.length} models).`,
            detectedModels,
            modelFound,
        };
    }
    catch (err) {
        return {
            ok: false,
            latencyMs: Date.now() - start,
            message: err instanceof Error ? err.message : String(err),
        };
    }
}
//# sourceMappingURL=anthropic.js.map