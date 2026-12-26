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
    const maxBudget = reasoning ? Math.max(1600, speedProfile.maxTokens * 2) : speedProfile.maxTokens;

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

      const toolCalls: ToolCall[] = [];
      for (const tc of choiceMsg?.tool_calls ?? []) {
        const name = tc.function?.name;
        if (!name) continue;
        let args: Record<string, unknown> = {};
        if (typeof tc.function?.arguments === 'string' && tc.function.arguments.trim()) {
          try {
            const parsed = JSON.parse(tc.function.arguments) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              args = parsed as Record<string, unknown>;
            } else {
              throw new Error('Arguments must be a JSON object');
            }
          } catch {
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

      const usage =
        typeof data.usage?.prompt_tokens === 'number' && typeof data.usage?.completion_tokens === 'number'
          ? { inputTokens: data.usage.prompt_tokens, outputTokens: data.usage.completion_tokens }
          : undefined;

      return { text: text.trim(), toolCalls, rawAssistant: choiceMsg, usage };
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
