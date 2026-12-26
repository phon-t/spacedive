import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseInstantCommand } from '../src/main/agent/instant';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { ACTION_SPEED_PROFILES, MODEL_SPEED_PROFILES } from '../src/shared/defaults';
import type { CaptureFrame } from '../src/shared/types';

const tempPaths: string[] = [];
afterEach(() => {
  while (tempPaths.length > 0) rmSync(tempPaths.pop()!, { recursive: true, force: true });
});

const dummyDisplay = {
  id: '1',
  label: 'Primary',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

const fakeFrame = (): CaptureFrame => ({
  base64: 'ZmFrZQ==',
  mimeType: 'image/jpeg',
  width: 1280,
  height: 720,
  displayId: '1',
  capturedAt: Date.now(),
});

describe('v0.2.1 speed & latency optimizations', () => {
  it('parses unambiguous zero-LLM instant commands and rejects compound/vague requests', () => {
    expect(parseInstantCommand('scroll down')?.kind).toBe('scroll');
    expect(parseInstantCommand('scroll up 3')).toEqual({ kind: 'scroll', dy: -3, label: 'Scroll up' });
    expect(parseInstantCommand('page down')?.kind).toBe('press_key');
    expect(parseInstantCommand('clear overlay')?.kind).toBe('clear_overlay');
    expect(parseInstantCommand('switch to Chrome')).toEqual({
      kind: 'focus_app',
      app: 'Chrome',
      launchIfMissing: false,
      label: 'Switch to Chrome',
    });
    expect(parseInstantCommand('open Notepad')?.kind).toBe('focus_app');

    // Should NOT hijack analytical, compound, slash, or vague prompts
    expect(parseInstantCommand('scroll down and click submit')).toBeNull();
    expect(parseInstantCommand('open the settings')).toBeNull();
    expect(parseInstantCommand('/stop')).toBeNull();
    expect(parseInstantCommand('what is on my screen')).toBeNull();
  });

  it('executes instant commands with 0 LLM calls and records lastTimings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v021-instant-'));
    tempPaths.push(dir);
    const store = new SpaceDiveStore(dir);
    store.updateSettings({ dryRun: true, inputDriver: 'mock', actionSpeed: 'fast' });

    const runTurn = vi.fn(async () => ({ text: 'unexpected', toolCalls: [] }));
    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (p) => store.updateSettings(p),
      getMemory: () => store.getMemory(),
      captureFrame: async () => fakeFrame(),
      resolveDisplay: () => dummyDisplay,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: (profile) => ({ profile, runTurn }),
    });

    await loop.sendUserText('scroll down');
    expect(runTurn).not.toHaveBeenCalled();
    const snap = loop.getSnapshot();
    expect(snap.stepCount).toBe(1);
    expect(snap.lastTimings?.modelMs).toBe(0);
    expect(snap.lastTimings?.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('batches safe click -> type_text -> press_key in ONE round-trip and skips wasted intermediate captures', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v021-batch-'));
    tempPaths.push(dir);
    const store = new SpaceDiveStore(dir);
    store.updateSettings({ dryRun: true, inputDriver: 'mock', actionSpeed: 'fast' });

    const captureFrame = vi.fn(async () => fakeFrame());
    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (p) => store.updateSettings(p),
      getMemory: () => store.getMemory(),
      captureFrame,
      resolveDisplay: () => dummyDisplay,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [
                { id: 'c1', name: 'click', args: { x: 400, y: 200, label: 'Search' } },
                { id: 'c2', name: 'type_text', args: { text: 'hello' } },
                { id: 'c3', name: 'press_key', args: { key: 'Enter' } },
              ],
            };
          }
          return { text: 'Done', toolCalls: [{ id: 'c4', name: 'finish', args: { summary: 'Searched' } }] };
        },
      }),
    });

    await loop.sendUserText('search for hello');
    // 2 turns total (batch + finish), and only 2 captures (initial + final post-Enter, NOT 3 extra!)
    expect(turn).toBe(2);
    expect(captureFrame).toHaveBeenCalledTimes(2);
    expect(loop.getSnapshot().stepCount).toBe(4);
    expect(loop.getSnapshot().lastTimings).toBeDefined();
  });

  it('still pauses batch for reobserve when a click is followed by another click', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v021-reobs-'));
    tempPaths.push(dir);
    const store = new SpaceDiveStore(dir);
    store.updateSettings({ dryRun: true, inputDriver: 'mock', actionSpeed: 'fast' });

    const executed: string[] = [];
    const exec = new ActionExecutor();
    const origRun = exec.run.bind(exec);
    vi.spyOn(exec, 'run').mockImplementation(async (action, disp, opts) => {
      executed.push(action.type);
      return origRun(action, disp, opts);
    });

    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (p) => store.updateSettings(p),
      getMemory: () => store.getMemory(),
      captureFrame: async () => fakeFrame(),
      resolveDisplay: () => dummyDisplay,
      executor: exec,
      onSnapshot: () => {},
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [
                { id: 'm1', name: 'click', args: { x: 100, y: 20, label: 'File' } },
                { id: 'm2', name: 'click', args: { x: 120, y: 80, label: 'Save' } },
              ],
            };
          }
          return { text: 'Done', toolCalls: [{ id: 'm3', name: 'finish', args: { summary: 'Saved' } }] };
        },
      }),
    });

    await loop.sendUserText('open File and click Save');
    expect(executed).toEqual(['click']); // second blind click paused cleanly!
  });

  it('verifies speed profiles, persistent Windows worker, prompt caching, Gemini thinkingConfig, and param cache', () => {
    expect(ACTION_SPEED_PROFILES.balanced.postActionDelayMs).toBeLessThanOrEqual(40);
    expect(ACTION_SPEED_PROFILES.fast.cursorGlideMs).toBe(0);
    expect(MODEL_SPEED_PROFILES.default.maxCaptureWidth).toBe(1440);
    expect(MODEL_SPEED_PROFILES.fastest.jpegQuality).toBe(70);

    const winSrc = readFileSync(join(process.cwd(), 'src/main/input/windows.ts'), 'utf8');
    expect(winSrc).toContain('windows-user32-persistent');
    expect(winSrc).toContain('dispose(): void');

    const anthropicSrc = readFileSync(join(process.cwd(), 'src/main/providers/anthropic.ts'), 'utf8');
    expect(anthropicSrc).toContain("cache_control: { type: 'ephemeral' }");

    const geminiSrc = readFileSync(join(process.cwd(), 'src/main/providers/gemini.ts'), 'utf8');
    expect(geminiSrc).toContain('thinkingConfig');

    const ocSrc = readFileSync(join(process.cwd(), 'src/main/providers/openai-compat.ts'), 'utf8');
    expect(ocSrc).toContain('paramCompatCache');
  });
});
