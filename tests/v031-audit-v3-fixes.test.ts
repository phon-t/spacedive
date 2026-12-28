import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseInstantCommand } from '../src/main/agent/instant';
import {
  AgentLoop,
  PAINT_MAX_SETUP_STEPS,
  isHonestInabilitySummary,
  isMultiStepActionRequest,
  isPaintAppDrawingRequest,
} from '../src/main/agent/loop';
import { redactSensitiveText } from '../src/main/agent/privacy-shield';
import { formatAppNotInstalledMessage } from '../src/main/input/app-switcher';
import { ActionExecutor } from '../src/main/input/executor';
import { computeContinuousDragSteps, type ExecuteOptions, type InputDriver } from '../src/main/input/types';
import type { AgentTurnRequest, AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { HudStepPill } from '../src/renderer/hud/App';
import { OverlayLayer } from '../src/renderer/overlay/OverlayLayer';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { DEFAULT_ANNOTATION_DURATION_MS, parseOverlayAnnotation } from '../src/shared/tools';
import type { ComputerAction, DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const ROOT = join(__dirname, '..');

const TEST_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

function makeLoop(
  responses: AgentTurnResponse[],
  opts: {
    settingsPatch?: Partial<SpaceDiveSettings>;
    executor?: ActionExecutor;
  } = {},
) {
  let settings: SpaceDiveSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    dryRun: true,
    actionSpeed: 'fast',
    ...opts.settingsPatch,
  };
  let turnIdx = 0;
  const executor = opts.executor ?? new ActionExecutor();
  const adapter: TurnModelAdapter = {
    profile: settings.providers[0],
    async runTurn(_req: AgentTurnRequest): Promise<AgentTurnResponse> {
      return responses[turnIdx++] ?? { text: '', toolCalls: [] };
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
      displayId: 'd1',
      base64: 'ZmFrZQ==',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      capturedAt: Date.now(),
    }),
    resolveDisplay: () => TEST_DISPLAY,
    executor,
    onSnapshot: () => undefined,
    createAdapter: () => adapter,
  });
  return { loop, executor, getTurnCount: () => turnIdx };
}

