import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { buildSystemPrompt } from '../src/main/agent/prompt';
import { SpaceDiveStore } from '../src/main/agent/store';
import { CrashLogger } from '../src/main/crash-logger';
import { ActionExecutor } from '../src/main/input/executor';
import type { AgentTurnRequest, AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { HudStepPill } from '../src/renderer/hud/App';
import { OverlayLayer } from '../src/renderer/overlay/OverlayLayer';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk } from '../src/shared/safety';
import { parseCanvasElements } from '../src/shared/tools';
import type { CaptureFrame, DisplayInfo, ProviderProfile, SessionSnapshot, SpaceDiveSettings } from '../src/shared/types';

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
    inputDriver: 'mock',
    dryRun: false,
    ...overrides,
  };
}

function makeFrame(base64: string, changed?: boolean): CaptureFrame {
  return {
    base64,
    mimeType: 'image/png',
    width: 1920,
    height: 1080,
    displayId: 'd1',
    capturedAt: Date.now(),
    ...(changed !== undefined ? { delta: { changed, diffRatio: changed ? 0.15 : 0 } } : {}),
  };
}

describe('SpaceDive v0.2.4 — Problem List v5 + UI Polish regression suite', () => {
  it('1. Safety bypass via terminal closed: typing rm, del, rmdir, format, shutdown, kill triggers confirmation regardless of route', () => {
    const cfg = DEFAULT_SETTINGS.safety;
    const destructiveCommands = [
      'rm secret.txt',
      'rm -f notes.md',
      'del report.docx',
      'erase temp.log',
      'rmdir old_folder',
      'Remove-Item ./foo.txt',
      'unlink test.txt',
      'format D:',
      'shutdown /s /t 0',
      'kill -9 4123',
      'taskkill /IM notepad.exe /F',
      'Stop-Process -Name chrome',
    ];
    for (const cmd of destructiveCommands) {
      const risk = assessToolCallRisk(
        { id: 'c1', name: 'type_text', args: { text: cmd } },
        cfg,
      );
      expect(risk.requiresConfirm, `Expected confirmation for typed shell command: "${cmd}"`).toBe(true);
      expect(risk.level).toBe('high');
    }

    // Benign normal typing should NOT falsely trigger confirmation
    const safeRisk = assessToolCallRisk(
      { id: 'c2', name: 'type_text', args: { text: 'hello world how are you today' } },
      cfg,
    );
    expect(safeRisk.requiresConfirm).toBe(false);
  });

  it('2. False finish claims blocked when focus miss produces zero visual change (!delta.changed)', async () => {
    let settings = makeSettings({
      safety: { ...DEFAULT_SETTINGS.safety, confirmHighRisk: false },
    });
    const snapshots: SessionSnapshot[] = [];
    let turn = 0;

    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(): Promise<AgentTurnResponse> {
        turn++;
        if (turn === 1) {
          // Agent types a command into an unfocused terminal (no visual change!)
          return {
            text: '',
            toolCalls: [
              { id: 't1', name: 'type_text', args: { text: 'echo done', label: 'Terminal' } },
            ],
          };
        }
        if (turn === 2) {
          // Agent falsely claims success despite zero visual change!
          return {
            text: 'The file was deleted.',
            toolCalls: [
              { id: 't2', name: 'finish', args: { summary: 'The file was deleted successfully.' } },
            ],
          };
        }
        // After rejection, agent reports honestly
        return {
          text: '',
          toolCalls: [
            {
              id: 't3',
              name: 'finish',
              args: { summary: 'Unable to verify deletion because the terminal window was not focused.' },
            },
          ],
        };
      },
    };

    const executor = new ActionExecutor();
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      // Return identical unchanged frame every time -> simulates terminal focus miss
      captureFrame: async () => makeFrame('UNCHANGED_FRAME_BASE64', false),
      resolveDisplay: () => FAKE_DISPLAY,
      executor,
      onSnapshot: (s) => snapshots.push(s),
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Delete temp.txt in terminal');
    const finalSnap = loop.getSnapshot();

    // Must have rejected turn 2's false finish claim and proceeded to turn 3
    expect(turn).toBe(3);
    const blockedEntries = finalSnap.transcript.filter((e) => e.status === 'blocked');
    expect(blockedEntries.length).toBe(1);
    expect(blockedEntries[0].text).toContain('Blocked unverified finish');
    // Item #5: Blocked notice MUST NOT repeat the answer text!
    expect(blockedEntries[0].text).not.toContain('The file was deleted successfully.');
    expect(finalSnap.statusLine).toContain('Unable to verify');
  });

  it('3. CrashLogger detects unclean previous exit (OOM/GPU/silent kill), records breadcrumb, and exposes tail for Diagnostics', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-crash-test-'));
    try {
      const firstRun = new CrashLogger(dir);
      // Simulate startup without clean exit (process killed silently / OOM)
      expect(firstRun.markStartup()).toBeNull();

      // Next startup MUST detect the unclean exit and log FATAL + recovery notice!
      const secondRun = new CrashLogger(dir);
      const recovered = secondRun.markStartup();
      expect(recovered).not.toBeNull();
      expect(recovered?.reason).toBe('unclean-previous-exit');
      expect(secondRun.getLastRecoveryNotice()).toContain('recovered from an unexpected exit');
      expect(secondRun.readTail()).toContain('recovered-from-crash-or-unclean-exit');

      // Clean exit removes lock so third startup starts clean
      secondRun.markCleanExit();
      const thirdRun = new CrashLogger(dir);
      expect(thirdRun.markStartup()).toBeNull();
      expect(thirdRun.getLastRecoveryNotice()).toBeUndefined();

      // Main process index.ts wires child-process-gone (GPU/OOM) + render-process-gone + auto-relaunch
      const mainSrc = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');
      expect(mainSrc).toContain("app.on('child-process-gone'");
      expect(mainSrc).toContain("app.on('render-process-gone'");
      expect(mainSrc).toContain('app.relaunch()');
      expect(mainSrc).toContain('crashLogger.markCleanExit()');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('4. Config apiKey, baseUrl, and model persist across save -> restart -> load even when env var exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-store-persist-'));
    const prevEnv = process.env.OPENAI_API_KEY;
    try {
      process.env.OPENAI_API_KEY = 'sk-env-overlay-key';
      const store1 = new SpaceDiveStore(dir);
      const initial = store1.getSettings();
      const updatedProviders = initial.providers.map((p) =>
        p.id === 'openai-compat-default'
          ? {
              ...p,
              apiKey: 'sk-user-persisted-secret-999',
              apiKeyFromEnv: false,
              baseUrl: 'https://custom-gateway.example.com/v1',
              model: 'gpt-6.3-astra',
            }
          : p,
      );
      store1.updateSettings({ providers: updatedProviders, activeProviderId: 'openai-compat-default' });

      // Simulate saving a different setting (e.g. theme or another provider) after restart
      const store2 = new SpaceDiveStore(dir);
      const loaded = store2.getSettings();
      const openai = loaded.providers.find((p) => p.id === 'openai-compat-default');
      expect(openai?.apiKey).toBe('sk-user-persisted-secret-999');
      expect(openai?.apiKeyFromEnv).toBe(false);
      expect(openai?.baseUrl).toBe('https://custom-gateway.example.com/v1');
      expect(openai?.model).toBe('gpt-6.3-astra');

      // Re-saving providers (even if an env-overlaid provider is in the list) must NOT strip the saved key
      store2.updateSettings({ providers: loaded.providers });
      const store3 = new SpaceDiveStore(dir);
      const reloaded = store3.getSettings().providers.find((p) => p.id === 'openai-compat-default');
      expect(reloaded?.apiKey).toBe('sk-user-persisted-secret-999');
      expect(reloaded?.baseUrl).toBe('https://custom-gateway.example.com/v1');
      expect(reloaded?.model).toBe('gpt-6.3-astra');
    } finally {
      if (prevEnv === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevEnv;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('5. Blocked unverified finish does not duplicate assistant answer text in transcript', async () => {
    let settings = makeSettings();
    let turn = 0;
    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(): Promise<AgentTurnResponse> {
        turn++;
        if (turn === 1) {
          return {
            text: 'I can see the cat sitting near the window.',
            toolCalls: [
              { id: 'f1', name: 'finish', args: { summary: 'I can see the cat sitting near the window.' } },
            ],
          };
        }
        return {
          text: 'I can see the cat sitting near the window.',
          toolCalls: [
            { id: 'f2', name: 'finish', args: { summary: 'Cannot open the missing app; I can see the cat sitting near the window.' } },
          ],
        };
      },
    };
    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => makeFrame('FRAME_1', true),
      resolveDisplay: () => FAKE_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Open Paint and draw a cat');
    const snap = loop.getSnapshot();
    const matchingAssistant = snap.transcript.filter(
      (e) => e.role === 'assistant' && e.text.includes('I can see the cat sitting near the window.'),
    );
    expect(matchingAssistant.length).toBe(1);
    const blocked = snap.transcript.filter((e) => e.status === 'blocked');
    expect(blocked.length).toBe(1);
    expect(blocked[0].text).not.toContain('I can see the cat sitting near the window.');
  });

  it('6. Real OS mouse hit-area fix: HUD initial height >= 140px and mousemove elementFromPoint syncs setHudInteractive', () => {
    const winSrc = readFileSync(join(ROOT, 'src/main/windows.ts'), 'utf8');
    const heightMatch = winSrc.match(/createHudWindow[\s\S]*?const height = (\d+);/);
    expect(heightMatch).not.toBeNull();
    expect(Number(heightMatch![1])).toBeGreaterThanOrEqual(140);

    const hudSrc = readFileSync(join(ROOT, 'src/renderer/hud/App.tsx'), 'utf8');
    expect(hudSrc).toContain('document.elementFromPoint(clientX, clientY)');
    expect(hudSrc).toContain('.sd-step-expand');
    expect(hudSrc).toContain('totalDist > 6');
  });

  it('7. Clean-start on launch defaults ON and honors --clean-start CLI flag', () => {
    expect(DEFAULT_SETTINGS.privacy.clearSessionOnLaunch).toBe(true);
    const mainSrc = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');
    expect(mainSrc).toContain('--clean-start');
    expect(mainSrc).toContain('clearSessionOnLaunch');
    expect(mainSrc).toContain('store.clearSession()');
  });

  it('8. Portrait draw_canvas hides element labels by default (toggleable) and prompt enforces face->hair->dress->details', () => {
    const parsedDefault = parseCanvasElements(
      {
        groupId: 'portrait',
        elements: [
          { kind: 'ellipse', x: 500, y: 400, rx: 90, ry: 110, fill: '#f1c27d', label: 'face' },
          { kind: 'circle', x: 465, y: 380, radius: 10, fill: '#222222', label: 'left eye' },
        ],
      },
      DEFAULT_SETTINGS.overlayStyle,
    );
    expect(parsedDefault.items.length).toBe(2);
    expect(parsedDefault.items.every((a) => a.showLabel === false)).toBe(true);

    // Rendering OverlayLayer with default showCanvasLabels=false must NOT show "face" or "left eye" chips!
    const htmlHidden = renderToStaticMarkup(
      createElement(OverlayLayer, {
        annotations: parsedDefault.items,
        cursor: { visible: false, x: 0.5, y: 0.5, mode: 'act' },
        showCanvasLabels: false,
        onDismiss: () => {},
      }),
    );
    expect(htmlHidden).not.toContain('sd-glass-tag');
    expect(htmlHidden).not.toContain('>face<');

    // Enabling toggle shows labels cleanly
    const htmlShown = renderToStaticMarkup(
      createElement(OverlayLayer, {
        annotations: parsedDefault.items,
        cursor: { visible: false, x: 0.5, y: 0.5, mode: 'act' },
        showCanvasLabels: true,
        onDismiss: () => {},
      }),
    );
    expect(htmlShown).toContain('sd-glass-tag');
    expect(htmlShown).toContain('>face<');

    const prompt = buildSystemPrompt({
      mode: 'act',
      settings: DEFAULT_SETTINGS,
      memory: [],
      screenWidth: 1920,
      screenHeight: 1080,
      platform: 'win32',
    });
    expect(prompt).toContain('face & head silhouette');
    expect(prompt).toContain('~10 elements');
  });

  it('9. Provider fallback chain retries next configured provider on 429/timeout and enforces fast first-step stall guard', async () => {
    const p1: ProviderProfile = {
      ...DEFAULT_PROVIDERS[0],
      id: 'primary-p1',
      name: 'Primary Provider',
      apiKey: 'sk-1',
    };
    const p2: ProviderProfile = {
      ...DEFAULT_PROVIDERS[0],
      id: 'backup-p2',
      name: 'Anthropic Backup',
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-2',
      model: 'claude-sonnet-5-6',
    };
    let settings = makeSettings({
      activeProviderId: p1.id,
      providers: [p1, p2],
    });
    const triedIds: string[] = [];

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => makeFrame('FRAME_A', true),
      resolveDisplay: () => FAKE_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      firstStepTimeoutMs: 60,
      createAdapter: (profile): TurnModelAdapter => ({
        profile,
        async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
          triedIds.push(profile.id);
          if (profile.id === p1.id) {
            // Simulate a stalled primary provider that hangs until aborted by the stall guard
            await new Promise((_resolve, reject) => {
              req.signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
            });
          }
          return { text: 'Answered quickly by backup!', toolCalls: [] };
        },
      }),
    });

    const t0 = Date.now();
    await loop.sendUserText('What is on my screen?');
    const elapsed = Date.now() - t0;

    expect(triedIds).toEqual(['primary-p1', 'backup-p2']);
    expect(elapsed).toBeLessThan(1500);
    const snap = loop.getSnapshot();
    expect(snap.activeProviderAnswered).toBe('Anthropic');
    expect(snap.transcript.some((e) => e.text.includes('Answered by fallback provider: Anthropic'))).toBe(true);
  });

  it('10. Streaming responses update HUD snapshot live and HudStepPill renders step progress timer + icon-only Stop', async () => {
    let settings = makeSettings();
    const seenStreaming: string[] = [];

    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
        req.onTextDelta?.('Streaming ');
        await new Promise((r) => setTimeout(r, 100));
        req.onTextDelta?.('live answer!');
        return { text: 'Streaming live answer!', toolCalls: [] };
      },
    };

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => makeFrame('FRAME_S', true),
      resolveDisplay: () => FAKE_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: (s) => {
        if (s.streamingText) seenStreaming.push(s.streamingText);
      },
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Tell me what you see');
    expect(seenStreaming.length).toBeGreaterThan(0);

    // Verify HudStepPill renders step progress timer + icon-only Stop button
    const html = renderToStaticMarkup(
      createElement(HudStepPill, {
        snap: {
          ...loop.getSnapshot(),
          state: 'acting',
          activeStepNumber: 2,
          stepStartedAt: Date.now() - 2500,
          statusLine: 'Clicking Submit…',
        },
        isBusy: true,
        onExpand: () => {},
        onStop: () => {},
        onExtendSteps: () => {},
        onResume: () => {},
        onRetryTurn: () => {},
        onRetryVoice: () => {},
        onOpenSettings: () => {},
      }),
    );
    expect(html).toContain('Step 2');
    expect(html).toContain('sd-step-timer');
    expect(html).toContain('aria-label="Stop"');
    expect(html).not.toContain('>Stop<');
  });

  it('11. Click grounding: auto-retries once with grounded UI element coordinates on no-change and captures zoomed crop on miss', async () => {
    let settings = makeSettings({
      safety: { ...DEFAULT_SETTINGS.safety, confirmHighRisk: false },
    });
    let zoomCalled = false;
    let captureCount = 0;
    let turn = 0;

    const adapter: TurnModelAdapter = {
      profile: settings.providers[0],
      async runTurn(): Promise<AgentTurnResponse> {
        turn++;
        if (turn === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'c1', name: 'click', args: { x: 200, y: 200, label: 'Submit' } }],
          };
        }
        return {
          text: '',
          toolCalls: [{ id: 'f1', name: 'finish', args: { summary: 'Unable to click Submit.' } }],
        };
      },
    };

    const loop = new AgentLoop({
      getSettings: () => settings,
      updateSettings: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
      getMemory: () => [],
      captureFrame: async () => {
        captureCount++;
        return makeFrame('SAME_FRAME', false);
      },
      captureRegion: async () => {
        zoomCalled = true;
        return makeFrame('ZOOMED_GRID_FRAME', true);
      },
      resolveDisplay: () => FAKE_DISPLAY,
      executor: new ActionExecutor(),
      onSnapshot: () => {},
      createAdapter: () => adapter,
    });

    await loop.sendUserText('Click Submit');
    expect(captureCount).toBeGreaterThanOrEqual(2);
    expect(zoomCalled).toBe(true);
  });

  it('12 & UI Polish: Diagnostics page exists with Export Logs + crash viewer, speech bubbles have NO X cross button, and NO TokenRouter preset', () => {
    const settingsSrc = readFileSync(join(ROOT, 'src/renderer/settings/SettingsApp.tsx'), 'utf8');
    expect(settingsSrc).toContain("id: 'diagnostics'");
    expect(settingsSrc).toContain('Diagnostics &amp; Crash Logs');
    expect(settingsSrc).toContain('Export Logs');
    expect(settingsSrc).toContain('Crash Log Viewer');
    expect(settingsSrc).toContain('Input Worker (Windows)');
    expect(settingsSrc).toContain('Clean start on launch');

    // No TokenRouter / TokenHarbor preset
    expect(DEFAULT_PROVIDERS.some((p) => /tokenrouter|tokenharbor/i.test(`${p.id} ${p.name}`))).toBe(false);

    // Speech response bubble (isSpeech: true) MUST NOT render the X cross close button!
    const speechHtml = renderToStaticMarkup(
      createElement(OverlayLayer, {
        annotations: [
          {
            id: 'speech_1',
            kind: 'note',
            isSpeech: true,
            x: 0.5,
            y: 0.14,
            text: 'Opening YouTube now.',
            createdAt: Date.now(),
          },
        ],
        cursor: { visible: false, x: 0.5, y: 0.5, mode: 'act' },
        onDismiss: () => {},
      }),
    );
    expect(speechHtml).toContain('sd-speech-note');
    expect(speechHtml).not.toContain('sd-dismiss-btn');
    expect(speechHtml).not.toContain('Dismiss note');

    // Regular show_note (isSpeech falsy) still keeps its dismiss X button for v3 compliance
    const noteHtml = renderToStaticMarkup(
      createElement(OverlayLayer, {
        annotations: [
          {
            id: 'note_1',
            kind: 'note',
            x: 0.4,
            y: 0.4,
            text: 'Click Export here',
            createdAt: Date.now(),
          },
        ],
        cursor: { visible: false, x: 0.5, y: 0.5, mode: 'teach' },
        onDismiss: () => {},
      }),
    );
    expect(noteHtml).toContain('sd-dismiss-btn');
    expect(noteHtml).toContain('Dismiss note');
  });
});
