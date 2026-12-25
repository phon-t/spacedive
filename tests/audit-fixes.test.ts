import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { normToDisplayPx } from '../src/main/input/types';
import type { AgentTurnRequest, AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { testGemini } from '../src/main/providers/gemini';
import { OpenAICompatibleAdapter } from '../src/main/providers/openai-compat';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk, extractAskBeforePhrases } from '../src/shared/safety';
import { getToolsForMode } from '../src/shared/tools';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const DISPLAY: DisplayInfo = {
  id: 'primary',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 2,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

describe('audit regression fixes', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    while (tempDirs.length) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('keeps role:tool messages contiguous before deferred images and uses max_completion_tokens on gpt-6.2-sol', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done', tool_calls: [] } }] }),
        { status: 200 },
      );
    });

    const profile = {
      ...DEFAULT_PROVIDERS.find((p) => p.id === 'openai-compat-default')!,
      apiKey: 'sk-test-123',
      model: 'gpt-6.2-sol',
    };
    const adapter = new OpenAICompatibleAdapter(profile);
    await adapter.runTurn({
      systemPrompt: 'sys',
      messages: [
        { role: 'user', text: 'Go' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [
            { id: 'c1', name: 'click', args: { x: 100, y: 100, label: 'A' } },
            { id: 'c2', name: 'screenshot', args: {} },
          ],
        },
        {
          role: 'tool',
          toolResults: [
            { toolCallId: 'c1', name: 'click', ok: true, output: 'Clicked A' },
            {
              toolCallId: 'c2',
              name: 'screenshot',
              ok: true,
              output: 'Captured frame',
              imageBase64: 'YWJj',
              imageMime: 'image/jpeg',
            },
          ],
        },
      ],
      tools: getToolsForMode('act'),
      modelSpeed: 'default',
      signal: new AbortController().signal,
    });

    expect(capturedBody).toBeDefined();
    expect(capturedBody!.max_completion_tokens).toBeTypeOf('number');
    expect(capturedBody!.max_tokens).toBeUndefined();
    expect(capturedBody!.temperature).toBeUndefined();

    const roles = (capturedBody!.messages as Array<{ role: string }>).map((m) => m.role);
    expect(roles).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'user']);
  });

  it('avoids double /v1beta in testGemini and sends x-goog-api-key header', async () => {
    let seenUrl = '';
    let seenHeader: string | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrl = String(input);
      seenHeader = new Headers(init?.headers).get('x-goog-api-key');
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-4-hydrogen',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200 },
      );
    });

    const profile = {
      ...DEFAULT_PROVIDERS.find((p) => p.id === 'gemini-rest')!,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIza-secret',
    };
    const res = await testGemini(profile);
    expect(res.ok).toBe(true);
    expect(res.modelFound).toBe(true);
    expect(seenUrl).not.toContain('/v1beta/v1beta');
    expect(seenUrl).not.toContain('key=');
    expect(seenHeader).toBe('AIza-secret');
  });

  it('hardens safety classifier: comma-separated rules, git checkout allowed, meta+return & Delete flagged', () => {
    const phrases = extractAskBeforePhrases(DEFAULT_SETTINGS.customInstructions);
    expect(phrases.some((p) => p.includes('deleting files'))).toBe(true);
    expect(phrases.some((p) => p.includes('sending messages'))).toBe(true);
    expect(phrases.some((p) => p.includes('export'))).toBe(true);

    const gitCheckout = assessToolCallRisk(
      { id: '1', name: 'type_text', args: { text: 'git checkout -b fix/ui' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(gitCheckout.requiresConfirm).toBe(false);

    const metaReturn = assessToolCallRisk(
      { id: '2', name: 'hotkey', args: { keys: ['meta', 'return'] } },
      DEFAULT_SETTINGS.safety,
    );
    expect(metaReturn.requiresConfirm).toBe(true);
    expect(metaReturn.category).toBe('send_message');

    const delKey = assessToolCallRisk(
      { id: '3', name: 'press_key', args: { key: 'Delete' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(delKey.requiresConfirm).toBe(true);
    expect(delKey.category).toBe('destructive_file');
  });

  it('merges newly added default providers and keeps env-var API keys ephemeral', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spacedive-store-'));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, 'spacedive-config.json'),
      JSON.stringify({
        settings: {
          activeProviderId: 'openai-compat-default',
          providers: [
            {
              ...DEFAULT_PROVIDERS[0],
              apiKey: 'sk-saved-by-user',
            },
          ],
        },
        memory: [],
      }),
      'utf8',
    );

    vi.stubEnv('GROQ_API_KEY', 'gsk-ephemeral-env');
    const store = new SpaceDiveStore(dir);
    const loaded = store.getSettings();

    expect(loaded.providers.find((p) => p.id === 'openai-compat-default')?.apiKey).toBe('sk-saved-by-user');
    const groq = loaded.providers.find((p) => p.id === 'groq-fast');
    expect(groq?.apiKey).toBe('gsk-ephemeral-env');
    expect(groq?.apiKeyFromEnv).toBe(true);

    // Updating settings must NOT persist the env-sourced key to disk.
    store.updateSettings({ providers: loaded.providers, replyMode: 'voice' });
    const persisted = readFileSync(join(dir, 'spacedive-config.json'), 'utf8');
    expect(persisted).not.toContain('gsk-ephemeral-env');
    expect(persisted).toContain('sk-saved-by-user');
  });

  it('closes out unexecuted tool calls with synthetic results on denial and toggles replyMode', async () => {
    const seenRequests: AgentTurnRequest[] = [];
    let settings: SpaceDiveSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      dryRun: true,
      actionSpeed: 'fast',
    };
    const responses: AgentTurnResponse[] = [
      {
        text: 'Will delete and then finish.',
        toolCalls: [
          { id: 'del1', name: 'click', args: { x: 400, y: 400, label: 'Delete permanently' } },
          { id: 'after1', name: 'click', args: { x: 600, y: 400, label: 'Confirm cleanup' } },
        ],
      },
      {
        text: 'Acknowledged denial.',
        toolCalls: [{ id: 'done1', name: 'finish', args: { summary: 'Stopped safely' } }],
      },
    ];
    let turn = 0;
    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(req) {
        seenRequests.push(structuredClone(req));
        return responses[turn++] ?? { text: '', toolCalls: [] };
      },
    };
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (patch) => {
        settings = { ...settings, ...patch };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        width: 1280,
        height: 720,
        displayId: DISPLAY.id,
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    loop.setReplyMode('voice');
    expect(loop.getSnapshot().replyMode).toBe('voice');
    expect(settings.replyMode).toBe('voice');

    const runPromise = loop.sendUserText('Delete old files');
    await new Promise((r) => setTimeout(r, 40));
    const pending = loop.getSnapshot().pendingConfirmation;
    expect(pending).toBeDefined();
    loop.resolveConfirmation(pending!.id, 'deny');
    await runPromise;

    // Follow-up turn must include closed-out results for both del1 and after1 so providers never reject orphaned tool_calls.
    await loop.sendUserText('Continue safely');

    const toolMsgs = seenRequests[1]?.messages.filter((m) => m.role === 'tool') ?? [];
    const results = toolMsgs.flatMap((m) => m.toolResults ?? []);
    expect(results.map((r) => r.toolCallId)).toContain('del1');
    expect(results.map((r) => r.toolCallId)).toContain('after1');
    expect(results.find((r) => r.toolCallId === 'after1')?.ok).toBe(false);
  });

  it('clamps normToDisplayPx strictly within display bounds and resists false mouse-takeover jitter', () => {
    const corner = normToDisplayPx(1, 1, DISPLAY);
    expect(corner).toEqual({ x: 1919, y: 1079 });

    const takeovers: number[] = [];
    let physical = { x: 500, y: 500 };
    const executor = new ActionExecutor({
      getPhysicalCursor: () => physical,
      onHumanTakeover: (d) => takeovers.push(d),
    });

    // Simulate freshly placed cursor baseline inside 400ms settle grace window.
    (executor as unknown as { lastPlacedPx: { x: number; y: number }; lastPlacedAt: number }).lastPlacedPx = {
      x: 500,
      y: 500,
    };
    (executor as unknown as { lastPlacedAt: number }).lastPlacedAt = Date.now();
    physical = { x: 590, y: 500 }; // 90px during grace window -> ignored
    expect((executor as unknown as { checkHumanTakeover: (t: number) => boolean }).checkHumanTakeover(72)).toBe(false);

    // After grace window: 1 jitter strike (90px) -> ignored; 2nd strike -> pauses
    (executor as unknown as { lastPlacedAt: number }).lastPlacedAt = Date.now() - 600;
    expect((executor as unknown as { checkHumanTakeover: (t: number) => boolean }).checkHumanTakeover(72)).toBe(false);
    expect((executor as unknown as { checkHumanTakeover: (t: number) => boolean }).checkHumanTakeover(72)).toBe(true);
    expect(takeovers).toHaveLength(1);
  });
});
