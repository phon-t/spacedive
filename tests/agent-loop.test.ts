import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../src/main/agent/loop';
import { DoubleEscapeDetector } from '../src/shared/double-escape';
import { ActionExecutor } from '../src/main/input/executor';
import type { AgentTurnRequest, AgentTurnResponse, TurnModelAdapter } from '../src/main/providers/base';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { DisplayInfo, SessionSnapshot, SpaceDiveSettings } from '../src/shared/types';

const TEST_DISPLAY: DisplayInfo = {
  id: 'd1',
  label: 'Test Display',
  width: 1440,
  height: 900,
  scaleFactor: 2,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
};

function makeHarness(responses: AgentTurnResponse[], initialPatch: Partial<SpaceDiveSettings> = {}) {
  let settings: SpaceDiveSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    dryRun: true,
    actionSpeed: 'fast',
    ...initialPatch,
  };
  let turnIdx = 0;
  const snapshots: SessionSnapshot[] = [];
  const executor = new ActionExecutor();

  const adapter: TurnModelAdapter = {
    profile: settings.providers[0],
    async runTurn(_req: AgentTurnRequest): Promise<AgentTurnResponse> {
      return responses[turnIdx++] ?? { text: '', toolCalls: [] };
    },
  };

  const loop = new AgentLoop({
    getSettings: () => settings,
    updateSettings: (patch) => {
      settings = {
        ...settings,
        ...patch,
        overlayStyle: patch.overlayStyle
          ? { ...settings.overlayStyle, ...patch.overlayStyle }
          : settings.overlayStyle,
        safety: patch.safety ? { ...settings.safety, ...patch.safety } : settings.safety,
      };
      return settings;
    },
    getMemory: () => [],
    captureFrame: async () => ({
      base64: 'ZmFrZQ==',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 800,
      displayId: TEST_DISPLAY.id,
      capturedAt: Date.now(),
    }),
    resolveDisplay: () => TEST_DISPLAY,
    executor,
    onSnapshot: (s) => snapshots.push(s),
    createAdapter: () => adapter,
  });

  return { loop, executor, snapshots, getSettings: () => settings };
}

describe('AgentLoop and emergency controls', () => {
  it('executes a click + note + finish cycle in Act mode', async () => {
    const h = makeHarness([
      {
        text: 'Clicking Search now.',
        toolCalls: [
          { id: 'c1', name: 'show_note', args: { x: 400, y: 120, text: 'Searching…' } },
          { id: 'c2', name: 'click', args: { x: 500, y: 120, label: 'Search bar' } },
        ],
      },
      {
        text: 'All set.',
        toolCalls: [{ id: 'c3', name: 'finish', args: { summary: 'Opened Search bar' } }],
      },
    ]);

    await h.loop.sendUserText('Open search');
    const snap = h.loop.getSnapshot();
    const notes = snap.annotations.filter((a) => !a.isSpeech);
    const speech = snap.annotations.find((a) => a.isSpeech);
    expect(h.executor.mockDriver.history).toHaveLength(1);
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe('Searching…');
    expect(notes[0].background).toBe('#fcfcfb');
    // Routine actions stay quiet on screen (on-screen speech is rare: only questions, important notices, or explicit info requests).
    expect(speech).toBeUndefined();
    expect(snap.stepCount).toBe(3);
  });

  it('blocks mouse/keyboard mutations in Teach mode while keeping annotations', async () => {
    const h = makeHarness(
      [
        {
          text: 'Here is where to click.',
          toolCalls: [
            { id: 't1', name: 'click', args: { x: 300, y: 400, label: 'Layer mask' } },
            { id: 't2', name: 'draw_circle', args: { x: 300, y: 400, radius: 45, label: 'Layer mask' } },
            { id: 't3', name: 'finish', args: { summary: 'Circled Layer mask' } },
          ],
        },
      ],
      { mode: 'teach' },
    );

    await h.loop.sendUserText('Teach me layer masks');
    expect(h.executor.mockDriver.history).toHaveLength(0);
    expect(h.loop.getSnapshot().annotations.filter((a) => !a.isSpeech)).toHaveLength(1);
    expect(h.loop.getSnapshot().annotations.some((a) => a.isSpeech && a.background === '#ffffff')).toBe(true);
  });

  it('pauses at the safety review gate and proceeds only when approved', async () => {
    const h = makeHarness([
      {
        text: '',
        toolCalls: [{ id: 's1', name: 'click', args: { x: 600, y: 500, label: 'Delete permanently' } }],
      },
      {
        text: '',
        toolCalls: [{ id: 's2', name: 'finish', args: { summary: 'Done' } }],
      },
    ]);

    const runPromise = h.loop.sendUserText('Clean up');
    await new Promise((r) => setTimeout(r, 40));

    const pending = h.loop.getSnapshot().pendingConfirmation;
    expect(pending).toBeDefined();
    expect(h.loop.getSnapshot().state).toBe('awaiting_confirm');

    h.loop.resolveConfirmation(pending!.id, 'deny');
    await runPromise;

    expect(h.executor.mockDriver.history).toHaveLength(0);
    expect(h.loop.getSnapshot().pendingConfirmation).toBeUndefined();
  });

  it('updates default overlay note colors via set_note_style', async () => {
    const h = makeHarness([
      {
        text: 'Updated note color.',
        toolCalls: [
          {
            id: 'st1',
            name: 'set_note_style',
            args: { background: '#fef3c7', textColor: '#1f2937', accentColor: '#d97706' },
          },
          { id: 'st2', name: 'finish', args: { summary: 'Switched to amber notes' } },
        ],
      },
    ]);

    await h.loop.sendUserText('Change your notes to amber');
    expect(h.getSettings().overlayStyle.noteBackground).toBe('#fef3c7');
  });

  it('detects double-Escape within 1000ms window', () => {
    const det = new DoubleEscapeDetector(1000);
    expect(det.recordPress(1000)).toBe(false);
    expect(det.recordPress(1600)).toBe(true);
    expect(det.recordPress(1700)).toBe(false);
    expect(det.recordPress(3200)).toBe(false);
  });
});
