import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseVideoSeekTarget } from '../src/main/agent/instant';
import {
  AgentLoop,
  isUserAskingForInfoOrText,
  shouldShowTextOnScreen,
} from '../src/main/agent/loop';
import { buildSystemPrompt } from '../src/main/agent/prompt';
import { ActionExecutor } from '../src/main/input/executor';
import { smoothDragPathPoints } from '../src/main/input/types';
import type { AgentTurnRequest, AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { CaptureFrame, DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const ROOT = process.cwd();

const FAKE_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

function makeSettings(overrides: Partial<SpaceDiveSettings> = {}): SpaceDiveSettings {
  return {
    ...structuredClone(DEFAULT_SETTINGS),
    dryRun: true,
    actionSpeed: 'fast',
    ...overrides,
  };
}

function makeFrame(base64: string, changed?: boolean): CaptureFrame {
  return {
    base64,
    mimeType: 'image/jpeg',
    width: 1920,
    height: 1080,
    displayId: 'd1',
    capturedAt: Date.now(),
    ...(changed !== undefined ? { delta: { changed, diffRatio: changed ? 0.15 : 0 } } : {}),
  };
}

function makeLoop(
  runTurn: (req: AgentTurnRequest) => Promise<AgentTurnResponse>,
  opts: {
    settingsOverrides?: Partial<SpaceDiveSettings>;
    executor?: ActionExecutor;
  } = {},
) {
  let settings = makeSettings(opts.settingsOverrides);
  const executor = opts.executor ?? new ActionExecutor();
  let frameSeq = 0;
  const adapter: TurnModelAdapter = {
    profile: settings.providers[0],
    runTurn,
  };
  const loop = new AgentLoop({
    getSettings: () => settings,
    updateSettings: (patch) => {
      settings = { ...settings, ...patch };
      return settings;
    },
    getMemory: () => [],
    captureFrame: async () => makeFrame(`frame-${++frameSeq}`, true),
    resolveDisplay: () => FAKE_DISPLAY,
    executor,
    onSnapshot: () => undefined,
    createAdapter: () => adapter,
  });
  return { loop, executor };
}

describe('SpaceDive v0.2.5 — Real-world polish & bug fix regression suite', () => {
  it('1. HUD drag never slips away from cursor: locks barOpen during drag and passes pointerdown grabOffset to main', () => {
    const hudSrc = readFileSync(join(ROOT, 'src/renderer/hud/App.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const preloadSrc = readFileSync(join(ROOT, 'src/main/preload.ts'), 'utf8');
    const winSrc = readFileSync(join(ROOT, 'src/main/windows.ts'), 'utf8');
    const idxSrc = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');

    // HUD must NOT auto-morph on hover (which shifted the mascot 176px away before grab) and must lock barOpen during drag
    expect(hudSrc).toContain('if (barOpen) {\n      setHovered(true);\n    }');
    expect(hudSrc).toContain('dragBarOpenLockRef');
    expect(hudSrc).toContain('dragBarOpenLockRef.current = barOpen');
    expect(hudSrc).toContain('spaceDive.startHudDrag(startClientX, startClientY)');
    // Rules of Hooks safety: dragBarOpenLockRef must be declared BEFORE `if (!snap) return null;`
    expect(hudSrc.indexOf('const dragBarOpenLockRef')).toBeLessThan(hudSrc.indexOf('if (!snap) return null;'));

    // Preload, main index, and HudDragTracker must forward and anchor to exact grabOffsetX/grabOffsetY
    expect(preloadSrc).toContain("ipcRenderer.send('sd:hud-drag-start', grabOffsetX, grabOffsetY)");
    expect(idxSrc).toContain('hudDrag.start(hudWin, grabOffsetX, grabOffsetY)');
    expect(winSrc).toContain('start(win: BrowserWindow, grabOffsetX?: number, grabOffsetY?: number)');
    expect(winSrc).toContain('this.tick();');
  });

  it('2. Rare on-screen speech text: suppresses routine action narration and ONLY shows text for questions, important/errors, or explicit info requests', async () => {
    // Routine tool narration & completion messages stay off-screen
    expect(
      shouldShowTextOnScreen('Clicking the Search button now.', {
        userPrompt: 'Open YouTube and search cats',
        hasToolCalls: true,
      }),
    ).toBe(false);
    expect(
      shouldShowTextOnScreen('Done. Opened YouTube.', {
        userPrompt: 'Open YouTube',
        hasToolCalls: false,
      }),
    ).toBe(false);

    // Case (a): Agent asks the user a question
    expect(
      shouldShowTextOnScreen('Which browser profile would you like me to use?', {
        userPrompt: 'Open YouTube',
        hasToolCalls: false,
      }),
    ).toBe(true);

    // Case (b): Important info / blocker / error the user needs to know
    expect(
      shouldShowTextOnScreen('Photoshop is not installed on this PC.', {
        userPrompt: 'Open Photoshop',
        hasToolCalls: false,
      }),
    ).toBe(true);
    expect(
      shouldShowTextOnScreen('Something happened', {
        userPrompt: 'Open Notepad',
        hasToolCalls: false,
        isImportantOrError: true,
      }),
    ).toBe(true);

    // Case (c): User explicitly asked a question or requested text/explanation
    expect(isUserAskingForInfoOrText('What is on my screen?')).toBe(true);
    expect(isUserAskingForInfoOrText('Explain what this error means')).toBe(true);
    expect(isUserAskingForInfoOrText('Teach me how to use layers')).toBe(true);
    expect(isUserAskingForInfoOrText('Open YouTube and skip to 34 min')).toBe(false);
    expect(
      shouldShowTextOnScreen('You have VS Code open with 3 tabs.', {
        userPrompt: 'What is on my screen?',
        hasToolCalls: false,
      }),
    ).toBe(true);

    // End-to-end AgentLoop check: routine click + streamed narration + finish creates ZERO isSpeech annotations
    let turn = 0;
    const { loop } = makeLoop(async (req) => {
      turn++;
      if (turn === 1) {
        req.onTextDelta?.('Clicking the play button now...');
        return {
          text: 'Clicking the play button now...',
          toolCalls: [{ id: 'c1', name: 'click', args: { x: 500, y: 500, label: 'Play button' } }],
        };
      }
      return {
        text: 'Clicked play.',
        toolCalls: [{ id: 'c2', name: 'finish', args: { summary: 'Clicked play button' } }],
      };
    });

    await loop.sendUserText('Click the play button');
    const speechBubbles = loop.getSnapshot().annotations.filter((a) => a.isSpeech);
    expect(speechBubbles).toHaveLength(0);
  });

  it('3. Virtual agent cursor disappears immediately when task finishes, stops, or starts a new session', async () => {
    const cursorEvents: Array<{ visible: boolean }> = [];
    const executor = new ActionExecutor({
      onCursorUpdate: (c) => cursorEvents.push({ visible: c.visible }),
    });
    let turn = 0;
    const { loop } = makeLoop(
      async () => {
        turn++;
        if (turn === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'c1', name: 'click', args: { x: 420, y: 310, label: 'Target' } }],
          };
        }
        return {
          text: '',
          toolCalls: [{ id: 'c2', name: 'finish', args: { summary: 'Clicked target' } }],
        };
      },
      { executor },
    );

    await loop.sendUserText('Click the target button');
    // Immediately after finish (no waiting 3.6s!), cursor MUST already be hidden!
    expect(loop.getSnapshot().cursor.visible).toBe(false);
    expect(cursorEvents.length).toBeGreaterThan(0);
    expect(cursorEvents[cursorEvents.length - 1].visible).toBe(false);

    // Direct executor.hideCursor() also immediately emits visible: false
    const hideSpy = vi.fn();
    const ex2 = new ActionExecutor({ onCursorUpdate: hideSpy });
    ex2.hideCursor();
    expect(hideSpy).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));
  });

  it('4. Prevents silent drops: auto-retries empty provider responses and surfaces timeout AbortError cleanly instead of silently stopping', async () => {
    // 4a. Empty response retries automatically and succeeds if model recovers on retry
    let attempts = 0;
    const { loop: loop1 } = makeLoop(async () => {
      attempts++;
      if (attempts === 1) {
        return { text: '', toolCalls: [] };
      }
      return {
        text: 'Recovered answer for you.',
        toolCalls: [],
      };
    });

    await loop1.sendUserText('What is on my screen?');
    expect(attempts).toBe(2);
    expect(loop1.getSnapshot().state).not.toBe('error');
    expect(loop1.getSnapshot().transcript.some((t) => t.text.includes('Recovered answer'))).toBe(true);

    // 4b. Repeated empty responses NEVER silently exit as Ready — must report clear error + Retry
    let emptyAttempts = 0;
    const { loop: loop2 } = makeLoop(async () => {
      emptyAttempts++;
      return { text: '', toolCalls: [] };
    });

    await loop2.sendUserText('Arrange these spreadsheet columns cleanly');
    const snap2 = loop2.getSnapshot();
    expect(emptyAttempts).toBe(3); // initial + 2 auto-retries
    expect(snap2.state).toBe('error');
    expect(snap2.canRetry).toBe(true);
    expect(snap2.lastError).toMatch(/empty (reply|response)/i);
    expect(snap2.cursor.visible).toBe(false);

    // 4c. Provider-side AbortError (e.g., fetch timeout when user did NOT click Stop) MUST surface as error, NOT silent 'Stopped'
    const { loop: loop3 } = makeLoop(async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'AbortError';
      throw err;
    });

    await loop3.sendUserText('Click the next video');
    const snap3 = loop3.getSnapshot();
    expect(snap3.state).toBe('error');
    expect(snap3.canRetry).toBe(true);
    expect(snap3.lastError).toMatch(/aborted|timeout/i);
  });

  it('5. Exact video timestamp seeking parses natural phrases ("skip video to exactly 34 min") and injects 1-step seek guidance', async () => {
    const t34 = parseVideoSeekTarget('skip video to exactly 34 min');
    expect(t34).toEqual({
      totalSeconds: 2040,
      formatted: '34:00',
      youtubeParam: 't=2040s',
    });

    const tHms = parseVideoSeekTarget('jump the video to 1:05:30');
    expect(tHms).toEqual({
      totalSeconds: 3930,
      formatted: '1:05:30',
      youtubeParam: 't=3930s',
    });

    const tMinSec = parseVideoSeekTarget('seek to 2m 15s');
    expect(tMinSec).toEqual({
      totalSeconds: 135,
      formatted: '2:15',
      youtubeParam: 't=135s',
    });

    // Non-video commands should not trigger false positives
    expect(parseVideoSeekTarget('set a 5 min timer in notepad')).toBeNull();

    // AgentLoop injects the exact 1-step seek hint into the model turn prompt
    let seenPromptText = '';
    const { loop } = makeLoop(async (req) => {
      for (const msg of req.messages) {
        if (msg.role === 'user' && msg.text) {
          seenPromptText += msg.text;
        }
      }
      return {
        text: '',
        toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Jumped to 34:00' } }],
      };
    });

    await loop.sendUserText('skip video to exactly 34 min');
    expect(seenPromptText).toContain('34:00');
    expect(seenPromptText).toContain('2040s');
    expect(seenPromptText).toContain('t=2040s');
  });

  it('6. Smooth Catmull-Rom Paint strokes, fast balanced speed profile, and early Paint setup nudge (<=2 steps)', () => {
    // 6a. Catmull-Rom smoothing upsamples sparse control points into silky clamped curves
    const sparse = [
      { x: 0.2, y: 0.2 },
      { x: 0.4, y: 0.35 },
      { x: 0.6, y: 0.25 },
      { x: 0.8, y: 0.5 },
    ];
    const smooth = smoothDragPathPoints(sparse, 96);
    expect(smooth.length).toBeGreaterThan(sparse.length * 3);
    expect(smooth.length).toBeLessThanOrEqual(96);
    expect(smooth[0]).toEqual(sparse[0]);
    expect(smooth[smooth.length - 1]).toEqual(sparse[sparse.length - 1]);
    for (const pt of smooth) {
      expect(pt.x).toBeGreaterThanOrEqual(0);
      expect(pt.x).toBeLessThanOrEqual(1);
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(1);
    }

    // 6b. System prompt includes zero-troubleshooting Paint drawing guidance + rare text rule + exact video seeking
    const prompt = buildSystemPrompt({
      mode: 'act',
      settings: makeSettings(),
      memory: [],
      screenWidth: 1920,
      screenHeight: 1080,
      platform: 'win32',
    });
    expect(prompt).toContain('ZERO TROUBLESHOOTING WASTE');
    expect(prompt).toContain('Catmull-Rom');
    expect(prompt).toContain('EXACT VIDEO SEEKING');
    expect(prompt).toContain('RARE, QUIET ON-SCREEN TEXT');

    // 6c. Loop nudges Paint drawing early (at 2 setup steps) instead of wasting 4+ turns troubleshooting menus
    const loopSrc = readFileSync(join(ROOT, 'src/main/agent/loop.ts'), 'utf8');
    expect(loopSrc).toContain('this.taskSetupStepsBeforeStroke >= 2');
  });
});
