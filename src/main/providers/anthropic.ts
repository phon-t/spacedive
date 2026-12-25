import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toAnthropicTools } from '../../shared/tools';
import type { ConnectionTestResult, ProviderProfile, ToolCall } from '../../shared/types';
import { joinUrl, pickModel, type AgentTurnRequest, type AgentTurnResponse, type TurnModelAdapter } from './base';

export class AnthropicAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const model = pickModel(this.profile, req.modelSpeed);
    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];

    const messages: Array<Record<string, unknown>> = [];

    for (const msg of req.messages) {
      if (msg.role === 'user') {
        const blocks: Array<Record<string, unknown>> = [];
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
        if (msg.text) blocks.push({ type: 'text', text: msg.text });
        messages.push({ role: 'user', content: blocks.length ? blocks : [{ type: 'text', text: 'Continue.' }] });
      } else if (msg.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (msg.text) blocks.push({ type: 'text', text: msg.text });
        for (const tc of msg.toolCalls ?? []) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.args,
          });
        }
        messages.push({ role: 'assistant', content: blocks });
      } else if (msg.role === 'tool' && msg.toolResults) {
        const blocks: Array<Record<string, unknown>> = msg.toolResults.map((tr) => {
          const inner: Array<Record<string, unknown>> = [{ type: 'text', text: tr.output }];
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
        messages.push({ role: 'user', content: blocks });
      }
    }

    const url = joinUrl(this.profile.baseUrl, '/messages');
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.profile.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        ...(this.profile.headers ?? {}),
      },
      body: JSON.stringify({
        model,
        system: req.systemPrompt,
        max_tokens: speedProfile.maxTokens,
        tools: toAnthropicTools(req.tools),
        messages,
      }),
      signal: req.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 320)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{
        type: 'text' | 'tool_use';
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
    };

    const textParts: string[] = [];
    const toolCalls: ToolCall[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text' && block.text) textParts.push(block.text);
      else if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id || `tc_${Date.now()}_${toolCalls.length}`,
          name: block.name,
          args: block.input ?? {},
        });
      }
    }

    return { text: textParts.join('\n').trim(), toolCalls, rawAssistant: data.content };
  }
}

export async function testAnthropic(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  if (!profile.apiKey.trim()) {
    return { ok: false, latencyMs: 0, message: 'Enter an Anthropic API key first.' };
  }
  try {
    const res = await fetch(joinUrl(profile.baseUrl, '/models'), {
      headers: {
        'x-api-key': profile.apiKey.trim(),
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, latencyMs, message: `HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const detectedModels = (json.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    return {
      ok: true,
      latencyMs,
      message: `Connected to Anthropic (${detectedModels.length} models).`,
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
