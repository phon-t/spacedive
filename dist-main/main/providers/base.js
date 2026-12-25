"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pickModel = pickModel;
exports.joinUrl = joinUrl;
exports.extractErrorMessage = extractErrorMessage;
exports.parseJsonSafe = parseJsonSafe;
exports.combineAbortWithTimeout = combineAbortWithTimeout;
exports.isLocalEndpoint = isLocalEndpoint;
exports.normalizeToolCallId = normalizeToolCallId;
function pickModel(profile, speed) {
    const base = profile.companionModel?.trim() || profile.model.trim();
    if (speed === 'fastest' && profile.fastestModel?.trim() && !profile.companionModel) {
        return profile.fastestModel.trim();
    }
    return base;
}
/**
 * Safely joins a user-entered base URL with an API path while preserving query
 * strings (e.g. Azure ?api-version=...) and stripping duplicate suffixes.
 */
function joinUrl(base, path) {
    const trimmed = base.trim();
    if (!trimmed) {
        throw new Error('Base URL is empty. Configure it in Settings → Providers & APIs.');
    }
    const [urlPart, queryPart] = trimmed.split('?');
    let cleanBase = urlPart.replace(/\/+$/, '');
    const cleanPath = path.replace(/^\/+/, '');
    // Strip accidentally pasted endpoint suffixes.
    cleanBase = cleanBase
        .replace(/\/chat\/completions$/i, '')
        .replace(/\/messages$/i, '')
        .replace(/\/models$/i, '');
    // Avoid double /v1/v1 or /v1beta/v1beta.
    const firstSeg = cleanPath.split('/')[0];
    if (firstSeg && cleanBase.toLowerCase().endsWith(`/${firstSeg.toLowerCase()}`)) {
        cleanBase = cleanBase.slice(0, -(firstSeg.length + 1));
    }
    const joined = `${cleanBase}/${cleanPath}`;
    return queryPart ? `${joined}?${queryPart}` : joined;
}
function extractErrorMessage(raw, status, fallback) {
    const text = raw.trim();
    if (!text)
        return `HTTP ${status}: ${fallback}`;
    try {
        const parsed = JSON.parse(text);
        if (typeof parsed.error === 'string' && parsed.error) {
            return `HTTP ${status}: ${parsed.error}`;
        }
        if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
            return `HTTP ${status}: ${parsed.error.message}`;
        }
        if (parsed.message) {
            return `HTTP ${status}: ${parsed.message}`;
        }
    }
    catch {
        // Plain text / HTML response
    }
    return `HTTP ${status}: ${text.slice(0, 260)}`;
}
async function parseJsonSafe(res) {
    const text = await res.text();
    if (!text.trim()) {
        throw new Error(`Provider returned an empty response (HTTP ${res.status}).`);
    }
    try {
        const parsed = JSON.parse(text);
        // Catch OpenRouter-style HTTP 200 error payloads.
        if (parsed && typeof parsed === 'object' && 'error' in parsed && parsed.error) {
            const msg = typeof parsed.error === 'string'
                ? parsed.error
                : parsed.error.message || 'Unknown provider error';
            throw new Error(msg);
        }
        return parsed;
    }
    catch (err) {
        if (err instanceof SyntaxError) {
            throw new Error(`Invalid JSON from provider (HTTP ${res.status}): ${text.slice(0, 180)}`);
        }
        throw err;
    }
}
function combineAbortWithTimeout(signal, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    const onAbort = () => controller.abort(signal.reason);
    if (signal.aborted) {
        controller.abort(signal.reason);
    }
    else {
        signal.addEventListener('abort', onAbort, { once: true });
    }
    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
        },
    };
}
function isLocalEndpoint(baseUrl) {
    return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(baseUrl.trim());
}
/**
 * Generates deterministic 9-char alphanumeric tool call IDs so strict providers
 * like Mistral accept cross-provider failover histories.
 */
function normalizeToolCallId(id) {
    const alnum = id.replace(/[^a-zA-Z0-9]/g, '');
    if (alnum.length === 9)
        return alnum;
    if (alnum.length > 9)
        return alnum.slice(-9);
    return (alnum + 'sd0000000').slice(0, 9);
}
//# sourceMappingURL=base.js.map