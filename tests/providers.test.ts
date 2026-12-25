import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicAdapter } from '../src/main/providers/anthropic';
import { GeminiAdapter } from '../src/main/providers/gemini';
import { OpenAICompatibleAdapter } from '../src/main/providers/openai-compat';
import { DEFAULT_PROVIDERS } from '../src/shared/defaults';
import { getToolsForMode } from '../src/shared/tools';

describe('provider adapters', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses OpenAI-compatible chat completion tool calls', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'Opening menu.',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'click',
                      arguments: JSON.stringify({ x: 120, y: 240, label: 'Menu' }),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const profile = { ...DEFAULT_PROVIDERS[0], apiKey: 'test-key' };
    const adapter = new OpenAICompatibleAdapter(profile);
    const res = await adapter.runTurn({
      systemPrompt: 'sys',
      messages: [{ role: 'user', text: 'Open menu' }],
      tools: getToolsForMode('act'),
      modelSpeed: 'fastest',
      signal: new AbortController().signal,
    });

    expect(res.text).toBe('Opening menu.');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].name).toBe('click');
    expect(res.toolCalls[0].args.x).toBe(120);
  });

  it('parses Anthropic Messages API tool_use blocks', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [
            { type: 'text', text: 'Highlighting layer button.' },
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'draw_circle',
              input: { x: 400, y: 500, radius: 50, label: 'Mask' },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const profile = { ...DEFAULT_PROVIDERS.find((p) => p.kind === 'anthropic')!, apiKey: 'sk-ant-test' };
    const adapter = new AnthropicAdapter(profile);
    const res = await adapter.runTurn({
      systemPrompt: 'sys',
      messages: [{ role: 'user', text: 'Show mask button' }],
      tools: getToolsForMode('teach'),
      modelSpeed: 'default',
      signal: new AbortController().signal,
    });

    expect(res.text).toBe('Highlighting layer button.');
    expect(res.toolCalls[0].name).toBe('draw_circle');
    expect(res.toolCalls[0].id).toBe('toolu_1');
  });

  it('parses Gemini generateContent functionCall parts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Pressing enter.' },
                  { functionCall: { name: 'press_key', args: { key: 'Enter' } } },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const profile = { ...DEFAULT_PROVIDERS.find((p) => p.kind === 'gemini')!, apiKey: 'gem-test' };
    const adapter = new GeminiAdapter(profile);
    const res = await adapter.runTurn({
      systemPrompt: 'sys',
      messages: [{ role: 'user', text: 'Confirm' }],
      tools: getToolsForMode('act'),
      modelSpeed: 'default',
      signal: new AbortController().signal,
    });

    expect(res.text).toBe('Pressing enter.');
    expect(res.toolCalls[0].name).toBe('press_key');
    expect(res.toolCalls[0].args.key).toBe('Enter');
  });
});
