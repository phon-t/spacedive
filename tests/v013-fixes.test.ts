import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { calculateTurnCost, type AgentTurnRequest, type TurnModelAdapter } from '../src/main/providers/base';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS } from '../src/shared/defaults';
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

describe('v0.1.3 live-testing fixes', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('disables mouse-movement takeover by default to prevent false pauses', () => {
    expect(DEFAULT_SETTINGS.safety.humanInputPriority).toBe(false);
  });

  it('calculates real token costs, $0 for free/local models, and unknown for unpriced BYOK models', () => {
    const ollama = DEFAULT_PROVIDERS.find((p) => p.id === 'ollama-local')!;
    expect(calculateTurnCost(ollama, 'qwen3.8:27b', { inputTokens: 2000, outputTokens: 500 })).toEqual({
      costUsd: 0,
      known: true,
      isFree: true,
    });

    const openRouterFree = {
      ...DEFAULT_PROVIDERS.find((p) => p.id === 'openrouter-default')!,
      inputPricePer1M: undefined,
      outputPricePer1M: undefined,
    };
    expect(
      calculateTurnCost(openRouterFree, 'deepseek/deepseek-v4.1-flash:free', {
        inputTokens: 1000,
        outputTokens: 500,
      }),
    ).toEqual({ costUsd: 0, known: true, isFree: true });

    const unpricedCustom = {
      ...DEFAULT_PROVIDERS[0],
      baseUrl: 'https://api.example.com/v1',
      inputPricePer1M: undefined,
      outputPricePer1M: undefined,
    };
    expect(
      calculateTurnCost(unpricedCustom, 'custom-model-v1', { inputTokens: 1000, outputTokens: 500 }),
    ).toEqual({ costUsd: 0, known: false, isFree: false });

    const priced = {
      ...unpricedCustom,
      inputPricePer1M: 2.0,
      outputPricePer1M: 10.0,
    };
    const calc = calculateTurnCost(priced, 'custom-model-v1', {
      inputTokens: 1_000_000,
      outputTokens: 200_000,
    });
    expect(calc.known).toBe(true);
    expect(calc.isFree).toBe(false);
    expect(calc.costUsd).toBeCloseTo(4.0, 6);
  });

  it('persists session/timeline/steps across restarts without carrying LLM context, and supports newSession()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spacedive-sess-'));
    dirs.push(dir);
    const store = new SpaceDiveStore(dir);
    let settings: SpaceDiveSettings = {
      ...store.getSettings(),
      dryRun: true,
      actionSpeed: 'fast',
    };

    const requests: AgentTurnRequest[] = [];
    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(req) {
        requests.push(structuredClone(req));
        return {
          text: 'Completed.',
          toolCalls: [{ id: `f_${requests.length}`, name: 'finish', args: { summary: 'Done' } }],
          usage: { inputTokens: 500, outputTokens: 100 },
        };
      },
    };

    const loop1 = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => store.getMemory(),
      loadSession: () => store.loadSession(),
      saveSession: (s) => store.saveSession(s),
      clearSession: () => store.clearSession(),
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

    await loop1.sendUserText('First task');
    // Wait for debounced saveSession (250ms).
    await new Promise((r) => setTimeout(r, 320));

    // Simulate app restart with a fresh AgentLoop reading the same store.
    const loop2 = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => store.getMemory(),
      loadSession: () => store.loadSession(),
      saveSession: (s) => store.saveSession(s),
      clearSession: () => store.clearSession(),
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

    const restored = loop2.getSnapshot();
    expect(restored.stepCount).toBeGreaterThanOrEqual(1);
    expect(restored.transcript.length).toBeGreaterThan(0);
    expect((restored.timeline ?? []).length).toBeGreaterThan(0);

    // Sending a second task must start with fresh LLM messages (no context bleed!).
    await loop2.sendUserText('Brand new task');
    expect(requests[1].messages).toHaveLength(1);
    expect(requests[1].messages[0].text).toBe('Brand new task');

    // newSession() wipes everything cleanly.
    loop2.newSession();
    const cleared = loop2.getSnapshot();
    expect(cleared.stepCount).toBe(0);
    expect(cleared.transcript).toHaveLength(0);
    expect(cleared.timeline ?? []).toHaveLength(0);
  });

  it('defaults supportsVision to true when loading older custom providers missing the field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spacedive-vis-'));
    dirs.push(dir);
    const store = new SpaceDiveStore(dir);
    const s = store.getSettings();
    const updated = store.updateSettings({
      providers: [
        ...s.providers,
        {
          id: 'custom-no-vis',
          name: 'Custom API',
          kind: 'openai-compatible',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'k',
          model: 'm',
          supportsRealtimeVoice: false,
        } as SpaceDiveSettings['providers'][number],
      ],
    });
    const reloaded = new SpaceDiveStore(dir).getSettings();
    expect(updated.providers.some((p) => p.id === 'custom-no-vis')).toBe(true);
    expect(reloaded.providers.find((p) => p.id === 'custom-no-vis')?.supportsVision).toBe(true);
  });

  it('marks cursor updates as simulated in dry-run mode', async () => {
    const updates: Array<{ simulated?: boolean; label?: string }> = [];
    const executor = new ActionExecutor({
      onCursorUpdate: (u) => updates.push({ simulated: u.simulated, label: u.label }),
    });
    const res = await executor.run(
      { type: 'click', x: 0.5, y: 0.5, label: 'Export' },
      TEST_DISPLAY,
      {
        speed: 'fast',
        driverMode: 'mock',
        dryRun: true,
        humanInputPriority: false,
        signal: new AbortController().signal,
      },
    );
    expect(res.driverUsed).toBe('mock-simulator');
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.every((u) => u.simulated === true)).toBe(true);
    expect(updates.some((u) => (u.label ?? '').includes('Simulated'))).toBe(true);
  });
});
