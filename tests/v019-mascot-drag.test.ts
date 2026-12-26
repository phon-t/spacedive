import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SpaceDiveStore } from '../src/main/agent/store';
import { makePaletteFromHue, MASCOT_SWATCHES, resolveMascotPalette } from '../src/renderer/components/FlameSkullCanvas';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'spacedive-v019-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('v0.1.9 Flame Skull mascot & draggable HUD position', () => {
  it('ships complete default mascot config with flameOff=false and 6 built-in swatches', () => {
    expect(DEFAULT_SETTINGS.mascot).toEqual({
      palette: 'crimson',
      hue: 352,
      intensity: 1.0,
      eyeStyle: 'oval',
      flameOff: false,
      paused: false,
    });
    expect(MASCOT_SWATCHES).toHaveLength(6);
  });

  it('persists partial mascot updates (incl. flameOff core-only mode) and dragged hudPosition', () => {
    const dir = makeTempDir();
    const store = new SpaceDiveStore(dir);

    store.updateSettings({
      mascot: { ...store.getSettings().mascot!, eyeStyle: 'spikey', flameOff: true },
      hudPosition: { x: 420, y: 84 },
    });

    const reloaded = new SpaceDiveStore(dir).getSettings();
    expect(reloaded.mascot?.eyeStyle).toBe('spikey');
    expect(reloaded.mascot?.flameOff).toBe(true);
    expect(reloaded.mascot?.palette).toBe('crimson');
    expect(reloaded.hudPosition).toEqual({ x: 420, y: 84 });
  });

  it('resolves named and custom-hue mascot palettes accurately', () => {
    const blue = resolveMascotPalette({ ...DEFAULT_SETTINGS.mascot!, palette: 'blue' });
    expect(blue.name).toBe('Cerulean');

    const custom = resolveMascotPalette({ ...DEFAULT_SETTINGS.mascot!, palette: 'custom', hue: 190 });
    expect(custom.id).toBe('custom');
    expect(custom.name).toBe('Custom 190°');
    expect(custom.core).toEqual([255, 255, 255]);

    const huePal = makePaletteFromHue(45, 'Amber Custom');
    expect(huePal.hue).toBe(45);
    expect(huePal.name).toBe('Amber Custom');
  });

  it('updates build/icon.png and build/icon.ico with the Flame Skull PNG/ICO headers', () => {
    const root = resolve(process.cwd());
    const iconPng = readFileSync(resolve(root, 'build/icon.png'));
    expect(iconPng.subarray(0, 4).toString('hex')).toBe('89504e47');
    expect(iconPng.length).toBeGreaterThan(10_000);

    const iconIco = readFileSync(resolve(root, 'build/icon.ico'));
    expect(iconIco.readUInt16LE(0)).toBe(0);
    expect(iconIco.readUInt16LE(2)).toBe(1);
    expect(iconIco.readUInt16LE(4)).toBe(5);
  });
});
