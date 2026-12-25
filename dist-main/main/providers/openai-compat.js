"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenAICompatibleAdapter = void 0;
exports.testOpenAICompatible = testOpenAICompatible;
const defaults_1 = require("../../shared/defaults");
const tools_1 = require("../../shared/tools");
const base_1 = require("./base");
function buildHeaders(profile) {
    const headers = new Headers();
    headers.set('Content-Type', 'application/json');
    for (const [k, v] of Object.entries(profile.headers ?? {})) {
        if (k.trim() && v !== undefined)
            headers.set(k.trim(), v);
    }
    const key = profile.apiKey?.trim();
    if (key && !headers.has('authorization')) {
        headers.set('Authorization', `Bearer ${key}`);
    }
    const out = {};
    headers.forEach((v, k) => {
        out[k] = v;
    });
    return out;
}
function usesModernCompletionTokens(baseUrl, model) {
    const isOpenAI = /api\.openai\.com/i.test(baseUrl);
    const m = model.toLowerCase();
    if (isOpenAI && /^(o[1-9]|gpt-5|gpt-6)/i.test(m))
        return true;
    if (/\/(gpt-5|gpt-6|o[1-9])/i.test(m))
        return true;
    return false;
}
function isReasoningModel(model) {
    const m = model.toLowerCase();
    return /^(o[1-9]|gpt-5|gpt-6)|deepseek-reasoner|gpt-6\.\d-astra/i.test(m);
}
function isMistral(baseUrl) {
    return /api\.mistral\.ai/i.test(baseUrl);
}
class OpenAICompatibleAdapter {
    profile;
    constructor(profile) {
        this.profile = profile;
    }
    async runTurn(req) {
        const model = (0, base_1.pickModel)(this.profile, req.modelSpeed);
        if (!model) {
            throw new Error(`No model selected for "${this.profile.name}". Set a model in Settings → Providers & APIs.`);
        }
        if (!this.profile.apiKey?.trim() && !(0, base_1.isLocalEndpoint)(this.profile.baseUrl)) {
            throw new Error(`Missing API key for "${this.profile.name}". Add it in Settings → Providers & APIs.`);
        }
        const speedProfile = defaults_1.MODEL_SPEED_PROFILES[req.modelSpeed];
        const strictIds = isMistral(this.profile.baseUrl);
        const idMap = new Map();
        const mapId = (raw) => {
            if (!strictIds)
                return raw;
            if (!idMap.has(raw))
                idMap.set(raw, (0, base_1.normalizeToolCallId)(raw));
            return idMap.get(raw);
        };
        const messages = [
            { role: 'system', content: req.systemPrompt },
        ];
        for (const msg of req.messages) {
            if (msg.role === 'user') {
                if (msg.image && this.profile.supportsVision) {
                    const content = [];
                    if (msg.text)
                        content.push({ type: 'text', text: msg.text });
                    content.push({
                        type: 'image_url',
                        image_url: {
                            url: `data:${msg.image.mimeType};base64,${msg.image.base64}`,
                            detail: req.modelSpeed === 'fastest' ? 'low' : 'auto',
                        },
                    });
                    messages.push({ role: 'user', content });
                }
                else {
                    messages.push({ role: 'user', content: msg.text || 'Continue.' });
                }
            }
            else if (msg.role === 'assistant') {
                const hasCalls = Boolean(msg.toolCalls && msg.toolCalls.length > 0);
                if (!msg.text && !hasCalls)
                    continue;
                const entry = {
                    role: 'assistant',
                    content: msg.text || (hasCalls ? null : ''),
                };
                if (msg.rawProviderKind === 'openai-compatible' && msg.rawAssistant && typeof msg.rawAssistant === 'object') {
                    const raw = msg.rawAssistant;
                    if (typeof raw.reasoning_content === 'string') {
                        entry.reasoning_content = raw.reasoning_content;
                    }
                }
                if (hasCalls) {
                    entry.tool_calls = msg.toolCalls.map((tc) => ({
                        id: mapId(tc.id),
                        type: 'function',
                        function: {
                            name: tc.name,
                            arguments: JSON.stringify(tc.args),
                        },
                    }));
                }
                messages.push(entry);
            }
            else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
                // CRITICAL: emit ALL role:'tool' messages contiguously BEFORE any user image messages.
                const deferredImages = [];
                for (const tr of msg.toolResults) {
                    messages.push({
                        role: 'tool',
                        tool_call_id: mapId(tr.toolCallId),
                        content: tr.output || (tr.ok ? 'OK' : 'Error'),
                    });
                    if (tr.imageBase64 && this.profile.supportsVision) {
                        deferredImages.push({
                            mime: tr.imageMime ?? 'image/jpeg',
                            base64: tr.imageBase64,
                            name: tr.name,
                        });
                    }
                }
                if (deferredImages.length > 0) {
                    const latest = deferredImages[deferredImages.length - 1];
                    messages.push({
                        role: 'user',
                        content: [
                            { type: 'text', text: `Updated screen after ${latest.name}:` },
                            {
                                type: 'image_url',
                                image_url: {
                                    url: `data:${latest.mime};base64,${latest.base64}`,
                                    detail: req.modelSpeed === 'fastest' ? 'low' : 'auto',
                                },
                            },
                        ],
                    });
                }
            }
        }
        const useModernTokens = usesModernCompletionTokens(this.profile.baseUrl, model);
        const reasoning = isReasoningModel(model);
        const maxBudget = reasoning ? Math.max(2048, speedProfile.maxTokens * 2) : speedProfile.maxTokens;
        const body = {
            model,
            messages,
        };
        if (useModernTokens) {
            body.max_completion_tokens = maxBudget;
        }
        else {
            body.max_tokens = maxBudget;
        }
        if (reasoning) {
            if (/api\.openai\.com/i.test(this.profile.baseUrl)) {
                body.reasoning_effort = speedProfile.reasoningEffort;
            }
        }
        else {
            body.temperature = 0.2;
        }
        if (req.tools.length > 0) {
            body.tools = (0, tools_1.toOpenAITools)(req.tools);
            body.tool_choice = 'auto';
        }
        const url = (0, base_1.joinUrl)(this.profile.baseUrl, '/chat/completions');
        const timeout = (0, base_1.combineAbortWithTimeout)(req.signal, 60000);
        try {
            let res = await fetch(url, {
                method: 'POST',
                headers: buildHeaders(this.profile),
                body: JSON.stringify(body),
                signal: timeout.signal,
            });
            // Automatic compatibility retry for unsupported parameter names (max_tokens / temperature / reasoning_effort).
            if (res.status === 400) {
                const errBody = await res.text().catch(() => '');
                let patched = false;
                if (/max_tokens/i.test(errBody) && 'max_tokens' in body) {
                    body.max_completion_tokens = body.max_tokens;
                    delete body.max_tokens;
                    patched = true;
                }
                else if (/max_completion_tokens/i.test(errBody) && 'max_completion_tokens' in body) {
                    body.max_tokens = body.max_completion_tokens;
                    delete body.max_completion_tokens;
                    patched = true;
                }
                if (/temperature/i.test(errBody) && 'temperature' in body) {
                    delete body.temperature;
                    patched = true;
                }
                if (/reasoning_effort/i.test(errBody) && 'reasoning_effort' in body) {
                    delete body.reasoning_effort;
                    patched = true;
                }
                if (/tool_choice/i.test(errBody) && 'tool_choice' in body) {
                    delete body.tool_choice;
                    patched = true;
                }
                if (patched) {
                    res = await fetch(url, {
                        method: 'POST',
                        headers: buildHeaders(this.profile),
                        body: JSON.stringify(body),
                        signal: timeout.signal,
                    });
                }
                else {
                    throw new Error((0, base_1.extractErrorMessage)(errBody, res.status, res.statusText));
                }
            }
            if (!res.ok) {
                const errText = await res.text().catch(() => '');
                throw new Error((0, base_1.extractErrorMessage)(errText, res.status, res.statusText));
            }
            const data = await (0, base_1.parseJsonSafe)(res);
            const choice = data.choices?.[0];
            const choiceMsg = choice?.message;
            let text = '';
            if (typeof choiceMsg?.content === 'string') {
                text = choiceMsg.content;
            }
            else if (Array.isArray(choiceMsg?.content)) {
                text = choiceMsg.content.map((p) => p.text ?? '').join('');
            }
            const toolCalls = [];
            for (const tc of choiceMsg?.tool_calls ?? []) {
                const name = tc.function?.name;
                if (!name)
                    continue;
                let args = {};
                if (typeof tc.function?.arguments === 'string' && tc.function.arguments.trim()) {
                    try {
                        const parsed = JSON.parse(tc.function.arguments);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            args = parsed;
                        }
                        else {
                            throw new Error('Arguments must be a JSON object');
                        }
                    }
                    catch {
                        // Skip malformed tool call instead of silently clicking (500, 500)!
                        continue;
                    }
                }
                toolCalls.push({
                    id: tc.id || `tc_${Date.now()}_${toolCalls.length}`,
                    name,
                    args,
                });
            }
            if (!text.trim() && toolCalls.length === 0 && choice?.finish_reason === 'length') {
                text = 'Response hit the output token limit before acting. Try Default model speed or retry.';
            }
            return { text: text.trim(), toolCalls, rawAssistant: choiceMsg };
        }
        finally {
            timeout.cleanup();
        }
    }
}
exports.OpenAICompatibleAdapter = OpenAICompatibleAdapter;
async function testOpenAICompatible(profile) {
    const start = Date.now();
    if (!profile.apiKey?.trim() && !(0, base_1.isLocalEndpoint)(profile.baseUrl)) {
        return { ok: false, latencyMs: 0, message: 'Enter an API key first (not required for localhost).' };
    }
    try {
        const modelsUrl = (0, base_1.joinUrl)(profile.baseUrl, '/models');
        const res = await fetch(modelsUrl, {
            method: 'GET',
            headers: buildHeaders(profile),
            signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            return {
                ok: false,
                latencyMs,
                message: (0, base_1.extractErrorMessage)(text, res.status, res.statusText),
            };
        }
        const json = await (0, base_1.parseJsonSafe)(res);
        const detectedModels = [
            ...(json.data ?? []).map((m) => m.id),
            ...(json.models ?? []).map((m) => m.name || m.model),
        ]
            .filter((id) => Boolean(id))
            .sort((a, b) => a.localeCompare(b));
        const targetModel = profile.model.trim();
        const modelFound = !targetModel || detectedModels.length === 0
            ? undefined
            : detectedModels.includes(targetModel);
        let message = `Connected (${detectedModels.length} model${detectedModels.length === 1 ? '' : 's'} available).`;
        if (modelFound === false) {
            message = `Connected (${detectedModels.length} models), but "${targetModel}" was not found in the list — pick one below.`;
        }
        return { ok: true, latencyMs, message, detectedModels, modelFound };
    }
    catch (err) {
        return {
            ok: false,
            latencyMs: Date.now() - start,
            message: err instanceof Error ? err.message : String(err),
        };
    }
}
//# sourceMappingURL=openai-compat.js.map