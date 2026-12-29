import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentLoop,
  checkTaskScopeViolation,
  formatShortActionStatus,
  PAINT_MAX_SETUP_STEPS,
} from '../src/main/agent/loop';
import { parseInstantCommand } from '../src/main/agent/instant';
import { createWindowRecoveryTracker } from '../src/main/crash-logger';
import { ActionExecutor } from '../src/main/input/executor';
import { WINDOWS_PS_BOOTSTRAP } from '../src/main/input/windows';
import type { AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { DEFAULT_SETTINGS, MODEL_SPEED_PROFILES } from '../src/shared/defaults';
import {
  DEFAULT_ANNOTATION_DURATION_MS,
  parseCanvasElements,
  parseComputerAction,
  SPACEDIVE_TOOLS,
} from '../src/shared/tools';
import type { CaptureFrame, DisplayInfo, SessionSnapshot, SpaceDiveSettings } from '../src/shared/types';
import { HudStepPill } from '../src/renderer/hud/App';

const ROOT = join(__dirname, '..');

const DISPLAY: DisplayInfo = {
  id: 'display-1',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

function makeSettings(overrides: Partial<SpaceDiveSettings> = {}): SpaceDiveSettings {
  return {
    ...DEFAULT_SETTINGS,
    providers: DEFAULT_SETTINGS.providers.map((p) => ({ ...p })),
    overlayStyle: { ...DEFAULT_SETTINGS.overlayStyle },
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
    safety: { ...DEFAULT_SETTINGS.safety, confirmHighRisk: true, confirmTimeoutSec: 0 },
    usage: { ...DEFAULT_SETTINGS.usage },
    privacy: { ...DEFAULT_SETTINGS.privacy },
    dryRun: false,
    ...overrides,
  };
}

function makeHarness(
  turns: Array<AgentTurnResponse | ((signal: AbortSignal) => Promise<AgentTurnResponse>)>,
  opts: {
    settings?: Partial<SpaceDiveSettings>;
    captureFrames?: CaptureFrame[];
    captureRegion?: (displayId: string | undefined, region: { x1: number; y1: number; x2: number; y2: number }) => Promise<CaptureFrame>;
  } = {},
) {
  let settings = makeSettings(opts.settings);
  const snapshots: SessionSnapshot[] = [];
  let turnIdx = 0;
  let frameIdx = 0;
  const executor = new ActionExecutor();
  const execSpy = vi.spyOn(executor, 'run').mockResolvedValue({
    driverUsed: 'mock-test',
    supersededByHuman: false,
  });

  const adapter: TurnModelAdapter = {
    profile: settings.providers[0],
    async runTurn({ signal }) {
      const next = turns[turnIdx++];
      if (!next) return { text: 'Done.', toolCalls: [] };
      if (typeof next === 'function') return next(signal);
      return next;
    },
  };

  const loop = new AgentLoop({
    getSettings: () => settings,
    updateSettings: (patch) => {
      settings = { ...settings, ...patch };
      return settings;
    },
    getMemory: () => [],
    captureFrame: async () => {
      const provided = opts.captureFrames?.[Math.min(frameIdx++, (opts.captureFrames?.length ?? 1) - 1)];
      return (
        provided ?? {
          base64: `ZmFrZQ==_${frameIdx}`,
          mimeType: 'image/jpeg',
          width: 1440,
          height: 810,
          displayId: 'display-1',
          capturedAt: Date.now(),
        }
      );
    },
    captureRegion: opts.captureRegion,
    resolveDisplay: () => DISPLAY,
    executor,
    onSnapshot: (snap) => snapshots.push(snap),
    createAdapter: () => adapter,
  });

  return { loop, snapshots, execSpy, getTurnCount: () => turnIdx };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SpaceDive v4 Problem List — All 15 Fixes', () => {
  it('1. Safety Deny cancels deletion immediately, ignores double-Deny, and locks denied category for the task', async () => {
    const { loop, execSpy } = makeHarness([
      {
        text: '',
        toolCalls: [
          { id: 'del_1', name: 'click', args: { x: 500, y: 500, label: 'Delete file permanently' } },
          { id: 'del_2', name: 'click', args: { x: 520, y: 500, label: 'Delete second file' } },
        ],
      },
      // Even if resumed and model tries to delete again, category lock blocks without executing!
      {
        text: '',
        toolCalls: [
          { id: 'del_3', name: 'click', args: { x: 500, y: 500, label: 'Delete file permanently' } },
        ],
      },
    ]);

    const runPromise = loop.sendUserText('delete old report');
    await new Promise((r) => setTimeout(r, 25));

    const pending = loop.getSnapshot().pendingConfirmation;
    expect(pending).toBeTruthy();

    // Clicking Deny twice is strictly idempotent and aborts immediately
    loop.resolveConfirmation(pending!.id, 'deny');
    loop.resolveConfirmation(pending!.id, 'deny');

    await runPromise;
    expect(execSpy).not.toHaveBeenCalled();
    expect(loop.getSnapshot().state).toBe('paused');
    expect(loop.getSnapshot().canResume).toBe(true);

    // Resuming cannot sneakily execute the denied destructive category
    await loop.resumeSession();
    expect(execSpy).not.toHaveBeenCalled();
    expect(loop.getSnapshot().state).toBe('paused');
  });

  it('2. Window crash recovery circuit breaker allows 3 recoveries per minute and stops crash loops', () => {
    const tracker = createWindowRecoveryTracker(3);
    expect(tracker.record('hud').allowed).toBe(true);
    expect(tracker.record('hud').allowed).toBe(true);
    expect(tracker.record('hud').allowed).toBe(true);
    expect(tracker.record('hud').allowed).toBe(false);
    // Independent window label still recovers cleanly
    expect(tracker.record('overlay').allowed).toBe(true);
  });

  it('3. Output token budget is >= 4096 and truncated turns auto-retry concisely instead of failing with 0 actions', async () => {
    expect(MODEL_SPEED_PROFILES.default.maxTokens).toBeGreaterThanOrEqual(4096);
    expect(MODEL_SPEED_PROFILES.fastest.maxTokens).toBeGreaterThanOrEqual(2048);

    const { loop, execSpy, getTurnCount } = makeHarness([
      { text: '', toolCalls: [], truncated: true },
      {
        text: '',
        toolCalls: [
          {
            id: 'stroke_1',
            name: 'drag_path',
            args: {
              points: [
                { x: 200, y: 200 },
                { x: 300, y: 260 },
                { x: 400, y: 220 },
              ],
              label: 'face contour',
            },
          },
        ],
      },
      { text: '', toolCalls: [{ id: 'fin', name: 'finish', args: { summary: 'Drew face contour.' } }] },
    ]);

    await loop.sendUserText('draw portrait in Paint');
    expect(getTurnCount()).toBe(3);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(execSpy.mock.calls[0][0].type).toBe('drag_path');
  });

  it('4. Click with zero visual change automatically triggers a 2x zoomed coordinate grid capture', async () => {
    const captureRegion = vi.fn(
      async (
        _displayId: string | undefined,
        _region: { x1: number; y1: number; x2: number; y2: number },
      ) => ({
        base64: 'em9vbV9ncmlk',
        mimeType: 'image/jpeg' as const,
        width: 560,
        height: 560,
        displayId: 'display-1',
        capturedAt: Date.now(),
      }),
    );
    const identicalFrame: CaptureFrame = {
      base64: 'AAAAAAAAAAAAAAAAAAAA',
      mimeType: 'image/jpeg',
      width: 1440,
      height: 810,
      displayId: 'display-1',
      capturedAt: Date.now(),
      delta: { changed: false, diffRatio: 0 },
    };

    const { loop } = makeHarness(
      [
        { text: '', toolCalls: [{ id: 'c1', name: 'click', args: { x: 420, y: 310, label: 'Save' } }] },
        { text: 'Adjusted target.', toolCalls: [] },
      ],
      { captureFrames: [identicalFrame, identicalFrame], captureRegion },
    );

    await loop.sendUserText('click Save');
    expect(captureRegion).toHaveBeenCalledTimes(1);
    const region = captureRegion.mock.calls[0][1];
    expect(region.x1).toBe(280);
    expect(region.x2).toBe(560);
    expect(region.y1).toBe(170);
    expect(region.y2).toBe(450);
  });

  it('5. Fire Mascot is default ON in HUD and Settings (no blinking dot in HUD)', () => {
    const hudSrc = readFileSync(join(ROOT, 'src/renderer/hud/App.tsx'), 'utf8');
    const settingsSrc = readFileSync(join(ROOT, 'src/renderer/settings/SettingsApp.tsx'), 'utf8');
    expect(hudSrc).toContain("hudAppearance.emblem !== 'orb'");
    expect(hudSrc).not.toContain('sd-logo-live-dot');
    expect(settingsSrc).toContain("hudAppearance.emblem ?? 'mascot'");
    expect(settingsSrc).toContain("hudAppearance.emblem !== 'orb'");
  });

  it('6. Live Thinking/Retrying status never leaks raw model IDs', async () => {
    const { loop, snapshots } = makeHarness([
      { text: 'All set.', toolCalls: [] },
    ]);
    await loop.sendUserText('hello');
    const statuses = snapshots.map((s) => s.statusLine);
    expect(statuses).toContain('Thinking…');
    expect(statuses.some((s) => /gpt-6|claude|gemini/i.test(s))).toBe(false);
  });

  it('7. Default 60m session limit is removed (0 = unlimited) and never blocks active tasks', async () => {
    expect(DEFAULT_SETTINGS.usage.maxSessionMinutes).toBe(0);
    const { loop } = makeHarness(
      [{ text: 'Completed smoothly.', toolCalls: [] }],
      { settings: { usage: { maxSessionMinutes: 1, maxStepsPerTask: 0, warnThreshold: 0.8 } } },
    );
    // Even if user configured a 1-minute soft timer, it does NOT block/halt the run
    await loop.sendUserText('say hi');
    expect(loop.getSnapshot().statusLine).toBe('Completed smoothly.');
  });

  it('8. Chat/voice confirmation supports "allow", "allow this task" (approve_session), and "deny"', async () => {
    const { loop, execSpy } = makeHarness([
      {
        text: '',
        toolCalls: [{ id: 'send_1', name: 'click', args: { x: 500, y: 500, label: 'Send email' } }],
      },
      {
        text: '',
        toolCalls: [{ id: 'send_2', name: 'click', args: { x: 520, y: 500, label: 'Send follow-up email' } }],
      },
      { text: 'Sent both.', toolCalls: [] },
    ]);

    const runPromise = loop.sendUserText('send both emails');
    await new Promise((r) => setTimeout(r, 25));
    expect(loop.getSnapshot().pendingConfirmation).toBeTruthy();

    // Saying or typing "allow this task" grants approve_session so the 2nd email doesn't re-prompt!
    await loop.sendUserText('allow this task', 'text');
    await runPromise;

    expect(execSpy).toHaveBeenCalledTimes(2);
    expect(loop.getSnapshot().pendingConfirmation).toBeUndefined();
  });

  it('9. drag_path tool is registered and parses multi-point continuous strokes; PAINT_MAX_SETUP_STEPS <= 4', () => {
    expect(SPACEDIVE_TOOLS.some((t) => t.name === 'drag_path')).toBe(true);
    expect(PAINT_MAX_SETUP_STEPS).toBeLessThanOrEqual(4);
    const parsed = parseComputerAction({
      id: 'dp1',
      name: 'drag_path',
      args: {
        points: [
          { x: 100, y: 200 },
          { x: 250, y: 240 },
          { x: 400, y: 200 },
        ],
        label: 'smile curve',
      },
    });
    expect(parsed?.type).toBe('drag_path');
    expect(parsed?.points?.length).toBe(3);
    expect(formatShortActionStatus({ id: 'dp1', name: 'drag_path', args: { label: 'smile' } })).toBe('Drawing smile…');
  });

  it('11. Notes (both show_note and draw_canvas note) auto-expire reliably at 24s in live fake-timer proof', async () => {
    vi.useFakeTimers();

    // Verify draw_canvas notes also receive default 24s expiry
    const canvasParsed = parseCanvasElements(
      { elements: [{ kind: 'note', x: 500, y: 300, text: 'HELLO CANVAS NOTE' }] },
      DEFAULT_SETTINGS.overlayStyle,
    );
    expect(canvasParsed.items[0].expiresAt).toBeDefined();
    expect(canvasParsed.items[0].expiresAt! - canvasParsed.items[0].createdAt).toBe(DEFAULT_ANNOTATION_DURATION_MS);

    // Live AgentLoop proof: HELLO NOTE vanishes cleanly after 24s (never lingers 75s!)
    const { loop } = makeHarness([
      {
        text: '',
        toolCalls: [{ id: 'n1', name: 'show_note', args: { x: 500, y: 300, text: 'HELLO NOTE' } }],
      },
      { text: '', toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Shown.' } }] },
    ]);

    await loop.sendUserText('show note HELLO NOTE');
    expect(loop.getSnapshot().annotations.some((a) => a.text === 'HELLO NOTE')).toBe(true);

    // Advance 25 seconds — HELLO NOTE must be gone!
    await vi.advanceTimersByTimeAsync(25_000);
    expect(loop.getSnapshot().annotations.some((a) => a.text === 'HELLO NOTE')).toBe(false);
  });

  it('12. Stop button (interrupt) immediately cancels in-flight thinking/retry loop even if provider ignores AbortSignal', async () => {
    let resolveStalled!: (resp: AgentTurnResponse) => void;
    const { loop, execSpy } = makeHarness([
      () =>
        new Promise<AgentTurnResponse>((resolve) => {
          resolveStalled = resolve;
        }),
    ]);

    const runPromise = loop.sendUserText('do something slow');
    await new Promise((r) => setTimeout(r, 20));
    expect(loop.getSnapshot().state).toBe('thinking');

    // User clicks Stop
    loop.interrupt('Stopped by user');
    expect(loop.getSnapshot().state).toBe('paused');

    // Even if the slow provider later resolves with a click tool call, it MUST be discarded!
    resolveStalled({
      text: '',
      toolCalls: [{ id: 'late_1', name: 'click', args: { x: 500, y: 500, label: 'Late click' } }],
    });
    await runPromise;

    expect(execSpy).not.toHaveBeenCalled();
    expect(loop.getSnapshot().state).toBe('paused');
  });

  it('13. Task Scope Guard blocks opening terminal on non-terminal tasks and closing Chrome during drawing tasks', () => {
    const termBlock = checkTaskScopeViolation(
      { id: 't1', name: 'focus_app', args: { app: 'PowerShell', launchIfMissing: true } },
      'draw a portrait in Paint',
      true,
    );
    expect(termBlock).toContain('Task Scope Guard');

    const termAllowed = checkTaskScopeViolation(
      { id: 't2', name: 'focus_app', args: { app: 'PowerShell', launchIfMissing: true } },
      'open terminal and run npm test',
      false,
    );
    expect(termAllowed).toBeNull();

    const closeBlock = checkTaskScopeViolation(
      { id: 't3', name: 'hotkey', args: { keys: ['ctrl', 'w'] } },
      'draw a portrait in Paint from the Chrome reference',
      true,
    );
    expect(closeBlock).toContain('Task Scope Guard');
  });

  it('14 & 15. Settings uses real appVersion (not hardcoded v0.3) and README/package.json are synced to 0.2.5 Setup+portable', () => {
    const settingsSrc = readFileSync(join(ROOT, 'src/renderer/settings/SettingsApp.tsx'), 'utf8');
    expect(settingsSrc).toContain('MIT · v{appVersion}');
    expect(settingsSrc).not.toContain('MIT · v0.3');

    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.2.5');

    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    expect(readme).toContain(`SpaceDive-Setup-${pkg.version}.exe`);
    expect(readme).toContain(`SpaceDive-${pkg.version}-portable.exe`);
  });

  it('Windows C# SDInput bootstrap has zero uninitialized POINT orig (fixes CS0165), uses int flags, and never swallows Add-Type errors', () => {
    expect(WINDOWS_PS_BOOTSTRAP).not.toMatch(/POINT\s+orig\s*;/);
    expect(WINDOWS_PS_BOOTSTRAP).toContain('POINT orig = new POINT();');
    expect(WINDOWS_PS_BOOTSTRAP).toContain('ClickAt(int x, int y, int downFlag, int upFlag, int repeat, bool parkUser)');
    expect(WINDOWS_PS_BOOTSTRAP).toContain('-ErrorAction Stop');
    expect(WINDOWS_PS_BOOTSTRAP).not.toContain('SilentlyContinue');

    const winSrc = readFileSync(join(ROOT, 'src/main/input/windows.ts'), 'utf8');
    expect(winSrc).toContain('$_.Exception.Message');
  });

  it('Instant URL/browser fast-path handles "open chrome and open yt" and "open youtube" in <50ms without LLM calls', () => {
    const ytChrome = parseInstantCommand('open chrome and open yt');
    expect(ytChrome).toEqual({
      kind: 'open_url',
      url: 'https://www.youtube.com',
      browser: 'chrome',
      label: 'Open YouTube',
    });

    const ytDirect = parseInstantCommand('open youtube');
    expect(ytDirect).toEqual({
      kind: 'open_url',
      url: 'https://www.youtube.com',
      label: 'Open YouTube',
    });

    const domain = parseInstantCommand('go to github.com');
    expect(domain).toEqual({
      kind: 'open_url',
      url: 'https://github.com',
      label: 'Open github.com',
    });
  });

  it('HUD and Settings expose visible icon-only Stop button and 1-click provider/model switchers', () => {
    const hudSrc = readFileSync(join(ROOT, 'src/renderer/hud/App.tsx'), 'utf8');
    const settingsSrc = readFileSync(join(ROOT, 'src/renderer/settings/SettingsApp.tsx'), 'utf8');
    expect(hudSrc).toContain('sd-model-select');
    expect(hudSrc).toContain('sd-bar-stop-pill');
    expect(settingsSrc).toContain('st-use-btn');

    const html = renderToStaticMarkup(
      createElement(HudStepPill, {
        snap: {
          sessionId: 's1',
          state: 'acting',
          mode: 'act',
          inputMode: 'text',
          replyMode: 'text',
          muted: true,
          speaking: false,
          activeProviderName: 'OpenAI',
          activeModel: 'gpt-6.2-sol',
          isRealtime: false,
          actionSpeed: 'balanced',
          modelSpeed: 'default',
          stepCount: 1,
          elapsedSec: 2,
          lastLatencyMs: 920,
          overlayStyle: DEFAULT_SETTINGS.overlayStyle,
          statusLine: 'Drawing…',
          cursor: { visible: false, x: 0.5, y: 0.5, mode: 'act' },
          annotations: [],
          transcript: [],
          memory: [],
        },
        isBusy: true,
        onExpand: () => {},
        onStop: () => {},
        onExtendSteps: () => {},
        onResume: () => {},
        onRetryTurn: () => {},
        onRetryVoice: () => {},
        onOpenSettings: () => {},
      }),
    );
    expect(html).toContain('Drawing…');
    expect(html).toContain('aria-label="Stop"');
    expect(html).not.toContain('>Stop<');
    expect(html).toContain('aria-label="Expand controls and settings"');
    expect(html).not.toContain('920ms');
    expect(html).not.toContain('gpt-6.2-sol');
  });
});
