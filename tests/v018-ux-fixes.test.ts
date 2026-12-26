import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  nativeImage: {
    createFromDataURL: (url: string) => ({ url, isEmpty: () => !url.startsWith('data:image/png;base64,') }),
  },
}));

import { AgentLoop } from '../src/main/agent/loop';
import { focusOrLaunchApp } from '../src/main/input/app-switcher';
import { ActionExecutor } from '../src/main/input/executor';
import { APP_ICON_PNG_DATA_URL, TRAY_ICON_PNG_DATA_URL } from '../src/main/tray-icon';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { getToolsForMode, parseOverlayAnnotation, SPACEDIVE_TOOLS } from '../src/shared/tools';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Test',
  width: 1280,
  height: 720,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
};

describe('v0.1.8 UX fixes: tray icons, hide shortcut, screen speech & rich text tools', () => {
  it('embeds real PNG tray and app icons (never SVG data URLs) plus valid build/icon.png and icon.ico', () => {
    expect(TRAY_ICON_PNG_DATA_URL.startsWith('data:image/png;base64,')).toBe(true);
    expect(APP_ICON_PNG_DATA_URL.startsWith('data:image/png;base64,')).toBe(true);

    const pngBuf = Buffer.from(TRAY_ICON_PNG_DATA_URL.replace('data:image/png;base64,', ''), 'base64');
    expect(pngBuf.subarray(0, 4).toString('hex')).toBe('89504e47');

    const root = resolve(process.cwd());
    const iconPng = readFileSync(resolve(root, 'build/icon.png'));
    expect(iconPng.subarray(0, 4).toString('hex')).toBe('89504e47');

    const iconIco = readFileSync(resolve(root, 'build/icon.ico'));
    expect(iconIco.readUInt16LE(0)).toBe(0);
    expect(iconIco.readUInt16LE(2)).toBe(1);
    expect(iconIco.readUInt16LE(4)).toBeGreaterThanOrEqual(4);
  });

  it('defines toggleHud global shortcut and autoCollapse hover logo defaults', () => {
    expect(DEFAULT_SETTINGS.hotkeys.toggleHud).toBe('CommandOrControl+Shift+H');
    expect(DEFAULT_SETTINGS.hudAppearance?.autoCollapse).toBe(true);
  });

  it('parses rich font/size/expand/opacity/duration fields and registers update_annotation', () => {
    expect(SPACEDIVE_TOOLS.some((t) => t.name === 'update_annotation')).toBe(true);

    const ann = parseOverlayAnnotation(
      {
        id: 'tc1',
        name: 'show_note',
        args: {
          x: 400,
          y: 300,
          text: 'Hello screen',
          fontSize: 28,
          fontFamily: 'serif',
          fontWeight: 'bold',
          maxWidth: 520,
          padding: 16,
          opacity: 0.92,
          durationSec: 6,
        },
      },
      'note_1',
      DEFAULT_SETTINGS.overlayStyle,
    );

    expect(ann).not.toBeNull();
    expect(ann?.fontSize).toBe(28);
    expect(ann?.fontFamily).toBe('serif');
    expect(ann?.fontWeight).toBe('bold');
    expect(ann?.maxWidth).toBe(520);
    expect(ann?.padding).toBe(16);
    expect(ann?.opacity).toBe(0.92);
    expect(ann?.expiresAt).toBeGreaterThan(Date.now());
  });

  it('writes white-backed auto-erasing speech text directly on screen and updates notes via update_annotation', async () => {
    let settings: SpaceDiveSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      dryRun: true,
      actionSpeed: 'fast',
    };
    let turn = 0;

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
      createAdapter: () => ({
        profile: settings.providers[0],
        async runTurn() {
          turn++;
          if (turn === 1) {
            return {
              text: 'Writing a note for you.',
              toolCalls: [
                {
                  id: 'n1',
                  name: 'show_note',
                  args: { x: 500, y: 400, text: 'Draft title', fontSize: 16, fontFamily: 'sans' },
                },
              ],
            };
          }
          if (turn === 2) {
            return {
              text: '',
              toolCalls: [
                {
                  id: 'u1',
                  name: 'update_annotation',
                  args: { target: 'note', scale: 1.5, fontFamily: 'handwriting', fontWeight: 'bold' },
                },
                {
                  id: 'f1',
                  name: 'finish',
                  args: { summary: 'Expanded and switched font!' },
                },
              ],
            };
          }
          return { text: 'Done', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('Write Draft title, then make it bigger and handwriting');
    const snap = loop.getSnapshot();
    const note = snap.annotations.find((a) => a.kind === 'note' && !a.isSpeech);
    const speech = snap.annotations.find((a) => a.isSpeech);

    expect(note).toBeDefined();
    expect(note?.fontFamily).toBe('handwriting');
    expect(note?.fontWeight).toBe('bold');
    expect(note?.fontSize).toBe(24);

    expect(speech).toBeDefined();
    expect(speech?.background).toBe('#ffffff');
    expect(speech?.textColor).toBe('#111827');
    expect(speech?.text).toBe('Expanded and switched font!');
    expect(speech?.expiresAt).toBeGreaterThan(Date.now());

    // Calling showSpeechOnScreen replaces the previous speech bubble instead of stacking
    loop.showSpeechOnScreen('Fresh reply');
    const speeches = loop.getSnapshot().annotations.filter((a) => a.isSpeech);
    expect(speeches).toHaveLength(1);
    expect(speeches[0].text).toBe('Fresh reply');
  });

  it('registers focus_app only in Act mode and executes cleanly in dry-run', async () => {
    expect(getToolsForMode('act').some((t) => t.name === 'focus_app')).toBe(true);
    expect(getToolsForMode('teach').some((t) => t.name === 'focus_app')).toBe(false);

    const empty = await focusOrLaunchApp('   ', { dryRun: true });
    expect(empty.ok).toBe(false);

    const ok = await focusOrLaunchApp('Chrome', { dryRun: true, launchIfMissing: true });
    expect(ok.ok).toBe(true);
    expect(ok.matchedTitle).toBe('Chrome');
  });
});
