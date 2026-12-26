import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LoopGuard } from '../src/main/agent/loop-guard';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { clampScrollPx } from '../src/main/input/linux';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { parseComputerAction } from '../src/shared/tools';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: '1',
  label: 'Primary',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

describe('v0.1.14 hard-test fixes', () => {
  it('clamps right-edge scroll coords safely inside margins', () => {
    const rightEdge = clampScrollPx(1279, 719, TEST_DISPLAY);
    expect(rightEdge.x).toBeLessThan(1279);
    expect(rightEdge.x).toBe(1247);
    expect(rightEdge.y).toBe(687);

    const topLeft = clampScrollPx(0, 0, TEST_DISPLAY);
    expect(topLeft.x).toBe(32);
    expect(topLeft.y).toBe(32);
  });

  it('parses drag x2/y2 and toX/toY aliases so diagonal strokes never flatten to y=500', () => {
    const d1 = parseComputerAction({
      id: 'd1',
      name: 'drag',
      args: { x: 300, y: 400, x2: 450, y2: 200 },
    });
    expect(d1?.endX).toBeCloseTo(0.45, 3);
    expect(d1?.endY).toBeCloseTo(0.2, 3);

    const d2 = parseComputerAction({
      id: 'd2',
      name: 'drag',
      args: { x: 450, y: 200, toX: 600, toY: 400 },
    });
    expect(d2?.endX).toBeCloseTo(0.6, 3);
    expect(d2?.endY).toBeCloseTo(0.4, 3);
  });

  it('feeds scroll/action driver failure back to model instead of halting the whole task', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    const executor = new ActionExecutor({});
    const runSpy = vi
      .spyOn(executor, 'run')
      .mockRejectedValueOnce(new Error('xdotool failed at right edge x=1100'))
      .mockResolvedValue({ driverUsed: 'mock-simulator', supersededByHuman: false });

    const seenToolOutputs: string[] = [];
    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor,
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async (req) => {
          turn++;
          for (const m of req.messages) {
            if (m.role === 'tool' && m.toolResults) {
              for (const tr of m.toolResults) seenToolOutputs.push(tr.output);
            }
          }
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [{ id: 's1', name: 'scroll', args: { x: 950, y: 500, dy: 5 } }],
            };
          }
          if (turn === 2) {
            return {
              text: '',
              toolCalls: [{ id: 'k1', name: 'press_key', args: { key: 'Page_Down' } }],
            };
          }
          return { text: 'Recovered via Page_Down.', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('scroll down in chat');
    expect(loop.getSnapshot().state).not.toBe('error');
    expect(seenToolOutputs.some((o) => o.includes('xdotool failed') && o.includes('Page_Down'))).toBe(true);
    expect(runSpy).toHaveBeenCalledTimes(2);
  });

  it('migrates humanInputPriority off and confirmTimeoutSec to 0 once while preserving later user changes', () => {
    expect(DEFAULT_SETTINGS.safety.humanInputPriority).toBe(false);
    expect(DEFAULT_SETTINGS.safety.confirmTimeoutSec).toBe(0);

    const dir = mkdtempSync(join(tmpdir(), 'sd-v0114-'));
    try {
      writeFileSync(
        join(dir, 'spacedive-config.json'),
        JSON.stringify({
          settings: {
            safety: {
              confirmHighRisk: true,
              confirmTimeoutSec: 30,
              humanInputPriority: true,
              customConfirmKeywords: [],
              sessionAllowedCategories: [],
            },
          },
          memory: [],
        }),
        'utf8',
      );
      const s1 = new SpaceDiveStore(dir);
      expect(s1.getSettings().safety.humanInputPriority).toBe(false);
      expect(s1.getSettings().safety.confirmTimeoutSec).toBe(0);

      // Explicit later toggle persists across reload.
      s1.updateSettings({
        safety: { ...s1.getSettings().safety, confirmTimeoutSec: 45 },
      });
      const s2 = new SpaceDiveStore(dir);
      expect(s2.getSettings().safety.confirmTimeoutSec).toBe(45);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tracks step limits per task, resets on new task and /new, and supports extendTaskSteps(+25)', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    settings.usage.maxStepsPerTask = 2;
    let turn = 0;

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn <= 3) {
            return { text: '', toolCalls: [{ id: `k_${turn}`, name: 'press_key', args: { key: 'a' } }] };
          }
          return { text: 'Finished task.', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('Task 1');
    const atCap = loop.getSnapshot();
    expect(atCap.taskCapReached).toBe(true);
    expect(atCap.canResume).toBe(true);
    expect(atCap.taskStepCount).toBe(2);

    // Extending adds +25 and resumes immediately without wedging.
    await loop.extendTaskSteps(25);
    expect(loop.getSnapshot().taskCapReached).toBe(false);
    expect(loop.getSnapshot().taskStepLimit).toBe(27);

    // Starting a new task resets taskStepCount back to 0 even without /new.
    turn = 10;
    await loop.sendUserText('Task 2');
    expect(loop.getSnapshot().taskStepCount).toBe(0);
    expect(loop.getSnapshot().taskStepLimit).toBe(2);

    // /new also clears everything cleanly.
    loop.newSession();
    expect(loop.getSnapshot().stepCount).toBe(0);
    expect(loop.getSnapshot().taskStepCount).toBe(0);
  });

  it('recovers cleanly after mouse-takeover pause when user sends a new prompt or clicks Resume', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    const executor = new ActionExecutor({});
    vi.spyOn(executor, 'run')
      .mockResolvedValueOnce({ driverUsed: 'linux-xdotool', supersededByHuman: true })
      .mockResolvedValue({ driverUsed: 'mock-simulator', supersededByHuman: false });

    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor,
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return { text: '', toolCalls: [{ id: 'c1', name: 'click', args: { x: 400, y: 400 } }] };
          }
          return { text: 'Back on track.', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('Click center');
    expect(loop.getSnapshot().state).toBe('paused');
    expect(loop.getSnapshot().canResume).toBe(true);

    await loop.resumeSession();
    expect(loop.getSnapshot().transcript.some((t) => t.text.includes('Back on track'))).toBe(true);
  });

  it('emits clear message and sets canResume after safety Deny instead of stalling silently', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.safety.confirmTimeoutSec = 0;
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => ({
          text: '',
          toolCalls: [{ id: 'del1', name: 'press_key', args: { key: 'Delete' } }],
        }),
      }),
    });

    const p = loop.sendUserText('erase line');
    await vi.waitFor(() => {
      expect(loop.getSnapshot().state).toBe('awaiting_confirm');
    });
    expect(loop.getSnapshot().pendingConfirmation?.expiresAt).toBeUndefined();
    loop.resolveConfirmation(loop.getSnapshot().pendingConfirmation!.id, 'deny');
    await p;

    const snap = loop.getSnapshot();
    expect(snap.state).toBe('paused');
    expect(snap.canResume).toBe(true);
    expect(snap.transcript.some((t) => t.role === 'assistant' && /Skipped/i.test(t.text))).toBe(true);
  });

  it('detects wait-loops, repeated failures, and browser-debugging rabbit holes in LoopGuard', () => {
    const g = new LoopGuard();
    expect(g.recordWait(4000).clampedMs).toBe(2500);
    expect(g.recordWait(4000).warning).toMatch(/2nd consecutive wait/i);
    const w3 = g.recordWait(4000);
    expect(w3.clampedMs).toBe(200);
    expect(w3.warning).toMatch(/WAIT LIMIT/i);

    const sameScroll = { id: 's', name: 'scroll', args: { x: 950, y: 500, dy: 5 } };
    expect(g.recordAction(sameScroll, { ok: false, visualChanged: false }).warning).toBeUndefined();
    expect(g.recordAction(sameScroll, { ok: false, visualChanged: false }).warning).toBeUndefined();
    expect(g.recordAction(sameScroll, { ok: false, visualChanged: false }).warning).toMatch(/LOOP WARNING/i);
    expect(g.recordAction(sameScroll, { ok: false, visualChanged: false }).shouldPause).toBe(true);

    g.reset();
    const gpuCall = { id: 'g1', name: 'type_text', args: { text: 'chrome://gpu' } };
    g.recordAction(gpuCall, { ok: true, visualChanged: true });
    g.recordAction({ id: 'g2', name: 'type_text', args: { text: 'open devtools' } }, { ok: false, visualChanged: false });
    const v = g.recordAction({ id: 'g3', name: 'type_text', args: { text: 'ps aux | grep chrome' } }, { ok: false, visualChanged: false });
    expect(v.warning).toMatch(/debugging browser internals/i);
  });
});
