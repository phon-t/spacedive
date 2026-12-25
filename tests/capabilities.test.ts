import { describe, expect, it } from 'vitest';
import { FrameDiffDetector } from '../src/main/agent/frame-diff';
import { BUILTIN_MACROS } from '../src/shared/macros';
import { filterSlashCommands, parseSlashCommand } from '../src/shared/slash';
import { parseOverlayAnnotation } from '../src/shared/tools';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

describe('SpaceDive v2 capabilities', () => {
  it('detects unchanged vs changed frames in memory with FrameDiffDetector', () => {
    const det = new FrameDiffDetector();
    const frameA = {
      base64: Buffer.alloc(1024, 10).toString('base64'),
      mimeType: 'image/jpeg' as const,
      width: 1280,
      height: 720,
      displayId: 'd1',
      capturedAt: 1,
    };
    const frameB = {
      ...frameA,
      base64: Buffer.alloc(1024, 10).toString('base64'),
      capturedAt: 2,
    };
    const frameC = {
      ...frameA,
      base64: Buffer.alloc(1024, 220).toString('base64'),
      capturedAt: 3,
    };

    expect(det.hasChanged(frameA)).toBe(true);
    expect(det.hasChanged(frameB)).toBe(false);
    expect(det.skippedCount).toBe(1);
    expect(det.hasChanged(frameC)).toBe(true);
  });

  it('parses and autocompletes slash commands', () => {
    expect(parseSlashCommand('/note amber')).toEqual({ command: '/note', arg: 'amber' });
    expect(parseSlashCommand('/clear')).toEqual({ command: '/clear', arg: '' });
    expect(parseSlashCommand('hello world')).toBeNull();

    const hits = filterSlashCommands('/sp');
    expect(hits.some((h) => h.command === '/spotlight')).toBe(true);
    expect(hits.some((h) => h.command === '/speed')).toBe(true);
  });

  it('parses spotlight annotations and exposes built-in macros', () => {
    const spot = parseOverlayAnnotation(
      { id: 's1', name: 'spotlight', args: { x: 200, y: 300, radius: 90, label: 'Mask' } },
      'ann_s1',
      DEFAULT_SETTINGS.overlayStyle,
    );
    expect(spot?.kind).toBe('spotlight');
    expect(spot?.label).toBe('Mask');
    expect(BUILTIN_MACROS.length).toBeGreaterThanOrEqual(4);
  });
});
