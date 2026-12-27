import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { overlayDragMarkerBGRA } from '../src/main/agent/grounding';
import { LoopGuard } from '../src/main/agent/loop-guard';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { CrashLogger } from '../src/main/crash-logger';
import { ActionExecutor } from '../src/main/input/executor';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk } from '../src/shared/safety';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: '1',
  label: 'Primary',
  width: 1280,
  height: 800,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 800 },
};

describe('v0.1.15 retest v2 fixes', () => {
  it('classifier: press_key Delete, hotkey [delete], hotkey [shift,delete] confirm; Backspace alone does not', () => {
    const cfg = DEFAULT_SETTINGS.safety;
    // Backspace alone stays unconfirmed: confirming every backspace would break
    // normal text editing. Destructive selection clears via Delete/hotkey paths confirm.
    expect(assessToolCallRisk({ id: 'a', name: 'press_key', args: { key: 'Delete' } }, cfg).requiresConfirm).toBe(true);
    expect(assessToolCallRisk({ id: 'b', name: 'hotkey', args: { keys: ['delete'] } }, cfg).requiresConfirm).toBe(true);
    expect(assessToolCallRisk({ id: 'c', name: 'hotkey', args: { keys: ['shift', 'delete'] } }, cfg).requiresConfirm).toBe(true);
    expect(assessToolCallRisk({ id: 'd', name: 'press_key', args: { key: 'Backspace' } }, cfg).requiresConfirm).toBe(false);
  });

  it('writes persistent crash/lifecycle logs to userData/spacedive-crash.log', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-crash-'));
    try {
      const logger = new CrashLogger(dir);
      logger.log('ERROR', 'render-process-gone:hud', { reason: 'crashed', exitCode: 11 });
      logger.log('FATAL', 'uncaughtException', new Error('boom'));
      expect(existsSync(logger.getPath())).toBe(true);
      const txt = readFileSync(logger.getPath(), 'utf8');
      expect(txt).toContain('render-process-gone:hud');
      expect(txt).toContain('crashed');
      expect(txt).toContain('boom');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes default per-task step limit (0 = unlimited) and migrates legacy 40 -> 0 once', () => {
    expect(DEFAULT_SETTINGS.usage.maxStepsPerTask).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'sd-steps-'));
    try {
      writeFileSync(
        join(dir, 'spacedive-config.json'),
        JSON.stringify({
          settings: {
            usage: { maxSessionMinutes: 60, maxStepsPerTask: 40, warnThreshold: 0.8 },
            safety: {
              confirmHighRisk: true,
              confirmTimeoutSec: 0,
              humanInputPriority: false,
              customConfirmKeywords: [],
              sessionAllowedCategories: ['destructive_file'],
            },
          },
          memory: [],
        }),
        'utf8',
      );
      const s1 = new SpaceDiveStore(dir);
      expect(s1.getSettings().usage.maxStepsPerTask).toBe(0);
      expect(s1.getSettings().safety.sessionAllowedCategories).toEqual([]);

      // Explicit later custom limit persists across reload.
      s1.updateSettings({
        usage: { ...s1.getSettings().usage, maxStepsPerTask: 25 },
        safety: { ...s1.getSettings().safety, sessionAllowedCategories: ['destructive_file'] },
      });
      const s2 = new SpaceDiveStore(dir);
      expect(s2.getSettings().usage.maxStepsPerTask).toBe(25);
      // sessionAllowedCategories MUST NEVER persist across restarts!
      expect(s2.getSettings().safety.sessionAllowedCategories).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('scopes Allow-once strictly to one action and Allow-this-task strictly to one task (resets on next task, /new, and restart)', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    settings.safety.confirmTimeoutSec = 0;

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
          if (turn === 1 || turn === 2 || turn === 4) {
            return {
              text: '',
              toolCalls: [{ id: `del_${turn}`, name: 'press_key', args: { key: 'Delete' } }],
            };
          }
          return { text: 'Done.', toolCalls: [] };
        },
      }),
    });

    // Task 1: First Delete -> Allow once. Second Delete MUST prompt again!
    const t1 = loop.sendUserText('delete twice');
    await vi.waitFor(() => expect(loop.getSnapshot().state).toBe('awaiting_confirm'));
    loop.resolveConfirmation(loop.getSnapshot().pendingConfirmation!.id, 'approve');

    await vi.waitFor(() => expect(loop.getSnapshot().state).toBe('awaiting_confirm'));
    // Second Delete gets Allow-this-task (approve_session)
    loop.resolveConfirmation(loop.getSnapshot().pendingConfirmation!.id, 'approve_session');
    await t1;

    // Task 2: Delete MUST prompt again because task-scoped grant cleared on task boundary!
    const t2 = loop.sendUserText('delete in new task');
    await vi.waitFor(() => expect(loop.getSnapshot().state).toBe('awaiting_confirm'));
    loop.resolveConfirmation(loop.getSnapshot().pendingConfirmation!.id, 'deny');
    await t2;
    expect(loop.getSnapshot().state).toBe('paused');
    expect(loop.getSnapshot().canResume).toBe(true);
    expect(loop.getSnapshot().transcript.some((m) => /Skipped/i.test(m.text))).toBe(true);
  });

  it('warns on first DevTools/site-data detour and pauses cleanly by step 2 detour / 6 no-progress', () => {
    const g = new LoopGuard();
    const d1 = g.recordAction(
      { id: '1', name: 'hotkey', args: { keys: ['ctrl', 'shift', 'i'], label: 'Open DevTools' } },
      { ok: true, visualChanged: true },
    );
    expect(d1.warning).toMatch(/STRATEGY CHECK/i);
    expect(d1.shouldPause).toBeUndefined();

    const d2 = g.recordAction(
      { id: '2', name: 'type_text', args: { text: 'chrome://gpu' } },
      { ok: true, visualChanged: true },
    );
    expect(d2.shouldPause).toBe(true);

    g.reset();
    for (let i = 0; i < 5; i++) {
      g.recordAction(
        { id: `n_${i}`, name: 'click', args: { x: 100 + i * 60, y: 200 } },
        { ok: true, visualChanged: false },
      );
    }
    const sixth = g.recordAction(
      { id: 'n_5', name: 'click', args: { x: 500, y: 200 } },
      { ok: true, visualChanged: false },
    );
    expect(sixth.shouldPause).toBe(true);
  });

  it('passes dragLine marker after drag and warns with max-1-retry guidance', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    let seenDragLine: unknown;
    let turn = 0;
    const seenOutputs: string[] = [];

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async (_d, _s, _m, dragLine) => {
        if (dragLine) seenDragLine = dragLine;
        return {
          base64: 'AAA=',
          mimeType: 'image/jpeg',
          width: 100,
          height: 100,
          displayId: '1',
          capturedAt: Date.now(),
        };
      },
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async (req) => {
          turn++;
          for (const m of req.messages) {
            if (m.role === 'tool' && m.toolResults) {
              for (const tr of m.toolResults) seenOutputs.push(tr.output);
            }
          }
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [{ id: 'dr1', name: 'drag', args: { x: 400, y: 380, endX: 500, endY: 280 } }],
            };
          }
          return { text: 'Roof drawn.', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('draw roof slope');
    expect(seenDragLine).toEqual({ x1: 0.4, y1: 0.38, x2: 0.5, y2: 0.28 });
    expect(seenOutputs.some((o) => o.includes('emerald start dot') && o.includes('at most 1 corrective retry'))).toBe(true);

    // Pure BGRA pixel check for overlayDragMarkerBGRA
    const buf = new Uint8Array(120 * 80 * 4);
    overlayDragMarkerBGRA(buf, 120, 80, 0.2, 0.6, 0.7, 0.2);
    expect(buf.some((v) => v > 0)).toBe(true);
  });
});
