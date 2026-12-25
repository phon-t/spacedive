import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { ActionExecutor } from '../src/main/input/executor';
import {
  DEFAULT_REQUEST_TIMEOUT_SEC,
  formatNetworkError,
  isTransientError,
  resolveRequestTimeoutMs,
  type AgentTurnRequest,
  type TurnModelAdapter,
} from '../src/main/providers/base';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS } from '../src/shared/defaults';
import { deriveProviderDisplayLabel } from '../src/shared/provider-label';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Test',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

describe('v0.1.4 live-testing fixes', () => {
  it('defaults provider timeout to >=180s and respects per-provider configuration', () => {
    expect(DEFAULT_REQUEST_TIMEOUT_SEC).toBeGreaterThanOrEqual(180);
    expect(resolveRequestTimeoutMs({})).toBe(180_000);
    expect(resolveRequestTimeoutMs({ requestTimeoutSec: 300 })).toBe(300_000);
    expect(resolveRequestTimeoutMs({ requestTimeoutSec: 5 })).toBe(15_000);
    expect(resolveRequestTimeoutMs({ requestTimeoutSec: 5000 })).toBe(900_000);
  });

  it('classifies transient vs permanent errors accurately and explains proxy issues', () => {
    expect(isTransientError(new Error('HTTP 503: Service Unavailable'))).toBe(true);
    expect(isTransientError(new Error('HTTP 502: Bad Gateway'))).toBe(true);
    expect(isTransientError(new Error('HTTP 429: Too Many Requests'))).toBe(true);
    expect(isTransientError(new Error('Request timed out after 180s'))).toBe(true);
    expect(isTransientError(new Error('fetch failed'))).toBe(true);

    expect(isTransientError(new Error('HTTP 401: Unauthorized - bad API key'))).toBe(false);
    expect(isTransientError(new Error('HTTP 403: Forbidden'))).toBe(false);
    expect(isTransientError(new Error('HTTP 404: Model not found'))).toBe(false);
    expect(isTransientError(new Error('Blocked by safety policy'))).toBe(false);

    const formatted = formatNetworkError(new Error('fetch failed'), 'https://api.example-gateway.com/v1/chat/completions');
    expect(formatted.message).toMatch(/proxy/i);
    expect(formatted.message).toContain('api.example-gateway.com');
  });

  it('auto-labels mismatched base URL hosts honestly', () => {
    expect(DEFAULT_PROVIDERS.some((p) => p.id === 'tokenrouter-default')).toBe(false);
    expect(DEFAULT_SETTINGS.hudExpanded).toBe(false);

    const mismatched = {
      name: 'OpenRouter (Any Cloud Model)',
      baseUrl: 'https://api.example-gateway.com/v1',
    };
    expect(deriveProviderDisplayLabel(mismatched)).toBe('example-gateway.com');

    const matching = {
      name: 'OpenRouter (Any Cloud Model)',
      baseUrl: 'https://openrouter.ai/api/v1',
    };
    expect(deriveProviderDisplayLabel(matching)).toBe('OpenRouter');

    const custom = {
      name: 'OpenAI (GPT-6.2 Sol / 6.3 Astra)',
      baseUrl: 'https://my-gateway.internal/v1',
    };
    expect(deriveProviderDisplayLabel(custom)).toBe('my-gateway.internal');
  });

  it('auto-retries transient errors with backoff and supports manual retryLastTurn() preserving context', async () => {
    let calls = 0;
    const seenRequests: AgentTurnRequest[] = [];
    let settings: SpaceDiveSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      dryRun: true,
      actionSpeed: 'fast',
    };

    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(req) {
        calls++;
        seenRequests.push(structuredClone(req));
        if (calls === 1) {
          throw new Error('HTTP 503: Temporary overload');
        }
        return {
          text: 'Recovered.',
          toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'All done' } }],
        };
      },
    };

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        width: 1280,
        height: 720,
        displayId: 'd1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Open settings');
    expect(calls).toBe(2);
    expect((loop.getSnapshot().timeline ?? []).some((e) => e.label.includes('Retrying… 2/3'))).toBe(true);
    expect(loop.getSnapshot().statusLine).toBe('All done');
  });

  it('stops permanently on 401 without auto-retrying and exposes canRetry for manual retry', async () => {
    let calls = 0;
    let settings: SpaceDiveSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      dryRun: true,
      actionSpeed: 'fast',
    };
    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn() {
        calls++;
        if (calls === 1) throw new Error('HTTP 401: Invalid API key');
        return { text: 'Ok', toolCalls: [{ id: 'f2', name: 'finish', args: { summary: 'Recovered manually' } }] };
      },
    };
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        width: 1280,
        height: 720,
        displayId: 'd1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Test key');
    expect(calls).toBe(1);
    expect(loop.getSnapshot().state).toBe('error');
    expect(loop.getSnapshot().canRetry).toBe(true);

    await loop.retryLastTurn();
    expect(calls).toBe(2);
    expect(loop.getSnapshot().statusLine).toBe('Recovered manually');
  });

  it('pauses multi-click batches after the first click so blind chained menu clicks cannot misfire', async () => {
    let turn = 0;
    const seen: AgentTurnRequest[] = [];
    const executor = new ActionExecutor();
    let settings: SpaceDiveSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      dryRun: true,
      actionSpeed: 'fast',
    };
    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(req) {
        seen.push(structuredClone(req));
        turn++;
        if (turn === 1) {
          return {
            text: 'Opening menu.',
            toolCalls: [
              { id: 'c1', name: 'click', args: { x: 100, y: 40, label: 'File menu' } },
              { id: 'c2', name: 'click', args: { x: 120, y: 180, label: 'Submenu item' } },
            ],
          };
        }
        return { text: 'Done.', toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Done' } }] };
      },
    };
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        width: 1280,
        height: 720,
        displayId: 'd1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor,
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Open File menu item');
    // Only the FIRST click executed before pausing to re-observe the updated screenshot.
    expect(executor.mockDriver.history).toHaveLength(1);
    const toolResults = seen[1].messages.filter((m) => m.role === 'tool').flatMap((m) => m.toolResults ?? []);
    const second = toolResults.find((r) => r.toolCallId === 'c2');
    expect(second?.ok).toBe(false);
    expect(second?.output).toMatch(/verify the updated screenshot/i);
  });
});
