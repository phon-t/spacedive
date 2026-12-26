import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { SpaceDiveStore } from '../src/main/agent/store';
import { ActionExecutor } from '../src/main/input/executor';
import { isNewerVersion, parseSha256Sums, selectPlatformAsset } from '../src/main/updater';
import { encodePcm16ToWav, transcribeSpeech } from '../src/main/voice/stt';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk } from '../src/shared/safety';
import type { DisplayInfo, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: '1',
  label: 'Primary',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

describe('v0.1.13 friend testing fixes & upstream click_element sync', () => {
  it('defaults screen-share visibility to visible and migrates legacy configs once while preserving user toggles', () => {
    expect(DEFAULT_SETTINGS.privacy.excludeOverlayFromCapture).toBe(false);

    const dir = mkdtempSync(join(tmpdir(), 'sd-v0113-'));
    try {
      // Simulate a pre-v0.1.13 saved config where the old default (true) was persisted.
      writeFileSync(
        join(dir, 'spacedive-config.json'),
        JSON.stringify({
          settings: {
            privacy: {
              ephemeralMediaOnly: true,
              saveTranscriptHistory: false,
              excludeOverlayFromCapture: true,
              blockedWindowPatterns: ['1Password'],
            },
          },
          memory: [],
        }),
        'utf8',
      );

      const store1 = new SpaceDiveStore(dir);
      expect(store1.getSettings().privacy.excludeOverlayFromCapture).toBe(false);
      expect(store1.getSettings().privacy.screenShareDefaultV2Applied).toBe(true);

      // User explicitly turns screen-share hiding back ON — must persist across restarts.
      store1.updateSettings({
        privacy: { ...store1.getSettings().privacy, excludeOverlayFromCapture: true },
      });
      const store2 = new SpaceDiveStore(dir);
      expect(store2.getSettings().privacy.excludeOverlayFromCapture).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('guards destructive click_element actions with the safety gate (synced from upstream v0.1.12)', async () => {
    const risk = assessToolCallRisk(
      { id: 'c1', name: 'click_element', args: { ref: 1, label: 'Delete account permanently' } },
      DEFAULT_SETTINGS.safety,
      '',
    );
    expect(risk.requiresConfirm).toBe(true);
    expect(risk.category).toBe('destructive_file');

    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.safety.confirmTimeoutSec = 0;
    const focusCalls: Array<{ isKeyboard?: boolean; hasPoint: boolean }> = [];
    let turn = 0;

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (patch) => {
        settings = { ...settings, ...patch };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      readUiTree: async () => ({
        ok: true,
        platform: 'linux',
        windowTitle: 'Test',
        elements: [
          {
            ref: 1,
            role: 'button',
            name: 'Delete forever',
            enabled: true,
            x: 500,
            y: 500,
            bounds: { x1: 450, y1: 480, x2: 550, y2: 520 },
          },
        ],
        message: '#1 [button] "Delete forever" @ (500, 500)',
      }),
      withInputTargetReady: async (opts, fn) => {
        focusCalls.push({ isKeyboard: opts.isKeyboard, hasPoint: Boolean(opts.point) });
        return fn();
      },
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [{ id: 't1', name: 'read_ui_tree', args: { query: 'delete' } }],
            };
          }
          if (turn === 2) {
            // Deliberately omit label — AgentLoop must enrich it from lastUiElements (#1 "Delete forever")!
            return {
              text: '',
              toolCalls: [{ id: 't2', name: 'click_element', args: { ref: 1 } }],
            };
          }
          return { text: 'Done.', toolCalls: [] };
        },
      }),
    });

    const p = loop.sendUserText('delete it');
    // Wait until the safety gate triggers for click_element #1.
    await vi.waitFor(() => {
      expect(loop.getSnapshot().state).toBe('awaiting_confirm');
    });
    expect(loop.getSnapshot().pendingConfirmation?.actionName).toBe('click_element');
    // Focus-yield guard ran before read_ui_tree.
    expect(focusCalls.some((c) => c.isKeyboard)).toBe(true);
    // Deny to finish cleanly.
    loop.resolveConfirmation(loop.getSnapshot().pendingConfirmation!.id, 'deny');
    await p;
  });

  it('calls withInputTargetReady before keyboard shortcuts/typing so SpaceDive never types into its own chat', async () => {
    let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
    settings.dryRun = true;
    const events: string[] = [];
    let turn = 0;

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (patch) => {
        settings = { ...settings, ...patch };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => ({
        base64: 'AAA=',
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        displayId: '1',
        capturedAt: Date.now(),
      }),
      withInputTargetReady: async (opts, fn) => {
        events.push(opts.isKeyboard ? 'yield-kb' : 'yield-ptr');
        return fn();
      },
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
      createAdapter: (profile) => ({
        profile,
        runTurn: async () => {
          turn++;
          if (turn === 1) {
            return {
              text: '',
              toolCalls: [
                { id: 'h1', name: 'hotkey', args: { keys: ['ctrl', 'l'] } },
                { id: 't1', name: 'type_text', args: { text: 'https://twitter.com' } },
              ],
            };
          }
          return { text: 'Navigated.', toolCalls: [] };
        },
      }),
    });

    await loop.sendUserText('go to twitter');
    expect(events).toEqual(['yield-kb', 'yield-kb']);
  });

  it('encodes valid WAV headers and transcribes via configured STT provider', async () => {
    const pcm = Buffer.alloc(16000 * 2); // 1s silence PCM16
    const wav = encodePcm16ToWav(pcm, 16000);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.byteLength).toBe(44 + pcm.byteLength);

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: 'open twitter' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', mockFetch);
    try {
      const s = structuredClone(DEFAULT_SETTINGS);
      const openai = s.providers.find((p) => p.id === 'openai-compat-default')!;
      openai.apiKey = 'sk-test-key';
      const res = await transcribeSpeech(pcm.toString('base64'), 16000, s);
      expect(res.ok).toBe(true);
      expect(res.text).toBe('open twitter');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports voice errors visibly instead of pretending to listen silently', () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: () => settings,
      getMemory: () => [],
      captureFrame: async () => {
        throw new Error('unused');
      },
      resolveDisplay: () => TEST_DISPLAY,
      executor: new ActionExecutor({}),
      onSnapshot: () => undefined,
    });
    loop.reportVoiceError('Microphone permission denied.');
    const snap = loop.getSnapshot();
    expect(snap.lastError).toBe('Microphone permission denied.');
    expect(snap.transcript.some((t) => t.text.includes('Microphone permission denied.'))).toBe(true);
  });

  it('compares semver, picks best platform update asset, and parses SHA256SUMS', () => {
    expect(isNewerVersion('0.1.13', '0.1.12')).toBe(true);
    expect(isNewerVersion('v0.2.0', '0.1.12')).toBe(true);
    expect(isNewerVersion('0.1.12', '0.1.12')).toBe(false);
    expect(isNewerVersion('0.1.11', '0.1.12')).toBe(false);

    const assets = [
      { name: 'SpaceDive-0.1.13-portable.exe', size: 100, browser_download_url: 'https://example.com/p.exe' },
      { name: 'SpaceDive-Setup-0.1.13.exe', size: 120, browser_download_url: 'https://example.com/s.exe' },
      { name: 'SpaceDive-0.1.13-arm64.dmg', size: 150, browser_download_url: 'https://example.com/m.dmg' },
      { name: 'SpaceDive-0.1.13.AppImage', size: 130, browser_download_url: 'https://example.com/l.AppImage' },
    ];
    expect(selectPlatformAsset(assets, 'win32', 'x64')?.name).toBe('SpaceDive-Setup-0.1.13.exe');
    expect(selectPlatformAsset(assets, 'darwin', 'arm64')?.name).toBe('SpaceDive-0.1.13-arm64.dmg');
    expect(selectPlatformAsset(assets, 'linux', 'x64')?.name).toBe('SpaceDive-0.1.13.AppImage');

    const hash = 'a'.repeat(64);
    const parsed = parseSha256Sums(`${hash}  SpaceDive-Setup-0.1.13.exe\n`);
    expect(parsed.get('SpaceDive-Setup-0.1.13.exe')).toBe(hash);
  });
});
