import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mapCropCoordToFull,
  normalizeZoomRegion,
  overlayClickMarkerBGRA,
  overlayCoordinateGridBGRA,
  pickGridStep,
} from '../src/main/agent/grounding';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { normToPhysicalPx } from '../src/main/input/types';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS, MODEL_SPEED_PROFILES } from '../src/shared/defaults';
import { getToolsForMode, summarizeToolCall } from '../src/shared/tools';
import type { CaptureFrame, DisplayInfo } from '../src/shared/types';

const tempPaths: string[] = [];

afterEach(() => {
  while (tempPaths.length > 0) {
    const p = tempPaths.pop()!;
    rmSync(p, { recursive: true, force: true });
  }
});

describe('v0.2.0 precision & visual grounding', () => {
  it('maps normalized coordinates to exact physical pixels on scaled Windows displays', () => {
    const laptop150: DisplayInfo = {
      id: '1',
      label: 'Primary 150%',
      width: 1280,
      height: 720,
      scaleFactor: 1.5,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
    };
    const center = normToPhysicalPx(0.5, 0.5, laptop150);
    expect(center.x).toBe(960);
    expect(center.y).toBe(540);
    const corner = normToPhysicalPx(1, 1, laptop150);
    expect(corner).toEqual({ x: 1919, y: 1079 });

    // Respects explicit physicalBounds for mixed-DPI multi-monitor setups
    const secondary: DisplayInfo = {
      id: '2',
      label: 'External 100%',
      width: 1920,
      height: 1080,
      scaleFactor: 1,
      isPrimary: false,
      bounds: { x: 1280, y: 0, width: 1920, height: 1080 },
      physicalBounds: { x: 1920, y: 0, width: 1920, height: 1080 },
    };
    expect(normToPhysicalPx(0, 0, secondary)).toEqual({ x: 1920, y: 0 });
    expect(normToPhysicalPx(1, 1, secondary)).toEqual({ x: 3839, y: 1079 });
  });

  it('normalizes zoom_region bounds, maps crop coordinates back to full-screen, and draws grid/crosshair overlays', () => {
    const region = normalizeZoomRegion({ x1: 300, y1: 200, x2: 100, y2: 50 });
    expect(region).toEqual({ x1: 100, y1: 50, x2: 300, y2: 200 });

    const tiny = normalizeZoomRegion({ x1: 500, y1: 500, x2: 505, y2: 505 });
    expect(tiny.x2 - tiny.x1).toBeGreaterThanOrEqual(40);
    expect(tiny.y2 - tiny.y1).toBeGreaterThanOrEqual(40);

    expect(mapCropCoordToFull(500, 500, region)).toEqual({ x: 200, y: 125 });
    expect(pickGridStep(120)).toBe(20);
    expect(pickGridStep(220)).toBe(25);
    expect(pickGridStep(400)).toBe(50);
    expect(pickGridStep(800)).toBe(100);

    const w = 160;
    const h = 120;
    const buf = new Uint8Array(w * h * 4).fill(255);
    overlayCoordinateGridBGRA(buf, w, h, region);
    const changedGrid = buf.some((v, idx) => idx % 4 !== 3 && v !== 255);
    expect(changedGrid).toBe(true);

    const buf2 = new Uint8Array(w * h * 4).fill(20);
    overlayClickMarkerBGRA(buf2, w, h, 0.5, 0.5);
    const centerIdx = (60 * w + 80) * 4;
    // Verify magenta crosshair pixels exist near center arm
    const rightArmIdx = (60 * w + 86) * 4;
    expect(buf2[rightArmIdx + 2]).toBeGreaterThan(200); // R
    expect(buf2[centerIdx + 3]).toBe(20); // gap left clear inside crosshair center
  });

  it('uses sharp capture resolution profiles and exposes zoom_region in both modes', () => {
    expect(MODEL_SPEED_PROFILES.default.maxCaptureWidth).toBeGreaterThanOrEqual(1440);
    expect(MODEL_SPEED_PROFILES.default.jpegQuality).toBeGreaterThanOrEqual(82);
    expect(getToolsForMode('act').some((t) => t.name === 'zoom_region')).toBe(true);
    expect(getToolsForMode('teach').some((t) => t.name === 'zoom_region')).toBe(true);
    expect(
      summarizeToolCall({ id: 'z1', name: 'zoom_region', args: { x1: 100, y1: 50, x2: 300, y2: 200, label: 'Toolbar' } }),
    ).toContain('Zoom region "Toolbar"');

    const ocSrc = readFileSync(join(process.cwd(), 'src/main/providers/openai-compat.ts'), 'utf8');
    expect(ocSrc).toContain("latest.name === 'zoom_region'");
    expect(ocSrc).toContain("'high'");
  });

  it('AgentLoop executes zoom_region and passes markPoint crosshair marker after clicks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v020-loop-'));
    tempPaths.push(dir);
    const store = new SpaceDiveStore(dir);
    store.updateSettings({ dryRun: true, inputDriver: 'mock' });

    const captureFrame = vi.fn(
      async (_id: string | undefined, _speed: string, _mark?: { x: number; y: number }): Promise<CaptureFrame> => ({
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        width: 1280,
        height: 720,
        displayId: '1',
        capturedAt: Date.now(),
      }),
    );
    const captureRegion = vi.fn(
      async (): Promise<CaptureFrame> => ({
        base64: 'em9vbQ==',
        mimeType: 'image/png',
        width: 640,
        height: 480,
        displayId: '1',
        capturedAt: Date.now(),
      }),
    );

    let turn = 0;
    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (p) => store.updateSettings(p),
      getMemory: () => store.getMemory(),
      captureFrame,
      captureRegion,
      resolveDisplay: () => ({
        id: '1',
        label: 'Primary',
        width: 1280,
        height: 720,
        scaleFactor: 1,
        isPrimary: true,
        bounds: { x: 0, y: 0, width: 1280, height: 720 },
      }),
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [{ id: 'tc_zoom', name: 'zoom_region', args: { x1: 0, y1: 0, x2: 400, y2: 300 } }],
            };
          }
          if (turn === 2) {
            return {
              text: '',
              toolCalls: [{ id: 'tc_click', name: 'click', args: { x: 250, y: 120, label: 'Save icon' } }],
            };
          }
          return {
            text: 'Done',
            toolCalls: [{ id: 'tc_done', name: 'finish', args: { summary: 'Clicked Save' } }],
          };
        },
      }),
    });

    await loop.sendUserText('Click Save');

    expect(captureRegion).toHaveBeenCalledTimes(1);
    expect(captureRegion).toHaveBeenCalledWith(undefined, { x1: 0, y1: 0, x2: 400, y2: 300 });
    expect(captureFrame).toHaveBeenCalledWith(undefined, 'default', { x: 0.25, y: 0.12 });
  });
});

