import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toOpenAITools } from '../../shared/tools';
import type { ConnectionTestResult, ProviderProfile, ToolCall } from '../../shared/types';
import {
  combineAbortWithTimeout,
  extractErrorMessage,
  isLocalEndpoint,
  joinUrl,
  normalizeToolCallId,
  parseJsonSafe,
  pickModel,
  providerFetch,
  resolveRequestTimeoutMs,
  type AgentTurnRequest,
  type AgentTurnResponse,
  type TurnModelAdapter,
} from './base';

function buildHeaders(profile: ProviderProfile): Record<string, string> {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(profile.headers ?? {})) {
    if (k.trim() && v !== undefined) headers.set(k.trim(), v);
  }
  const key = profile.apiKey?.trim();
  if (key && !headers.has('authorization')) {
    headers.set('Authorization', `Bearer ${key}`);
  }
  const out: Record<string, string> = {};
  headers.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

function usesModernCompletionTokens(baseUrl: string, model: string): boolean {
  const isOpenAI = /api\.openai\.com/i.test(baseUrl);
  const m = model.toLowerCase();
  if (isOpenAI && /^(o[1-9]|gpt-5|gpt-6)/i.test(m)) return true;
  if (/\/(gpt-5|gpt-6|o[1-9])/i.test(m)) return true;
  return false;
}

function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase();
  return /^(o[1-9]|gpt-5|gpt-6)|deepseek-reasoner|gpt-6\.\d-astra/i.test(m);
}

function isMistral(baseUrl: string): boolean {
  return /api\.mistral\.ai/i.test(baseUrl);
}

interface ParamCompatFlags {
  preferCompletionTokens?: boolean;
  avoidMaxTokens?: boolean;
  avoidCompletionTokens?: boolean;
  avoidTemperature?: boolean;
  avoidReasoningEffort?: boolean;
  avoidThinking?: boolean;
  avoidToolChoice?: boolean;
}

const paramCompatCache = new Map<string, ParamCompatFlags>();

function getParamCompat(key: string): ParamCompatFlags {
  let entry = paramCompatCache.get(key);
  if (!entry) {
    entry = {};
    paramCompatCache.set(key, entry);
  }
  return entry;
}

