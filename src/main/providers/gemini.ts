import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toGeminiFunctionDeclarations } from '../../shared/tools';
import type { ConnectionTestResult, ProviderProfile, ToolCall } from '../../shared/types';
import { joinUrl, pickModel, type AgentTurnRequest, type AgentTurnResponse, type TurnModelAdapter } from './base';

export class GeminiAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const model = pickModel(this.profile, req.modelSpeed);
    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];

    const contents: Array<Record<string, unknown>> = [];

    for (const msg of req.messages) {
      if (msg.role === 'user') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.text) parts.push({ text: msg.text });
        if (msg.image && this.profile.supportsVision) {
          parts.push({
            inlineData: {
              mimeType: msg.image.mimeType,
              data: msg.image.base64,
            },
          });
        }
        contents.push({ role: 'user', parts });
      } else if (msg.role === 'assistant') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.text) parts.push({ text: msg.text });
        for (const tc of msg.toolCalls ?? []) {
          parts.push({ functionCall: { name: tc.name, args: tc.args } });
        }
        contents.push({ role: 'model', parts });
      } else if (msg.role === 'tool' && msg.toolResults) {
        const parts: Array<Record<string, unknown>> = [];
        for (const tr of msg.toolResults) {
          parts.push({
            functionResponse: {
              name: tr.name,
              response: { ok: tr.ok, output: tr.output },
            },
          });
          if (tr.imageBase64 && this.profile.supportsVision) {
            parts.push({
              inlineData: {
                mimeType: tr.imageMime ?? 'image/jpeg',
                data: tr.imageBase64,
              },
            });
          }
        }
        contents.push({ role: 'user', parts });
      }
    }

    const url = `${joinUrl(this.profile.baseUrl, `/models/${encodeURIComponent(model)}:generateContent`)}?key=${encodeURIComponent(this.profile.apiKey.trim())}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.profile.headers ?? {}),
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents,
        tools: [{ functionDeclarations: toGeminiFunctionDeclarations(req.tools) }],
        generationConfig: {
          maxOutputTokens: speedProfile.maxTokens,
          temperature: 0.2,
        },
      }),
      signal: req.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 320)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name?: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const textParts: string[] = [];
    const toolCalls: ToolCall[] = [];
    for (const p of parts) {
      if (p.text) textParts.push(p.text);
      if (p.functionCall?.name) {
        toolCalls.push({
          id: `tc_${Date.now()}_${toolCalls.length}`,
          name: p.functionCall.name,
          args: p.functionCall.args ?? {},
        });
      }
    }

    return { text: textParts.join('\n').trim(), toolCalls, rawAssistant: parts };
  }
}

export async function testGemini(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  if (!profile.apiKey.trim()) {
    return { ok: false, latencyMs: 0, message: 'Enter a Gemini API key first.' };
  }
  try {
    const base = profile.kind === 'gemini-live' ? joinUrl(profile.baseUrl, '/v1beta') : profile.baseUrl;
    const res = await fetch(`${joinUrl(base, '/models')}?key=${encodeURIComponent(profile.apiKey.trim())}`, {
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, latencyMs, message: `HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const detectedModels = (json.models ?? [])
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .slice(0, 25);
    return {
      ok: true,
      latencyMs,
      message: `Connected to Gemini (${detectedModels.length} models).`,
      detectedModels,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
