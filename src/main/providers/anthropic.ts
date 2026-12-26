import { MODEL_SPEED_PROFILES } from '../../shared/defaults';
import { toAnthropicTools } from '../../shared/tools';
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

function buildAnthropicHeaders(profile: ProviderProfile): Record<string, string> {
  const headers: Record<string, string> = {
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

export class AnthropicAdapter implements TurnModelAdapter {
  constructor(readonly profile: ProviderProfile) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const key = this.profile.apiKey?.trim();
    if (!key) {
      throw new Error(`Missing API key for "${this.profile.name}". Add it in Settings → Providers & APIs.`);
    }
    const model = pickModel(this.profile, req.modelSpeed);
    const speedProfile = MODEL_SPEED_PROFILES[req.modelSpeed];

    const messages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];

    const pushMerged = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>, toolResultsFirst = false) => {
      if (blocks.length === 0) return;
      const last = messages[messages.length - 1];
      if (last && last.role === role) {
        last.content = toolResultsFirst ? [...blocks, ...last.content] : [...last.content, ...blocks];
      } else {
        messages.push({ role, content: blocks });
      }
    };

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
        if (msg.text?.trim()) blocks.push({ type: 'text', text: msg.text });
        pushMerged('user', blocks.length ? blocks : [{ type: 'text', text: 'Continue.' }]);
      } else if (msg.role === 'assistant') {
        let blocks: Array<Record<string, unknown>> = [];
        if (
          msg.rawProviderKind === 'anthropic' &&
          Array.isArray(msg.rawAssistant) &&
          msg.rawAssistant.length > 0
        ) {
          // Replay verbatim thinking/redacted_thinking + tool_use blocks when continuing same family.
          blocks = (msg.rawAssistant as Array<Record<string, unknown>>).filter(
            (b) => b && typeof b === 'object' && 'type' in b,
          );
        } else {
          if (msg.text?.trim()) blocks.push({ type: 'text', text: msg.text });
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
      } else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
        const blocks: Array<Record<string, unknown>> = msg.toolResults.map((tr) => {
          const inner: Array<Record<string, unknown>> = [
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

    const tools: Array<Record<string, unknown>> =
      req.tools.length > 0 ? toAnthropicTools(req.tools).map((t) => ({ ...t })) : [];
    if (tools.length > 0) {
      tools[tools.length - 1] = {
        ...tools[tools.length - 1],
        cache_control: { type: 'ephemeral' },
      };
    }

    const body: Record<string, unknown> = {
      model,
      system: [
        {
          type: 'text',
          text: req.systemPrompt,
          cache_control: { type: 'ephemeral' },
        },
      ],
      max_tokens: Math.max(req.modelSpeed === 'fastest' ? 640 : 1024, speedProfile.maxTokens),
      temperature: 0,
      messages,
    };
    if (tools.length > 0) {
      body.tools = tools;
    }

    const url = joinUrl(this.profile.baseUrl, '/messages');
    const timeout = combineAbortWithTimeout(req.signal, resolveRequestTimeoutMs(this.profile));
    try {
      const res = await providerFetch(url, {
        method: 'POST',
        headers: buildAnthropicHeaders(this.profile),
        body: JSON.stringify(body),
        signal: timeout.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(extractErrorMessage(errText, res.status, res.statusText));
      }

      const data = await parseJsonSafe<{
        stop_reason?: string;
        content?: Array<{
          type: 'text' | 'tool_use' | 'thinking' | 'redacted_thinking';
          text?: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        }>;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
        };
      }>(res);

      const textParts: string[] = [];
      const toolCalls: ToolCall[] = [];
      for (const block of data.content ?? []) {
        if (block.type === 'text' && block.text) textParts.push(block.text);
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

      const usage =
        typeof data.usage?.input_tokens === 'number' && typeof data.usage?.output_tokens === 'number'
          ? { inputTokens: data.usage.input_tokens, outputTokens: data.usage.output_tokens }
          : undefined;

      return { text, toolCalls, rawAssistant: data.content, usage };
    } finally {
      timeout.cleanup();
    }
  }
}

export async function testAnthropic(profile: ProviderProfile): Promise<ConnectionTestResult> {
  const start = Date.now();
  if (!profile.apiKey?.trim()) {
    return { ok: false, latencyMs: 0, message: 'Enter an Anthropic API key first.' };
  }
  try {
    const res = await providerFetch(`${joinUrl(profile.baseUrl, '/models')}?limit=100`, {
      headers: buildAnthropicHeaders(profile),
      signal: AbortSignal.timeout(15000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, latencyMs, message: extractErrorMessage(txt, res.status, res.statusText) };
    }
    const json = await parseJsonSafe<{ data?: Array<{ id?: string }> }>(res);
    const detectedModels = (json.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    const targetModel = profile.model.trim();
    const modelFound = !targetModel ? undefined : detectedModels.includes(targetModel);
    return {
      ok: true,
      latencyMs,
      message:
        modelFound === false
          ? `Connected (${detectedModels.length} models), but "${targetModel}" was not found — pick one below.`
          : `Connected to Anthropic (${detectedModels.length} models).`,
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