export class OpenAICompatibleAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const model = pickModel(this.profile, req.modelSpeed);
    if (!model) {
      throw new Error(`No model selected for "${this.profile.name}". Set a model in Settings → Providers & APIs.`);
    }
    if (!this.profile.apiKey?.trim() && !isLocalEndpoint(this.profile.baseUrl)) {
      throw new Error(`Missing API key for "${this.profile.name}". Add it in Settings → Providers & APIs.`);
    }

    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];
    const strictIds = isMistral(this.profile.baseUrl);
    const idMap = new Map<string, string>();
    const mapId = (raw: string) => {
      if (!strictIds) return raw;
      if (!idMap.has(raw)) idMap.set(raw, normalizeToolCallId(raw));
      return idMap.get(raw)!;
    };

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: req.systemPrompt },
    ];

    for (const msg of req.messages) {
      if (msg.role === 'user') {
        if (msg.image && this.profile.supportsVision) {
          const content: Array<Record<string, unknown>> = [];
          if (msg.text) content.push({ type: 'text', text: msg.text });
          content.push({
            type: 'image_url',
            image_url: {
              url: `data:${msg.image.mimeType};base64,${msg.image.base64}`,
              detail: req.modelSpeed === 'fastest' ? 'low' : 'auto',
            },
          });
          messages.push({ role: 'user', content });
        } else {
          messages.push({ role: 'user', content: msg.text || 'Continue.' });
        }
      } else if (msg.role === 'assistant') {
        const hasCalls = Boolean(msg.toolCalls && msg.toolCalls.length > 0);
        if (!msg.text && !hasCalls) continue;
        const entry: Record<string, unknown> = {
          role: 'assistant',
          content: msg.text || (hasCalls ? null : ''),
        };
        if (msg.rawProviderKind === 'openai-compatible' && msg.rawAssistant && typeof msg.rawAssistant === 'object') {
          const raw = msg.rawAssistant as { reasoning_content?: string };
          if (typeof raw.reasoning_content === 'string') {
            entry.reasoning_content = raw.reasoning_content;
          }
        }
        if (hasCalls) {
          entry.tool_calls = msg.toolCalls!.map((tc) => ({
            id: mapId(tc.id),
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args),
            },
          }));
        }
        messages.push(entry);
      } else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
        // CRITICAL: emit ALL role:'tool' messages contiguously BEFORE any user image messages.
        const deferredImages: Array<{ mime: string; base64: string; name: string }> = [];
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
          const detail =
            latest.name === 'zoom_region'
              ? 'high'
              : req.modelSpeed === 'fastest'
                ? 'low'
                : 'auto';
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: `Updated screen after ${latest.name}:` },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${latest.mime};base64,${latest.base64}`,
                  detail,
                },
              },
            ],
          });
        }
      }
    }

    const cacheKey = `${this.profile.baseUrl.replace(/\/+$/, '').toLowerCase()}::${model.toLowerCase()}`;
    const compat = getParamCompat(cacheKey);
    const useModernTokens = compat.preferCompletionTokens || usesModernCompletionTokens(this.profile.baseUrl, model);
    const reasoning = isReasoningModel(model);
    const maxBudget = reasoning
      ? Math.max(8192, speedProfile.maxTokens * 2)
      : Math.max(4096, speedProfile.maxTokens);

    const body: Record<string, unknown> = {
      model,
      messages,
    };

    if (useModernTokens && !compat.avoidCompletionTokens) {
      body.max_completion_tokens = maxBudget;
    } else if (!compat.avoidMaxTokens) {
      body.max_tokens = maxBudget;
    }

    if (reasoning) {
      if (!compat.avoidReasoningEffort) {
        body.reasoning_effort = speedProfile.reasoningEffort;
      }
    } else {
      if (!compat.avoidTemperature) {
        body.temperature = 0;
      }
      if (
        req.modelSpeed === 'fastest' &&
        !compat.avoidThinking &&
        /deepseek|qwen|ollama|11434/i.test(`${this.profile.baseUrl} ${model}`)
      ) {
        body.thinking = { type: 'disabled' };
      }
    }

    if (req.tools.length > 0) {
      body.tools = toOpenAITools(req.tools);
      if (!compat.avoidToolChoice) {
        body.tool_choice = 'auto';
      }
    }

    const wantStream = Boolean(req.onTextDelta);
    if (wantStream) {
      body.stream = true;
    }

    const url = joinUrl(this.profile.baseUrl, '/chat/completions');
    const timeout = combineAbortWithTimeout(req.signal, resolveRequestTimeoutMs(this.profile));

    try {
      let res = await providerFetch(url, {
        method: 'POST',
        headers: buildHeaders(this.profile),
        body: JSON.stringify(body),
        signal: timeout.signal,
      });

      // Automatic compatibility retry + per-model caching so unsupported params
      // never cause a wasted double round-trip on subsequent turns.
      if (res.status === 400) {
        const errBody = await res.text().catch(() => '');
        let patched = false;
        if (/max_tokens/i.test(errBody) && 'max_tokens' in body) {
          body.max_completion_tokens = body.max_tokens;
          delete body.max_tokens;
          compat.preferCompletionTokens = true;
          compat.avoidMaxTokens = true;
          patched = true;
        } else if (/max_completion_tokens/i.test(errBody) && 'max_completion_tokens' in body) {
          body.max_tokens = body.max_completion_tokens;
          delete body.max_completion_tokens;
          compat.avoidCompletionTokens = true;
          patched = true;
        }
        if (/temperature/i.test(errBody) && 'temperature' in body) {
          delete body.temperature;
          compat.avoidTemperature = true;
          patched = true;
        }
        if (/reasoning_effort/i.test(errBody) && 'reasoning_effort' in body) {
          delete body.reasoning_effort;
          compat.avoidReasoningEffort = true;
          patched = true;
        }
        if (/thinking/i.test(errBody) && 'thinking' in body) {
          delete body.thinking;
          compat.avoidThinking = true;
          patched = true;
        }
        if (/tool_choice/i.test(errBody) && 'tool_choice' in body) {
          delete body.tool_choice;
          compat.avoidToolChoice = true;
          patched = true;
        }
        if (/stream/i.test(errBody) && 'stream' in body) {
          delete body.stream;
          patched = true;
        }
        if (patched) {
          res = await providerFetch(url, {
            method: 'POST',
            headers: buildHeaders(this.profile),
            body: JSON.stringify(body),
            signal: timeout.signal,
          });
        } else {
          throw new Error(extractErrorMessage(errBody, res.status, res.statusText));
        }
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(extractErrorMessage(errText, res.status, res.statusText));
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (body.stream && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = '';
        let fullText = '';
        let fullReasoning = '';
        let finishReason = '';
        let usage: { inputTokens: number; outputTokens: number } | undefined;
        const partialCalls = new Map<number, { id: string; name: string; arguments: string }>();

        const handleSseLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') return;
          try {
            const chunk = JSON.parse(payload) as {
              choices?: Array<{
                finish_reason?: string | null;
                delta?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  tool_calls?: Array<{
                    index?: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            if (
              typeof chunk.usage?.prompt_tokens === 'number' &&
              typeof chunk.usage?.completion_tokens === 'number'
            ) {
              usage = {
                inputTokens: chunk.usage.prompt_tokens,
                outputTokens: chunk.usage.completion_tokens,
              };
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            const delta = choice?.delta;
            if (typeof delta?.content === 'string' && delta.content.length > 0) {
              fullText += delta.content;
              req.onTextDelta?.(delta.content);
            }
            if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
              fullReasoning += delta.reasoning_content;
            }
            for (const tc of delta?.tool_calls ?? []) {
              const idx = typeof tc.index === 'number' ? tc.index : partialCalls.size;
              const entry = partialCalls.get(idx) ?? { id: '', name: '', arguments: '' };
              if (tc.id) entry.id = tc.id;
              if (tc.function?.name) entry.name += tc.function.name;
              if (tc.function?.arguments) entry.arguments += tc.function.arguments;
              partialCalls.set(idx, entry);
            }
          } catch {
            // Skip malformed SSE frame
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split(/\r?\n/);
          sseBuf = lines.pop() ?? '';
          for (const l of lines) handleSseLine(l);
        }
        if (sseBuf.trim()) handleSseLine(sseBuf);

        const safeParseToolArgs = (rawArgs: string): Record<string, unknown> | null => {
          const trimmed = rawArgs.trim();
          if (!trimmed) return {};
          const candidates = [
            trimmed,
            trimmed.replace(/,\s*([}\]])/g, '$1'),
            `${trimmed.replace(/,\s*$/, '')}}`,
          ];
          for (const candidate of candidates) {
            try {
              const parsed = JSON.parse(candidate) as unknown;
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed as Record<string, unknown>;
              }
            } catch {
              // Try next repair candidate
            }
          }
          return null;
        };

        const toolCalls: ToolCall[] = [];
        const rawToolCalls: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> = [];
        for (const [, entry] of Array.from(partialCalls.entries()).sort((a, b) => a[0] - b[0])) {
          if (!entry.name) continue;
          const args = safeParseToolArgs(entry.arguments);
          if (!args) continue;
          const callId = entry.id || `tc_${Date.now()}_${toolCalls.length}`;
          toolCalls.push({ id: callId, name: entry.name, args });
          rawToolCalls.push({
            id: callId,
            type: 'function',
            function: { name: entry.name, arguments: JSON.stringify(args) },
          });
        }

        const rawAssistant: Record<string, unknown> = {
          role: 'assistant',
          content: fullText || null,
        };
        if (fullReasoning) rawAssistant.reasoning_content = fullReasoning;
        if (rawToolCalls.length > 0) rawAssistant.tool_calls = rawToolCalls;
        const truncated = finishReason === 'length' && toolCalls.length === 0;
        return { text: fullText.trim(), toolCalls, rawAssistant, usage, truncated };
      }

      const data = await parseJsonSafe<{
        choices?: Array<{
          finish_reason?: string;
          message?: {
            content?: string | Array<{ type?: string; text?: string }>;
            reasoning_content?: string;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
        };
      }>(res);

      const choice = data.choices?.[0];
      const choiceMsg = choice?.message;
      let text = '';
      if (typeof choiceMsg?.content === 'string') {
        text = choiceMsg.content;
      } else if (Array.isArray(choiceMsg?.content)) {
        text = choiceMsg.content.map((p) => p.text ?? '').join('');
      }
      if (text && req.onTextDelta) {
        req.onTextDelta(text);
      }

      const toolCalls: ToolCall[] = [];
      for (const tc of choiceMsg?.tool_calls ?? []) {
        const name = tc.function?.name;
        if (!name) continue;
        let args: Record<string, unknown> = {};
        if (typeof tc.function?.arguments === 'string' && tc.function.arguments.trim()) {
          const rawA = tc.function.arguments.trim();
          let parsedObj: Record<string, unknown> | null = null;
          for (const candidate of [rawA, rawA.replace(/,\s*([}\]])/g, '$1'), `${rawA.replace(/,\s*$/, '')}}`]) {
            try {
              const parsed = JSON.parse(candidate) as unknown;
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                parsedObj = parsed as Record<string, unknown>;
                break;
              }
            } catch {
              // Try next repair
            }
          }
          if (!parsedObj) continue;
          args = parsedObj;
        }
        toolCalls.push({
          id: tc.id || `tc_${Date.now()}_${toolCalls.length}`,
          name,
          args,
        });
      }

      const truncated = choice?.finish_reason === 'length' && toolCalls.length === 0;

      const usage =
        typeof data.usage?.prompt_tokens === 'number' && typeof data.usage?.completion_tokens === 'number'
          ? { inputTokens: data.usage.prompt_tokens, outputTokens: data.usage.completion_tokens }
          : undefined;

      return { text: text.trim(), toolCalls, rawAssistant: choiceMsg, usage, truncated };
    } finally {
      timeout.cleanup();
    }
  }
}

export async function testOpenAICompatible(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  if (!profile.apiKey?.trim() && !isLocalEndpoint(profile.baseUrl)) {
    return { ok: false, latencyMs: 0, message: 'Enter an API key first (not required for localhost).' };
  }
  try {
    const modelsUrl = joinUrl(profile.baseUrl, '/models');
    const res = await providerFetch(modelsUrl, {
      method: 'GET',
      headers: buildHeaders(profile),
      signal: AbortSignal.timeout(15000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        latencyMs,
        message: extractErrorMessage(text, res.status, res.statusText),
      };
    }
    const json = await parseJsonSafe<{
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string; model?: string }>;
    }>(res);
    const detectedModels = [
      ...(json.data ?? []).map((m) => m.id),
      ...(json.models ?? []).map((m) => m.name || m.model),
    ]
      .filter((id): id is string => Boolean(id))
      .sort((a, b) => a.localeCompare(b));

    const targetModel = profile.model.trim();
    const modelFound =
      !targetModel || detectedModels.length === 0
        ? undefined
        : detectedModels.includes(targetModel);

    let message = `Connected (${detectedModels.length} model${detectedModels.length === 1 ? '' : 's'} available).`;
    if (modelFound === false) {
      message = `Connected (${detectedModels.length} models), but "${targetModel}" was not found in the list — pick one below.`;
    }
    return { ok: true, latencyMs, message, detectedModels, modelFound };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