describe('SpaceDive v3 audit fixes & Benson-inspired upgrades', () => {
  describe('1. Notes & Teach annotations: default expiry (15-30s), auto-clear, visible close affordance', () => {
    it('default-expires show_note and Teach marks between 15s and 30s when durationSec is omitted', () => {
      expect(DEFAULT_ANNOTATION_DURATION_MS).toBeGreaterThanOrEqual(15_000);
      expect(DEFAULT_ANNOTATION_DURATION_MS).toBeLessThanOrEqual(30_000);

      const now = Date.now();
      const note = parseOverlayAnnotation(
        { id: 'n1', name: 'show_note', args: { x: 500, y: 300, text: 'Click File -> Save' } },
        'note_1',
        DEFAULT_SETTINGS.overlayStyle,
      );
      expect(note?.expiresAt).toBeDefined();
      const noteTtl = (note!.expiresAt ?? 0) - now;
      expect(noteTtl).toBeGreaterThanOrEqual(15_000);
      expect(noteTtl).toBeLessThanOrEqual(31_000);

      for (const tool of ['draw_circle', 'draw_rect', 'draw_arrow', 'spotlight'] as const) {
        const ann = parseOverlayAnnotation(
          { id: tool, name: tool, args: { x: 200, y: 200, endX: 400, endY: 400, radius: 40 } },
          `${tool}_1`,
          DEFAULT_SETTINGS.overlayStyle,
        );
        expect(ann?.expiresAt).toBeDefined();
        const ttl = (ann!.expiresAt ?? 0) - now;
        expect(ttl).toBeGreaterThanOrEqual(15_000);
        expect(ttl).toBeLessThanOrEqual(31_000);
      }
    });

    it('auto-clears notes on new task, /new, and stopSession, and renders always-visible close affordance', async () => {
      const { loop, executor } = makeLoop([
        {
          text: 'Here is a tip.',
          toolCalls: [
            { id: 'n1', name: 'show_note', args: { x: 400, y: 200, text: 'Old tip' } },
            { id: 'f1', name: 'finish', args: { summary: 'Showed tip' } },
          ],
        },
        {
          text: 'Second task complete.',
          toolCalls: [{ id: 'f2', name: 'finish', args: { summary: 'Done second task' } }],
        },
      ]);

      await loop.sendUserText('Explain the toolbar');
      expect(loop.getSnapshot().annotations.some((a) => a.text === 'Old tip')).toBe(true);

      // Render note in OverlayLayer and prove always-visible dismiss affordance renders cleanly
      const html = renderToStaticMarkup(
        React.createElement(OverlayLayer, {
          annotations: loop.getSnapshot().annotations,
          cursor: loop.getSnapshot().cursor,
          onDismiss: () => undefined,
        }),
      );
      expect(html).toContain('aria-label="Dismiss note"');
      expect(html).toContain('always-visible');

      // Starting a new unrelated task auto-clears the old note
      await loop.sendUserText('Check my inbox');
      expect(loop.getSnapshot().annotations.some((a) => a.text === 'Old tip')).toBe(false);

      // Adding a note then calling /new clears it
      await loop.sendUserText('/new');
      expect(loop.getSnapshot().annotations).toHaveLength(0);

      // Adding a note then calling stopSession clears it
      const runTool = (
        loop as unknown as {
          executeSingleTool: (call: { id: string; name: string; args: Record<string, unknown> }, sig: AbortSignal) => Promise<unknown>;
        }
      ).executeSingleTool.bind(loop);
      await runTool({ id: 'n2', name: 'show_note', args: { x: 300, y: 300, text: 'Temporary' } }, new AbortController().signal);
      expect(loop.getSnapshot().annotations.some((a) => a.text === 'Temporary')).toBe(true);
      await loop.stopSession('Stopped');
      expect(loop.getSnapshot().annotations).toHaveLength(0);
      executor.dispose();
    });
  });

  describe('2. Voice no-mic: one message only, immediate text restore, no retry spam, single Retry button', () => {
    it('restores text input immediately, deduplicates repeated errors, and renders exactly one Retry button', async () => {
      const { loop, executor } = makeLoop([]);
      await loop.setInputMode('voice');
      expect(loop.getSnapshot().inputMode).toBe('voice');
      expect(loop.getSnapshot().muted).toBe(false);

      // Simulate repeated mic failures (e.g. from React effect / rapid re-fire)
      loop.reportVoiceError('No microphone detected.');
      loop.reportVoiceError('No microphone detected.');
      loop.reportVoiceError('No microphone detected.');

      const snap = loop.getSnapshot();
      expect(snap.inputMode).toBe('text');
      expect(snap.muted).toBe(true);
      expect(snap.voiceError).toBe(true);
      expect(snap.canRetry).toBe(false);

      // Strictly ONE transcript message — zero spam
      const voiceMsgs = snap.transcript.filter((t) => /voice unavailable/i.test(t.text));
      expect(voiceMsgs).toHaveLength(1);

      // Render HudStepPill UI and prove exactly ONE Retry button renders (no duplicate Retry or competing Settings)
      const html = renderToStaticMarkup(
        React.createElement(HudStepPill, {
          snap,
          onStop: () => undefined,
          onExtendSteps: () => undefined,
          onResume: () => undefined,
          onRetryTurn: () => undefined,
          onRetryVoice: () => undefined,
          onOpenSettings: () => undefined,
        }),
      );
      const retryMatches = html.match(/>Retry</g) ?? [];
      expect(retryMatches).toHaveLength(1);
      expect(html).not.toContain('>Settings<');
      executor.dispose();
    });
  });

  describe('3. Drawing in paint apps: dense continuous drag interpolation & setup-step cap with stop+report', () => {
    it('interpolates long drags into many small steps (~4px per step, far above 10) across OS drivers', () => {
      expect(computeContinuousDragSteps({ x: 100, y: 100 }, { x: 500, y: 100 })).toBe(100);
      expect(computeContinuousDragSteps({ x: 100, y: 100 }, { x: 180, y: 100 })).toBe(24);
      expect(computeContinuousDragSteps({ x: 0, y: 0 }, { x: 1200, y: 800 }, 180)).toBe(180);

      const winSrc = readFileSync(join(ROOT, 'src/main/input/windows.ts'), 'utf8');
      const macSrc = readFileSync(join(ROOT, 'src/main/input/macos.ts'), 'utf8');
      const linSrc = readFileSync(join(ROOT, 'src/main/input/linux.ts'), 'utf8');
      expect(winSrc).toContain('computeContinuousDragSteps');
      expect(macSrc).toContain('computeContinuousDragSteps');
      expect(linSrc).toContain('computeContinuousDragSteps');
      expect(isPaintAppDrawingRequest('Draw a house in MS Paint')).toBe(true);
      expect(isPaintAppDrawingRequest('Draw a scoreboard on screen')).toBe(false);
    });

    it('stops and reports honestly if a paint-app drawing task burns PAINT_MAX_SETUP_STEPS with 0 drag strokes', async () => {
      const setupTurns: AgentTurnResponse[] = Array.from({ length: PAINT_MAX_SETUP_STEPS + 2 }, (_, i) => ({
        text: `Setup click ${i + 1}`,
        toolCalls: [{ id: `s_${i}`, name: 'click', args: { x: 100 + i * 20, y: 80, label: `Tool ${i + 1}` } }],
      }));
      const { loop, executor, getTurnCount } = makeLoop(setupTurns);

      await loop.sendUserText('Draw a cat in MS Paint');
      const snap = loop.getSnapshot();
      expect(getTurnCount()).toBe(PAINT_MAX_SETUP_STEPS);
      expect(snap.state).toBe('paused');
      expect(snap.statusLine.toLowerCase()).toContain('no drawing stroke');
      expect(
        snap.transcript.some((t) => t.role === 'assistant' && /no drawing stroke/i.test(t.text)),
      ).toBe(true);
      executor.dispose();
    });
  });

  describe('4. Safety Deny: Resume button renders in UI and status message matches UI', () => {
    it('renders clickable Resume button after Safety Deny and message mentions Resume', async () => {
      const { loop, executor } = makeLoop([
        {
          text: '',
          toolCalls: [{ id: 'del1', name: 'click', args: { x: 700, y: 600, label: 'Delete permanently' } }],
        },
        {
          text: '',
          toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Done' } }],
        },
      ]);

      const runPromise = loop.sendUserText('Delete old project');
      await new Promise((r) => setTimeout(r, 30));
      const pending = loop.getSnapshot().pendingConfirmation;
      expect(pending).toBeDefined();

      loop.resolveConfirmation(pending!.id, 'deny');
      await runPromise;

      const snap = loop.getSnapshot();
      expect(snap.state).toBe('paused');
      expect(snap.canResume).toBe(true);
      expect(snap.statusLine).toContain('Resume');

      // Render HudStepPill and verify Resume button actually appears in DOM markup
      const html = renderToStaticMarkup(
        React.createElement(HudStepPill, {
          snap,
          onStop: () => undefined,
          onExtendSteps: () => undefined,
          onResume: () => undefined,
          onRetryTurn: () => undefined,
          onRetryVoice: () => undefined,
          onOpenSettings: () => undefined,
        }),
      );
      expect(html).toContain('>Resume</button>');
      expect(html).toContain('Action denied — click Resume');
      executor.dispose();
    });
  });

  describe('5. focus_app not-found: reports not installed, lists alternatives, forbids web/consent substitution', () => {
    it('formats explicit not-installed message with installed alternatives and strict no-web / no-consent rule', () => {
      const msg = formatAppNotInstalledMessage('Adobe Photoshop', ['Paint (mspaint)', 'GIMP']);
      expect(msg).toContain('not installed');
      expect(msg).toContain('Paint (mspaint), GIMP');
      expect(msg).toContain('Do NOT substitute a web version');
      expect(msg).toContain('first-run, consent, cookie, or sign-in prompts');
    });
  });

  describe('6. Takeover: deterministic system-mode pause, drag-endpoint immunity, Resume, and parked-mode behaviour', () => {
    it('pauses on human move in system mode, never pauses at agent drag endpoints, resumes cleanly, and bypasses in parked mode', async () => {
      let physicalCursor = { x: 500, y: 500 };
      const executed: ComputerAction[] = [];
      const mockNative: InputDriver = {
        name: 'mock-native-takeover',
        async isAvailable() {
          return true;
        },
        async execute(action: ComputerAction, _display: DisplayInfo, _opts: ExecuteOptions) {
          executed.push(action);
          if (action.type === 'drag') {
            // Simulate OS cursor moving to exact drag endpoint
            physicalCursor = {
              x: Math.round((action.endX ?? 0.5) * 1919),
              y: Math.round((action.endY ?? 0.5) * 1079),
            };
          } else if (action.type === 'click') {
            physicalCursor = {
              x: Math.round((action.x ?? 0.5) * 1919),
              y: Math.round((action.y ?? 0.5) * 1079),
            };
          }
        },
      };

      let takeoverCount = 0;
      const executor = new ActionExecutor({
        getPhysicalCursor: () => physicalCursor,
        onHumanTakeover: () => {
          takeoverCount++;
        },
      });
      (executor as unknown as { nativeDriver: InputDriver }).nativeDriver = mockNative;

      const sig = new AbortController().signal;

      // 1) Agent drag in system mode -> updates baseline to drag endpoint; subsequent action NEVER falsely pauses!
      const dragRes = await executor.run(
        { type: 'drag', x: 0.2, y: 0.2, endX: 0.7, endY: 0.6 },
        TEST_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'system',
          humanInputPriority: true,
          signal: sig,
        },
      );
      expect(dragRes.supersededByHuman).toBe(false);

      const followClick = await executor.run(
        { type: 'click', x: 0.7, y: 0.6 },
        TEST_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'system',
          humanInputPriority: true,
          signal: sig,
        },
      );
      expect(followClick.supersededByHuman).toBe(false);
      expect(takeoverCount).toBe(0);

      // 2) After grace window expires, human physically moves mouse > 200px in SYSTEM mode -> MUST pause!
      (executor as unknown as { lastPlacedAt: number }).lastPlacedAt = Date.now() - 2000;
      physicalCursor = { x: 100, y: 100 };

      const pausedRes = await executor.run(
        { type: 'click', x: 0.5, y: 0.5 },
        TEST_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'system',
          humanInputPriority: true,
          signal: sig,
        },
      );
      expect(pausedRes.supersededByHuman).toBe(true);
      expect(takeoverCount).toBe(1);

      // 3) In PARKED mode, moving the user's physical mouse does NOT pause (user's physical pointer stays free)
      const parkedRes = await executor.run(
        { type: 'click', x: 0.5, y: 0.5 },
        TEST_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'parked',
          humanInputPriority: true,
          signal: sig,
        },
      );
      expect(parkedRes.supersededByHuman).toBe(false);

      // 4) Full AgentLoop mid-task takeover + Resume: Turn 1 establishes baseline, human moves mouse before Turn 2 -> pauses -> Resume finishes cleanly
      let midTurn = 0;
      const takeoverAdapter: TurnModelAdapter = {
        profile: DEFAULT_SETTINGS.providers[0],
        async runTurn(): Promise<AgentTurnResponse> {
          midTurn++;
          if (midTurn === 1) {
            return {
              text: 'Step 1 click',
              toolCalls: [{ id: 'c1', name: 'click', args: { x: 800, y: 700, label: 'Step 1' } }],
            };
          }
          if (midTurn === 2) {
            // Simulate human moving physical mouse after grace period expires before Step 2 executes
            (executor as unknown as { lastPlacedAt: number }).lastPlacedAt = Date.now() - 2000;
            physicalCursor = { x: 40, y: 40 };
            return {
              text: 'Step 2 click',
              toolCalls: [{ id: 'c2', name: 'click', args: { x: 820, y: 720, label: 'Step 2' } }],
            };
          }
          return {
            text: 'Finishing after resume',
            toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Resumed and completed' } }],
          };
        },
      };
      let loopSettings: SpaceDiveSettings = {
        ...structuredClone(DEFAULT_SETTINGS),
        dryRun: false,
        actionSpeed: 'fast',
        inputDriver: 'native',
        cursorStyle: { ...DEFAULT_SETTINGS.cursorStyle!, pointerMode: 'system' },
        safety: { ...DEFAULT_SETTINGS.safety, humanInputPriority: true },
      };
      const loop = new AgentLoop({
        getSettings: () => loopSettings,
        updateSettings: (p) => {
          loopSettings = { ...loopSettings, ...p };
          return loopSettings;
        },
        getMemory: () => [],
        captureFrame: async () => ({
          displayId: 'd1',
          base64: 'ZmFrZQ==',
          mimeType: 'image/jpeg',
          width: 1280,
          height: 720,
          capturedAt: Date.now(),
        }),
        resolveDisplay: () => TEST_DISPLAY,
        executor,
        onSnapshot: () => undefined,
        createAdapter: () => takeoverAdapter,
      });

      await loop.sendUserText('Click target');
      expect(loop.getSnapshot().state).toBe('paused');
      expect(loop.getSnapshot().canResume).toBe(true);
      expect(loop.getSnapshot().statusLine).toContain('moved the mouse');

      await loop.resumeSession();
      expect(loop.getSnapshot().statusLine).toContain('Resumed and completed');
      executor.dispose();
    });
  });

  describe('7. Done claims: finish requires execution evidence for multi-step tasks; honest inability allowed', () => {
    it('rejects premature finish() with 0 executed actions on multi-step tasks, then allows honest inability or verified work', async () => {
      expect(isMultiStepActionRequest('Open Notepad and write hello world')).toBe(true);
      expect(isHonestInabilitySummary('Cannot complete: Photoshop is not installed.')).toBe(true);
      expect(isHonestInabilitySummary('Successfully drew the house in Paint!')).toBe(false);

      const { loop, executor, getTurnCount } = makeLoop([
        // Turn 1: model falsely claims Done without executing a single action!
        {
          text: 'All done!',
          toolCalls: [{ id: 'f_fake', name: 'finish', args: { summary: 'Opened Notepad and wrote hello world!' } }],
        },
        // Turn 2: forced to either act or admit inability honestly
        {
          text: 'Actually I cannot do that.',
          toolCalls: [
            {
              id: 'f_honest',
              name: 'finish',
              args: { summary: 'Cannot complete because Notepad is not installed on this machine.' },
            },
          ],
        },
      ]);

      await loop.sendUserText('Open Notepad and write hello world');
      expect(getTurnCount()).toBe(2);
      expect(loop.getSnapshot().transcript.some((t) => /blocked unverified finish/i.test(t.text))).toBe(true);
      expect(loop.getSnapshot().statusLine).toContain('Cannot complete');
      executor.dispose();
    });
  });

  describe('8. README Download & Benson-inspired PrivacyShield + instant commands', () => {
    it('restores README Download to Setup + portable current version (0.1.15) and documents parked mode', () => {
      const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
      const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
      expect(readme).toContain(`SpaceDive-Setup-${pkg.version}.exe`);
      expect(readme).toContain(`SpaceDive-${pkg.version}-portable.exe`);
      expect(readme).not.toContain('SpaceDive-0.1.12.exe');
      expect(readme).toContain('Independent (Parked) mode');
    });

    it('redacts API keys, JWTs, SSNs, and card numbers locally before uploading UI tree context', async () => {
      const raw =
        'Key: sk-1234567890abcdefghij1234 JWT: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890 SSN: 123-45-6789 Card: 4532 1488 0343 6467';
      const cleaned = redactSensitiveText(raw);
      expect(cleaned).not.toContain('sk-1234567890');
      expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(cleaned).not.toContain('123-45-6789');
      expect(cleaned).not.toContain('4532 1488');
      expect(cleaned).toContain('[REDACTED_API_KEY]');
      expect(cleaned).toContain('[REDACTED_JWT]');
      expect(cleaned).toContain('[REDACTED_SSN]');
      expect(cleaned).toContain('[REDACTED_CARD]');

      expect(parseInstantCommand('tile left')).toEqual(expect.objectContaining({ kind: 'hotkey' }));
      expect(parseInstantCommand('new tab')).toEqual(expect.objectContaining({ kind: 'hotkey' }));
      expect(parseInstantCommand('close tab')).toEqual(expect.objectContaining({ kind: 'hotkey' }));
    });

    it('uses 120Hz cursor-anchored setPosition dragging with pointer capture and drag-lock guards', () => {
      const winSrc = readFileSync(join(ROOT, 'src/main/windows.ts'), 'utf8');
      const appSrc = readFileSync(join(ROOT, 'src/renderer/hud/App.tsx'), 'utf8');
      const idxSrc = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');

      expect(winSrc).toContain('class HudDragTracker');
      expect(winSrc).toContain('screen.getCursorScreenPoint()');
      expect(winSrc).toContain('win.setPosition(next.x, next.y, false)');
      expect(appSrc).toContain('setPointerCapture');
      expect(appSrc).toContain('isDraggingRef.current = true');
      expect(appSrc).toContain('spaceDive.startHudDrag()');
      expect(idxSrc).toContain("ipcMain.on('sd:hud-drag-start'");
      expect(idxSrc).toContain('if (hudDrag.isDragging) return;');
    });
  });
});
