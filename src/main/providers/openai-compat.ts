import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toOpenAITools } from '../../shared/tools';
import type { ConnectionTestResult, ProviderProfile, ToolCall } from '../../shared/types';
import { joinUrl, pickModel, type AgentTurnRequest, type AgentTurnResponse, type TurnModelAdapter } from './base';

function buildHeaders(profile: ProviderProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(profile.headers ?? {}),
  };
  if (profile.apiKey?.trim()) {
    headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
  }
  return headers;
}

export class OpenAICompatibleAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const model = pickModel(this.profile, req.modelSpeed);
    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];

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
          messages.push({ role: 'user', content: msg.text ?? '' });
        }
      } else if (msg.role === 'assistant') {
        const entry: Record<string, unknown> = {
          role: 'assistant',
          content: msg.text || null,
        };
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          entry.tool_calls = msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args),
            },
          }));
        }
        messages.push(entry);
      } else if (msg.role === 'tool' && msg.toolResults) {
        for (const tr of msg.toolResults) {
          messages.push({
            role: 'tool',
            tool_call_id: tr.toolCallId,
            content: tr.output,
          });
          if (tr.imageBase64 && this.profile.supportsVision) {
            messages.push({
              role: 'user',
              content: [
                { type: 'text', text: 'Updated screen after action:' },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${tr.imageMime ?? 'image/jpeg'};base64,${tr.imageBase64}`,
                    detail: req.modelSpeed === 'fastest' ? 'low' : 'auto',
                  },
                },
              ],
            });
          }
        }
      }
    }

    const body: Record<string, unknown> = {
      model,
      messages,
      tools: toOpenAITools(req.tools),
      tool_choice: 'auto',
      max_tokens: speedProfile.maxTokens,
      temperature: 0.2,
    };

    const url = joinUrl(this.profile.baseUrl, '/chat/completions');
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(this.profile),
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Provider HTTP ${res.status}: ${errText.slice(0, 320)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };

    const choiceMsg = data.choices?.[0]?.message;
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
          args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
        } catch {
          args = {};
        }
      }
      toolCalls.push({
        id: tc.id || `tc_${Date.now()}_${toolCalls.length}`,
        name,
        args,
      });
    }

    return { text: text.trim(), toolCalls, rawAssistant: choiceMsg };
  }
}

export async function testOpenAICompatible(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const modelsUrl = joinUrl(profile.baseUrl, '/models');
    const res = await fetch(modelsUrl, {
      method: 'GET',
      headers: buildHeaders(profile),
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status}: ${text.slice(0, 180) || res.statusText}`,
      };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const detectedModels = (json.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id))
      .slice(0, 25);
    return {
      ok: true,
      latencyMs,
      message: `Connected (${detectedModels.length} model${detectedModels.length === 1 ? '' : 's'} listed).`,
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
