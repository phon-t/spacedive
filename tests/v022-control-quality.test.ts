import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroundingCache } from '../src/main/agent/grounding-cache';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import {
  computeBitmapDelta,
  computeEncodedFrameDelta,
  waitUntilStill,
} from '../src/main/agent/visual-proof';
import { ActionExecutor } from '../src/main/input/executor';
import { formatUiTree } from '../src/main/input/ui-tree';
import { getToolsForMode, summarizeToolCall } from '../src/shared/tools';
import type { CaptureFrame } from '../src/shared/types';

const tempPaths: string[] = [];
afterEach(() => {
  while (tempPaths.length > 0) rmSync(tempPaths.pop()!, { recursive: true, force: true });
});

const display = {
  id: '1',
  label: 'Primary',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

describe('v0.2.2 computer control, precision & quality upgrades', () => {
  it('computes dirty-rect bitmap deltas, filters blinking carets, and settles with waitUntilStill', async () => {
    const w = 160;
    const h = 90;
    const base = new Uint8Array(w * h * 4).fill(30);
    const same = new Uint8Array(base);
    expect(computeBitmapDelta({ width: w, height: h, bgra: base }, { width: w, height: h, bgra: same }).changed).toBe(false);

    // Small noise below threshold should not count as change
    const noisy = new Uint8Array(base);
    noisy[0] = 36;
    expect(computeBitmapDelta({ width: w, height: h, bgra: base }, { width: w, height: h, bgra: noisy }).changed).toBe(false);

    // Blinking text caret (2px wide x 6px tall => 12/14400 = 0.00083, within caret bounding box)
    const caret = new Uint8Array(base);
    for (let y = 10; y < 16; y++) {
      for (let x = 20; x < 22; x++) {
        const i = (y * w + x) * 4;
        caret[i] = 255; caret[i + 1] = 255; caret[i + 2] = 255;
      }
    }
    const caretRes = computeBitmapDelta({ width: w, height: h, bgra: base }, { width: w, height: h, bgra: caret });
    expect(caretRes.changed).toBe(false);
    expect(caretRes.caretOnly).toBe(true);

    // Real menu opening rectangle detected with exact changedBox
    const menu = new Uint8Array(base);
    for (let y = 20; y < 60; y++) {
      for (let x = 80; x < 140; x++) {
        const i = (y * w + x) * 4;
        menu[i] = 240; menu[i + 1] = 240; menu[i + 2] = 240;
      }
    }
    const menuRes = computeBitmapDelta({ width: w, height: h, bgra: base }, { width: w, height: h, bgra: menu });
    expect(menuRes.changed).toBe(true);
    expect(menuRes.changedBox?.x1).toBeGreaterThanOrEqual(480);
    expect(menuRes.changedBox?.x2).toBeLessThanOrEqual(900);

    // Base64 fallback
    expect(computeEncodedFrameDelta('AAAA', 'AAAA').changed).toBe(false);
    expect(computeEncodedFrameDelta('AAAA', 'ZZZZ').changed).toBe(true);

    // waitUntilStill settles quickly once frames stop changing
    const seq = [1, 2, 2];
    let idx = 0;
    const settled = await waitUntilStill({
      capture: async () => seq[Math.min(idx++, seq.length - 1)],
      hasChanged: (a, b) => a !== b,
      pollMs: 5,
      maxWaitMs: 100,
    });
    expect(settled.settled).toBe(true);
    expect(settled.frame).toBe(2);
  });

  it('caches grounding targets with LRU eviction and invalidates automatically on screen change', () => {
    const cache = new GroundingCache(2);
    cache.set('frameA', 'Save', { x: 100, y: 50, label: 'Save', source: 'ui_tree' });
    cache.set('frameA', 'Cancel', { x: 200, y: 50, label: 'Cancel', source: 'ui_tree' });
    expect(cache.get('frameA', 'save')?.x).toBe(100); // refreshes Save as MRU
    cache.set('frameA', 'Open', { x: 300, y: 50, label: 'Open', source: 'ui_tree' }); // evicts Cancel
    expect(cache.get('frameA', 'Cancel')).toBeNull();
    expect(cache.get('frameA', 'Save')?.x).toBe(100);
    // Changing frame invalidates old entries automatically
    expect(cache.get('frameB_different_content', 'Save')).toBeNull();
    expect(cache.size).toBe(0);
  });

  it('exposes read_ui_tree and click_element, clicks exact OS centers, and warns on zero visual change', async () => {
    expect(getToolsForMode('act').some((t) => t.name === 'read_ui_tree')).toBe(true);
    expect(getToolsForMode('act').some((t) => t.name === 'click_element')).toBe(true);
    expect(getToolsForMode('teach').some((t) => t.name === 'read_ui_tree')).toBe(true);
    expect(getToolsForMode('teach').some((t) => t.name === 'click_element')).toBe(false);
    expect(summarizeToolCall({ id: 'u1', name: 'click_element', args: { ref: 2 } })).toBe('Click element #2');

    const formatted = formatUiTree({
      ok: true,
      platform: 'win32',
      windowTitle: 'Notepad',
      elements: [{ ref: 1, role: 'button', name: 'Save', enabled: true, x: 820, y: 88, bounds: { x1: 785, y1: 70, x2: 855, y2: 106 } }],
      message: '',
    });
    expect(formatted).toContain('#1 [button] "Save" @ (820, 88)');

    const dir = mkdtempSync(join(tmpdir(), 'sd-v022-ui-'));
    tempPaths.push(dir);
    const store = new SpaceDiveStore(dir);
    store.updateSettings({ dryRun: false, inputDriver: 'mock', actionSpeed: 'fast' });

    const exec = new ActionExecutor();
    const clickCoords: Array<{ x?: number; y?: number }> = [];
    const origRun = exec.run.bind(exec);
    vi.spyOn(exec, 'run').mockImplementation(async (action, d, opts) => {
      clickCoords.push({ x: action.x, y: action.y });
      return origRun(action, d, opts);
    });

    const captureFrame = vi.fn(async (): Promise<CaptureFrame> => ({
      base64: 'c2FtZV9mcmFtZQ==',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      displayId: '1',
      capturedAt: Date.now(),
      delta: { changed: false, diffRatio: 0 },
    }));

    const capturedOutputs: string[] = [];
    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (p) => store.updateSettings(p),
      getMemory: () => store.getMemory(),
      captureFrame,
      readUiTree: async () => ({
        ok: true,
        platform: 'win32',
        windowTitle: 'Test App',
        elements: [{ ref: 1, role: 'button', name: 'Submit', enabled: true, x: 750, y: 400, bounds: { x1: 700, y1: 380, x2: 800, y2: 420 } }],
        message: '#1 [button] "Submit" @ (750, 400)',
      }),
      resolveDisplay: () => display,
      executor: exec,
      onSnapshot: () => {},
      createAdapter: (profile) => ({
        profile,
        runTurn: async (req) => {
          for (const m of req.messages) {
            if (m.role === 'tool' && m.toolResults) {
              for (const tr of m.toolResults) capturedOutputs.push(tr.output);
            }
          }
          turn++;
          if (turn === 1) return { text: '', toolCalls: [{ id: 't1', name: 'read_ui_tree', args: {} }] };
          if (turn === 2) return { text: '', toolCalls: [{ id: 't2', name: 'click_element', args: { ref: 1 } }] };
          return { text: 'Done', toolCalls: [{ id: 't3', name: 'finish', args: { summary: 'Done' } }] };
        },
      }),
    });

    await loop.sendUserText('submit the form');
    expect(clickCoords[0]).toEqual({ x: 0.75, y: 0.4 });
    expect(capturedOutputs.some((o) => o.includes('Warning: no visual change detected'))).toBe(true);
  });

  it('verifies Windows clipboard paste, Linux single-spawn xdotool chains, and macOS CGEvent keyboard events', () => {
    const winSrc = readFileSync(join(process.cwd(), 'src/main/input/windows.ts'), 'utf8');
    expect(winSrc).toContain('Clipboard]::SetText');
    expect(winSrc).toContain('Clipboard]::GetText');
    expect(winSrc).toContain("SendWait('^v')");

    const linuxSrc = readFileSync(join(process.cwd(), 'src/main/input/linux.ts'), 'utf8');
    expect(linuxSrc).toContain("'mousemove', '--sync', String(x), String(y), 'click'");
    expect(linuxSrc).toContain("chain.push('mouseup', '1')");

    const macSrc = readFileSync(join(process.cwd(), 'src/main/input/macos.ts'), 'utf8');
    expect(macSrc).toContain('CGEventCreateKeyboardEvent');
    expect(macSrc).toContain('CGEventSetFlags');
  });
});
