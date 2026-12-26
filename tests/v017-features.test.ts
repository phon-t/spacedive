import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { resolveCursorColors } from '../src/renderer/overlay/VirtualCursor';
import { DEFAULT_SETTINGS, HUD_WIDTH_PX } from '../src/shared/defaults';
import type { DisplayInfo } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Test',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'spacedive-v017-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.1.7 onboarding, customization & virtual cursor', () => {
  it('ships first-run onboarding default, slim HUD bar default, and Skydive pointer defaults', () => {
    expect(DEFAULT_SETTINGS.onboardingComplete).toBe(false);
    expect(DEFAULT_SETTINGS.accentPreset).toBe('monochrome');
    expect(DEFAULT_SETTINGS.cursorStyle).toEqual({
      shape: 'skydive',
      size: 'md',
      look: 'obsidian',
      customColor: '#18181b',
      showLabel: true,
      showRipple: true,
      showTrail: true,
    });
    expect(DEFAULT_SETTINGS.hudAppearance).toEqual({
      width: 'slim',
      opacity: 0.88,
      corner: 'pill',
      autoCollapse: true,
    });
    expect(HUD_WIDTH_PX.slim).toBeLessThan(HUD_WIDTH_PX.standard);
    expect(HUD_WIDTH_PX.standard).toBeLessThan(HUD_WIDTH_PX.wide);
  });

  it('keeps onboarding active for fresh installs and skips it for upgraded existing configs', () => {
    const freshDir = makeTempDir();
    const freshStore = new SpaceDiveStore(freshDir);
    expect(freshStore.getSettings().onboardingComplete).toBe(false);

    const upgradeDir = makeTempDir();
    writeFileSync(
      join(upgradeDir, 'spacedive-config.json'),
      JSON.stringify({
        settings: {
          theme: 'light',
          mode: 'teach',
        },
        memory: [],
      }),
      'utf8',
    );
    const upgradedStore = new SpaceDiveStore(upgradeDir);
    expect(upgradedStore.getSettings().onboardingComplete).toBe(true);
    expect(upgradedStore.getSettings().theme).toBe('light');
    expect(upgradedStore.getSettings().cursorStyle?.shape).toBe('skydive');
  });

  it('merges partial cursorStyle and hudAppearance updates cleanly and persists them', () => {
    const dir = makeTempDir();
    const store = new SpaceDiveStore(dir);

    store.updateSettings({
      onboardingComplete: true,
      accentPreset: 'emerald',
      cursorStyle: {
        ...store.getSettings().cursorStyle!,
        shape: 'crosshair',
        size: 'lg',
      },
      hudAppearance: {
        ...store.getSettings().hudAppearance!,
        corner: 'rounded',
      },
    });

    const reloaded = new SpaceDiveStore(dir).getSettings();
    expect(reloaded.onboardingComplete).toBe(true);
    expect(reloaded.accentPreset).toBe('emerald');
    expect(reloaded.cursorStyle?.shape).toBe('crosshair');
    expect(reloaded.cursorStyle?.size).toBe('lg');
    expect(reloaded.cursorStyle?.look).toBe('obsidian');
    expect(reloaded.cursorStyle?.showTrail).toBe(true);
    expect(reloaded.hudAppearance?.corner).toBe('rounded');
    expect(reloaded.hudAppearance?.width).toBe('slim');
    expect(reloaded.hudAppearance?.opacity).toBe(0.88);
  });

  it('resolves virtual cursor colors with dry-run dashed ghost override and custom hex contrast', () => {
    const simulated = resolveCursorColors(
      { ...DEFAULT_SETTINGS.cursorStyle!, look: 'emerald' },
      'act',
      true,
    );
    expect(simulated.dash).toBe('3 2');
    expect(simulated.fill).toContain('rgba(');

    const amber = resolveCursorColors(
      { ...DEFAULT_SETTINGS.cursorStyle!, look: 'amber' },
      'act',
      false,
    );
    expect(amber.fill).toBe('#d97706');
    expect(amber.dash).toBeUndefined();

    const customLight = resolveCursorColors(
      { ...DEFAULT_SETTINGS.cursorStyle!, look: 'custom', customColor: '#f8fafc' },
      'act',
      false,
    );
    expect(customLight.stroke).toBe('#18181b');

    const customDark = resolveCursorColors(
      { ...DEFAULT_SETTINGS.cursorStyle!, look: 'custom', customColor: '#111827' },
      'act',
      false,
    );
    expect(customDark.stroke).toBe('#f4f4f5');
  });

  it('exposes configured cursorStyle on AgentLoop snapshots', () => {
    let settings = structuredClone(DEFAULT_SETTINGS);
    settings.cursorStyle = {
      ...settings.cursorStyle!,
      shape: 'ring',
      look: 'cobalt',
      size: 'xl',
    };

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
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
    });

    const snap = loop.getSnapshot();
    expect(snap.cursorStyle).toEqual(settings.cursorStyle);
  });
});