describe('v0.2.0 settings-persistence regression tests', () => {
  it('Bug 2: deleted built-in provider stays deleted after restart, while truly new presets still appear', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v020-del-builtin-'));
    tempPaths.push(dir);
    const store1 = new SpaceDiveStore(dir);
    const initialCount = store1.getSettings().providers.length;
    expect(store1.getSettings().providers.some((p) => p.id === 'ollama-local')).toBe(true);

    // Delete built-in Ollama preset
    const withoutOllama = store1.getSettings().providers.filter((p) => p.id !== 'ollama-local');
    store1.updateSettings({ providers: withoutOllama });
    expect(store1.getSettings().removedProviderIds).toContain('ollama-local');

    // Reopen fresh store on the same profile directory
    const store2 = new SpaceDiveStore(dir);
    const reloaded = store2.getSettings().providers;
    expect(reloaded.length).toBe(initialCount - 1);
    expect(reloaded.some((p) => p.id === 'ollama-local')).toBe(false);

    // Simulate a config missing BOTH a deliberately removed preset (ollama-local)
    // AND a newly shipped preset not in removedProviderIds (lmstudio-local)
    const configPath = join(dir, 'spacedive-config.json');
    const disk = JSON.parse(readFileSync(configPath, 'utf8'));
    disk.settings.providers = disk.settings.providers.filter((p: { id: string }) => p.id !== 'lmstudio-local');
    disk.settings.removedProviderIds = ['ollama-local'];
    writeFileSync(configPath, JSON.stringify(disk, null, 2), 'utf8');

    const store3 = new SpaceDiveStore(dir);
    const afterUpgrade = store3.getSettings().providers;
    expect(afterUpgrade.some((p) => p.id === 'ollama-local')).toBe(false);
    expect(afterUpgrade.some((p) => p.id === 'lmstudio-local')).toBe(true);
    expect(afterUpgrade.length).toBe(DEFAULT_PROVIDERS.length - 1);
  });

  it('Bug 3: unwritable config path throws from updateSettings and rolls back in-memory state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-v020-readonly-'));
    tempPaths.push(dir);
    // Point the store at a regular FILE instead of a directory so mkdir/write fails!
    const fileInsteadOfDir = join(dir, 'not-a-dir');
    writeFileSync(fileInsteadOfDir, 'blocking file', 'utf8');

    const store = new SpaceDiveStore(fileInsteadOfDir);
    expect(store.getSettings().theme).toBe(DEFAULT_SETTINGS.theme);

    expect(() => store.updateSettings({ theme: 'light' })).toThrow(/Failed to save settings/i);
    // In-memory state must NOT claim unpersisted value is saved!
    expect(store.getSettings().theme).toBe(DEFAULT_SETTINGS.theme);

    // Fresh store on the same path also reads the original value
    const fresh = new SpaceDiveStore(fileInsteadOfDir);
    expect(fresh.getSettings().theme).toBe(DEFAULT_SETTINGS.theme);

    // Memory writes must also throw and roll back
    expect(() => store.addMemory('should fail')).toThrow(/Failed to save settings/i);
    expect(store.getMemory()).toEqual([]);
  });

  it('Bug 1 guard: SettingsApp cancels stale pending debounced writes before commits/deletes and handles write failures', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/settings/SettingsApp.tsx'), 'utf8');
    expect(src).toContain('cancelPendingSave()');
    expect(src).toContain('pendingPatchRef');
    expect(src).toContain('setSaveError(');
    expect(src).toContain('Save failed');
    expect(src).toContain('Retry');
  });
});
