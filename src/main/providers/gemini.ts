import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toGeminiFunctionDeclarations } from '../../shared/tools';
import type { ConnectionTestResult, ProviderProfile, ToolCall } from '../../shared/types';
import {
  combineAbortWithTimeout,
  extractErrorMessage,
  joinUrl,
  parseJsonSafe,
  pickModel,
  providerFetch,
  resolveRequestTimeoutMs,
  type AgentTurnRequest,
  type AgentTurnResponse,
  type TurnModelAdapter,
} from './base';

function normalizeGeminiRestBase(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (/\/v1(alpha|beta)?$/i.test(clean)) return clean;
  return `${clean}/v1beta`;
}

function buildGeminiHeaders(profile: ProviderProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(profile.headers ?? {}),
  };
  const key = profile.apiKey?.trim();
  if (key && !Object.keys(headers).some((k) => k.toLowerCase() === 'x-goog-api-key')) {
    headers['x-goog-api-key'] = key;
  }
  return headers;
}

export class GeminiAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    if (!this.profile.apiKey?.trim()) {
      throw new Error(`Missing API key for "${this.profile.name}". Add it in Settings → Providers & APIs.`);
    }
    const model = pickModel(this.profile, req.modelSpeed);
    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];

    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
    const pushMerged = (role: 'user' | 'model', parts: Array<Record<string, unknown>>) => {
      if (parts.length === 0) return;
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push(...parts);
      } else {
        contents.push({ role, parts });
      }
    };

    for (const msg of req.messages) {
      if (msg.role === 'user') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.text?.trim()) parts.push({ text: msg.text });
        if (msg.image && this.profile.supportsVision) {
          parts.push({
            inlineData: { mimeType: msg.image.mimeType, data: msg.image.base64 },
          });
        }
        pushMerged('user', parts.length ? parts : [{ text: 'Continue.' }]);
      } else if (msg.role === 'assistant') {
        let parts: Array<Record<string, unknown>> = [];
        if (
          (msg.rawProviderKind === 'gemini' || msg.rawProviderKind === 'gemini-live') &&
          Array.isArray(msg.rawAssistant) &&
          msg.rawAssistant.length > 0
        ) {
          // Preserves thoughtSignature and functionCall.id required by Gemini 3/4 tool continuations.
          parts = msg.rawAssistant as Array<Record<string, unknown>>;
        } else {
          if (msg.text?.trim()) parts.push({ text: msg.text });
          for (const tc of msg.toolCalls ?? []) {
            parts.push({ functionCall: { name: tc.name, args: tc.args, id: tc.id } });
          }
        }
        pushMerged('model', parts);
      } else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        for (const tr of msg.toolResults) {
          parts.push({
            functionResponse: {
              id: tr.toolCallId,
              name: tr.name,
              response: { ok: tr.ok, output: tr.output || (tr.ok ? 'OK' : 'Error') },
            },
          });
          if (tr.imageBase64 && this.profile.supportsVision) {
            parts.push({
              inlineData: { mimeType: tr.imageMime ?? 'image/jpeg', data: tr.imageBase64 },
            });
          }
        }
        pushMerged('user', parts);
      }
    }

    const base = normalizeGeminiRestBase(this.profile.baseUrl);
    const url = joinUrl(base, `/models/${encodeURIComponent(model)}:generateContent`);
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: req.modelSpeed === 'fastest'
        ? Math.max(2048, speedProfile.maxTokens)
        : Math.max(4096, speedProfile.maxTokens),
      temperature: 0.1,
    };
    if (/gemini-2\.5|gemini-2\./i.test(model) && req.modelSpeed === 'fastest') {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (/gemini-(3|4)/i.test(model)) {
      generationConfig.thinkingConfig = {
        thinkingLevel: req.modelSpeed === 'fastest' ? 'LOW' : 'LOW',
      };
    }

    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: req.systemPrompt }] },
      contents,
      generationConfig,
    };
    if (req.tools.length > 0) {
      body.tools = [{ functionDeclarations: toGeminiFunctionDeclarations(req.tools) }];
    }

    const timeout = combineAbortWithTimeout(req.signal, resolveRequestTimeoutMs(this.profile));
    try {
      const res = await providerFetch(url, {
        method: 'POST',
        headers: buildGeminiHeaders(this.profile),
        body: JSON.stringify(body),
        signal: timeout.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(extractErrorMessage(errText, res.status, res.statusText));
      }

      const data = await parseJsonSafe<{
        promptFeedback?: { blockReason?: string };
        candidates?: Array<{
          finishReason?: string;
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
        };
      }>(res);

      if (data.promptFeedback?.blockReason) {
        throw new Error(`Gemini blocked the prompt: ${data.promptFeedback.blockReason}`);
      }

      const cand = data.candidates?.[0];
      const parts = cand?.content?.parts ?? [];
      const textParts: string[] = [];
      const toolCalls: ToolCall[] = [];
      for (const p of parts) {
        if (p.text && !p.thought) textParts.push(p.text);
        if (p.functionCall?.name) {
          toolCalls.push({
            id: p.functionCall.id || `tc_${Date.now()}_${toolCalls.length}`,
            name: p.functionCall.name,
            args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
          });
        }
      }

      let text = textParts.join('\n').trim();
      const truncated = cand?.finishReason === 'MAX_TOKENS' && toolCalls.length === 0;
      if (!text && toolCalls.length === 0 && cand?.finishReason === 'MALFORMED_FUNCTION_CALL') {
        text = 'Gemini returned a malformed tool call. Please rephrase or retry.';
      }

      const usage =
        typeof data.usageMetadata?.promptTokenCount === 'number' &&
        typeof data.usageMetadata?.candidatesTokenCount === 'number'
          ? {
              inputTokens: data.usageMetadata.promptTokenCount,
              outputTokens: data.usageMetadata.candidatesTokenCount,
            }
          : undefined;

      return { text, toolCalls, rawAssistant: parts, usage, truncated };
    } finally {
      timeout.cleanup();
    }
  }
}

export async function testGemini(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  if (!profile.apiKey?.trim()) {
    return { ok: false, latencyMs: 0, message: 'Enter a Gemini API key first.' };
  }
  try {
    const base = normalizeGeminiRestBase(profile.baseUrl);
    const res = await providerFetch(joinUrl(base, '/models?pageSize=200'), {
      headers: buildGeminiHeaders(profile),
      signal: AbortSignal.timeout(15000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, latencyMs, message: extractErrorMessage(txt, res.status, res.statusText) };
    }
    const json = await parseJsonSafe<{
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    }>(res);
    const detectedModels = (json.models ?? [])
      .filter((m) => {
        const methods = m.supportedGenerationMethods ?? [];
        if (methods.length === 0) return true;
        if (profile.kind === 'gemini-live') {
          return methods.some((x) => /bidi/i.test(x)) || /live/i.test(m.name ?? '');
        }
        return methods.includes('generateContent');
      })
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    const targetModel = profile.model.trim();
    const modelFound = !targetModel || detectedModels.length === 0 ? undefined : detectedModels.includes(targetModel);
    return {
      ok: true,
      latencyMs,
      message:
        modelFound === false
          ? `Connected (${detectedModels.length} models), but "${targetModel}" was not found — pick one below.`
          : `Connected to Gemini (${detectedModels.length} compatible models).`,
      detectedModels,
      modelFound,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
