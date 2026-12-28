import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseInstantCommand } from '../src/main/agent/instant';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import type { ExecuteOptions, InputDriver } from '../src/main/input/types';
import {
  BUILTIN_VECTOR_ICONS,
  buildArrowGeometry,
  pointsToSmoothSvgPath,
  scaleNormalizedSvgPath,
} from '../src/renderer/overlay/ink-math';
import { ACTION_SPEED_PROFILES, DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk } from '../src/shared/safety';
import { SPACEDIVE_TOOLS, parseCanvasElements, summarizeToolCall } from '../src/shared/tools';
import type { ComputerAction, DisplayInfo, OverlayAnnotation, PointerMode } from '../src/shared/types';

const ROOT = join(__dirname, '..');

const MOCK_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

describe('v0.3.0 Skydive-grade upgrades', () => {
  describe('Zero-blink compositor guards', () => {
    it('never toggles setContentProtection or hudWin.setOpacity(0) inside capture/input loops', () => {
      const indexSrc = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');
      const winSrc = readFileSync(join(ROOT, 'src/main/windows.ts'), 'utf8');

      const captureSection = indexSrc.slice(
        indexSrc.indexOf('async function withHiddenForCapture'),
        indexSrc.indexOf('async function withHiddenForCapture') + 1200,
      );
      expect(captureSection).not.toContain('setContentProtection(true)');
      expect(captureSection).not.toContain('setOpacity(0)');

      const inputSection = indexSrc.slice(
        indexSrc.indexOf('async function withInputTargetReady'),
        indexSrc.indexOf('async function withInputTargetReady') + 1000,
      );
      expect(inputSection).not.toContain('hudWin.setOpacity(0)');

      const resizeSection = winSrc.slice(
        winSrc.indexOf('export function resizeHudHeight'),
        winSrc.indexOf('export function resizeHudHeight') + 900,
      );
      expect(resizeSection).not.toContain('setResizable(true)');
      expect(resizeSection).not.toContain('setResizable(false)');
    });
  });

  describe('Independent parked virtual cursor', () => {
    it('defaults to parked pointer mode and skips OS mouse moves on hover in parked mode', async () => {
      expect(DEFAULT_SETTINGS.cursorStyle?.pointerMode ?? 'parked').toBe('parked');
      expect(DEFAULT_SETTINGS.hudAppearance?.emblem ?? 'mascot').toBe('mascot');

      const executed: Array<{ action: ComputerAction; pointerMode?: PointerMode }> = [];
      const mockNative: InputDriver = {
        name: 'mock-native-parked',
        async isAvailable() {
          return true;
        },
        async execute(action: ComputerAction, _display: DisplayInfo, opts: ExecuteOptions) {
          executed.push({ action, pointerMode: opts.pointerMode });
        },
      };

      const cursorEvents: Array<{ x: number; y: number; pointerMode?: PointerMode; glideMs?: number }> = [];
      const executor = new ActionExecutor({
        onCursorUpdate: (c) =>
          cursorEvents.push({ x: c.x, y: c.y, pointerMode: c.pointerMode, glideMs: c.glideMs }),
      });
      // Inject our spy native driver so we can verify OS driver calls cleanly.
      (executor as unknown as { nativeDriver: InputDriver }).nativeDriver = mockNative;

      const ac = new AbortController();

      // Hover in parked mode updates overlay virtual cursor ONLY without touching OS pointer
      await executor.run(
        { type: 'move_mouse', x: 0.5, y: 0.3 },
        MOCK_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'parked',
          humanInputPriority: true,
          signal: ac.signal,
        },
      );
      expect(executed).toHaveLength(0);
      expect(cursorEvents.length).toBeGreaterThan(0);
      expect(cursorEvents[0].pointerMode).toBe('parked');

      // Click in parked mode passes pointerMode: 'parked' to OS driver for atomic restore
      await executor.run(
        { type: 'click', x: 0.6, y: 0.4 },
        MOCK_DISPLAY,
        {
          speed: 'fast',
          driverMode: 'native',
          dryRun: false,
          pointerMode: 'parked',
          humanInputPriority: true,
          signal: ac.signal,
        },
      );
      expect(executed).toHaveLength(1);
      expect(executed[0].pointerMode).toBe('parked');
      executor.dispose();
    });

    it('implements atomic cursor save/restore and key_burst in Windows, macOS, and Linux drivers', () => {
      const winSrc = readFileSync(join(ROOT, 'src/main/input/windows.ts'), 'utf8');
      const macSrc = readFileSync(join(ROOT, 'src/main/input/macos.ts'), 'utf8');
      const linSrc = readFileSync(join(ROOT, 'src/main/input/linux.ts'), 'utf8');

      expect(winSrc).toContain('GetCursorPos');
      expect(winSrc).toContain('ClickAt');
      expect(winSrc).toContain("case 'key_burst':");

      expect(macSrc).toContain('CGEventGetLocation');
      expect(macSrc).toContain('CGWarpMouseCursorPosition');
      expect(macSrc).toContain("case 'key_burst':");

      expect(linSrc).toContain('getXdoMouseLocation');
      expect(linSrc).toContain("case 'key_burst':");
    });
  });

  describe('Glass & Ink Canvas math and tools', () => {
    it('smooths polyline points into Catmull-Rom cubic Bezier curves', () => {
      const pts = [
        { x: 0.1, y: 0.5 },
        { x: 0.3, y: 0.2 },
        { x: 0.6, y: 0.7 },
        { x: 0.9, y: 0.4 },
      ];
      const d = pointsToSmoothSvgPath(pts, 1000, 500, { smooth: true, closed: false });
      expect(d.startsWith('M 100 250')).toBe(true);
      expect(d).toContain(' C ');
      const closed = pointsToSmoothSvgPath(pts, 1000, 500, { smooth: true, closed: true });
      expect(closed.endsWith(' Z')).toBe(true);
    });

    it('builds crisp curved and straight arrow geometries in pixel space', () => {
      const curved = buildArrowGeometry(0.1, 0.2, 0.5, 0.2, 1000, 1000, 3, true);
      expect(curved.shaftD).toContain(' Q ');
      expect(curved.headPoints.split(' ')).toHaveLength(3);

      const straight = buildArrowGeometry(0.1, 0.2, 0.5, 0.2, 1000, 1000, 3, false);
      expect(straight.shaftD).toContain(' L ');
    });

    it('scales normalized 0..1000 SVG paths cleanly and includes rock/paper/scissors vector icons', () => {
      const scaled = scaleNormalizedSvgPath('M 100 200 L 500 500 Z', 1920, 1080);
      expect(scaled).toContain('192.0');
      expect(scaled).toContain('216.0');
      expect(scaled).toContain('960.0');
      expect(scaled).toContain('540.0');

      expect(BUILTIN_VECTOR_ICONS.rock).toBeDefined();
      expect(BUILTIN_VECTOR_ICONS.paper).toBeDefined();
      expect(BUILTIN_VECTOR_ICONS.scissors).toBeDefined();
      expect(BUILTIN_VECTOR_ICONS.trophy).toBeDefined();
    });

    it('declares new Skydive tools and parses draw_canvas elements accurately', () => {
      const names = new Set(SPACEDIVE_TOOLS.map((t) => t.name));
      for (const expected of [
        'press_keys_burst',
        'watch_screen',
        'confirm_action',
        'show_badge',
        'draw_canvas',
      ]) {
        expect(names.has(expected)).toBe(true);
      }

      const parsed = parseCanvasElements(
        {
          groupId: 'rps',
          replaceGroup: true,
          elements: [
            { id: 'p1', kind: 'badge', x: 200, y: 120, title: 'Luke', value: '2', color: '#38bdf8' },
            { id: 'ic1', kind: 'icon', x: 200, y: 260, iconName: 'scissors', radius: 34, color: '#38bdf8' },
            { id: 'arr1', kind: 'arrow', x: 260, y: 260, x2: 700, y2: 260, curved: true },
          ],
        },
        DEFAULT_SETTINGS.overlayStyle,
      );
      expect(parsed.groupId).toBe('rps');
      expect(parsed.replaceGroup).toBe(true);
      expect(parsed.items).toHaveLength(3);
      expect(parsed.items[0].kind).toBe('badge');
      expect(parsed.items[0].badgeValue).toBe('2');
      expect(parsed.items[0].groupId).toBe('rps');
      expect(parsed.items[1].iconName).toBe('scissors');
      expect(parsed.items[2].curved).toBe(true);

      expect(
        summarizeToolCall({ id: '1', name: 'press_keys_burst', args: { keys: ['Right', 'Down', 'Left'] } }),
      ).toContain('(3)');
      expect(
        summarizeToolCall({ id: '2', name: 'draw_canvas', args: { elements: [{}, {}] } }),
      ).toContain('2 elements');
    });

    it('treats new overlay, watch, and confirmation tools as safe without blocking', () => {
      for (const name of ['draw_canvas', 'show_badge', 'watch_screen', 'confirm_action', 'update_annotation']) {
        const risk = assessToolCallRisk({ id: 't1', name, args: {} }, DEFAULT_SETTINGS.safety);
        expect(risk.requiresConfirm).toBe(false);
      }
    });
  });

  describe('High-speed execution, instant voice commands, and voice confirmation', () => {
    it('matches instant zero-LLM editing & navigation commands', () => {
      const undo = parseInstantCommand('undo');
      expect(undo?.kind).toBe('hotkey');
      expect(undo && undo.kind === 'hotkey' && undo.keys[1]).toBe('z');

      const goBack = parseInstantCommand('go back');
      expect(goBack?.kind).toBe('hotkey');

      expect(parseInstantCommand('redo')?.kind).toBe('hotkey');
      expect(parseInstantCommand('copy')?.kind).toBe('hotkey');
      expect(parseInstantCommand('paste')?.kind).toBe('hotkey');
      expect(parseInstantCommand('scroll left')).toEqual(
        expect.objectContaining({ kind: 'scroll', dy: 0 }),
      );
    });

    it('uses ultra-low latency pacing in balanced and fast profiles', () => {
      expect(ACTION_SPEED_PROFILES.balanced.preClickPauseMs).toBe(0);
      expect(ACTION_SPEED_PROFILES.balanced.postActionDelayMs).toBeLessThanOrEqual(20);
      expect(ACTION_SPEED_PROFILES.fast.postActionDelayMs).toBeLessThanOrEqual(8);
    });

    it('supports Skydive-style voice/text approval and anchored coordinates on pendingConfirmation', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sd-v030-'));
      const store = new SpaceDiveStore(dir);
      store.updateSettings({ dryRun: false, inputDriver: 'mock' });
      const executor = new ActionExecutor();
      const loop = new AgentLoop({
        getSettings: () => store.getSettings(),
        updateSettings: (p) => store.updateSettings(p),
        getMemory: () => store.getMemory(),
        resolveDisplay: () => MOCK_DISPLAY,
        executor,
        captureFrame: async () => ({
          displayId: 'd1',
          dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
          base64: '/9j/4AAQ',
          mimeType: 'image/jpeg' as const,
          width: 1280,
          height: 720,
          dhash: '0000000000000000',
          capturedAt: Date.now(),
        }),
        onSnapshot: () => undefined,
      });

      const execPromise = (
        loop as unknown as {
          executeSingleTool: (
            call: { id: string; name: string; args: Record<string, unknown> },
            signal: AbortSignal,
          ) => Promise<{ ok: boolean; output: string }>;
        }
      ).executeSingleTool(
        {
          id: 'tc_send',
          name: 'click',
          args: { x: 820, y: 640, label: 'Send email' },
        },
        new AbortController().signal,
      );

      await new Promise((r) => setTimeout(r, 15));
      const snap = loop.getSnapshot();
      expect(snap.state).toBe('awaiting_confirm');
      expect(snap.pendingConfirmation?.x).toBeCloseTo(0.82, 2);
      expect(snap.pendingConfirmation?.y).toBeCloseTo(0.64, 2);

      // Approve via natural speech/text ("okay yeah go ahead and send it")
      await loop.sendUserText('okay yeah go ahead and send it');
      const result = await execPromise;
      expect(result.ok).toBe(true);
      expect(result.output).toContain('Click');
      executor.dispose();
    });

    it('upserts show_badge annotations in place by ID without creating duplicates', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sd-v030-badge-'));
      const store = new SpaceDiveStore(dir);
      const executor = new ActionExecutor();
      const loop = new AgentLoop({
        getSettings: () => store.getSettings(),
        updateSettings: (p) => store.updateSettings(p),
        getMemory: () => store.getMemory(),
        resolveDisplay: () => MOCK_DISPLAY,
        executor,
        captureFrame: async () => ({
          displayId: 'd1',
          dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
          base64: '/9j/4AAQ',
          mimeType: 'image/jpeg' as const,
          width: 1280,
          height: 720,
          dhash: '0000000000000000',
          capturedAt: Date.now(),
        }),
        onSnapshot: () => undefined,
      });

      const runTool = (
        loop as unknown as {
          executeSingleTool: (
            call: { id: string; name: string; args: Record<string, unknown> },
            signal: AbortSignal,
          ) => Promise<{ ok: boolean; output: string }>;
        }
      ).executeSingleTool.bind(loop);
      const sig = new AbortController().signal;

      await runTool(
        { id: 'b1', name: 'show_badge', args: { id: 'player_luke', title: 'Luke', value: '0', x: 250, y: 140 } },
        sig,
      );
      await runTool(
        { id: 'b2', name: 'show_badge', args: { id: 'player_luke', title: 'Luke', value: '1', x: 250, y: 140 } },
        sig,
      );

      const badges = loop.getSnapshot().annotations.filter((a: OverlayAnnotation) => a.id === 'player_luke');
      expect(badges).toHaveLength(1);
      expect(badges[0].badgeValue).toBe('1');
      executor.dispose();
    });

    it('exits watch_screen early when visual frame changes', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sd-v030-watch-'));
      const store = new SpaceDiveStore(dir);
      const executor = new ActionExecutor();
      const frames = ['A'.repeat(256), 'Z'.repeat(256)];
      const captureFrame = vi.fn(async () => {
        const b64 = frames.shift() ?? 'Z'.repeat(256);
        return {
          displayId: 'd1',
          dataUrl: `data:image/jpeg;base64,${b64}`,
          base64: b64,
          mimeType: 'image/jpeg' as const,
          width: 1280,
          height: 720,
          capturedAt: Date.now(),
        };
      });

      const loop = new AgentLoop({
        getSettings: () => store.getSettings(),
        updateSettings: (p) => store.updateSettings(p),
        getMemory: () => store.getMemory(),
        resolveDisplay: () => MOCK_DISPLAY,
        executor,
        captureFrame,
        onSnapshot: () => undefined,
      });

      const runTool = (
        loop as unknown as {
          executeSingleTool: (
            call: { id: string; name: string; args: Record<string, unknown> },
            signal: AbortSignal,
          ) => Promise<{ ok: boolean; output: string }>;
        }
      ).executeSingleTool.bind(loop);

      const out = await runTool(
        { id: 'w1', name: 'watch_screen', args: { timeoutSec: 2, reason: 'waiting for hand throw' } },
        new AbortController().signal,
      );
      expect(out.ok).toBe(true);
      expect(out.output.toLowerCase()).toContain('change');
      expect(captureFrame.mock.calls.length).toBeGreaterThanOrEqual(2);
      executor.dispose();
    });
  });
});
