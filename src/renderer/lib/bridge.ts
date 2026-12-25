import { DEFAULT_SETTINGS, NOTE_COLOR_PRESETS } from '@shared/defaults';
import { assessToolCallRisk } from '@shared/safety';
import { parseSlashCommand } from '@shared/slash';
import type {
  ActionSpeed,
  ConfirmDecision,
  DisplayInfo,
  MemoryItem,
  ModelSpeed,
  OverlayAnnotation,
  PermissionStatus,
  ProviderProfile,
  SessionMode,
  SessionSnapshot,
  SpaceDiveAPI,
  SpaceDiveSettings,
  StepEvent,
  TranscriptEntry,
} from '@shared/types';

declare global {
  interface Window {
    spacedive?: SpaceDiveAPI;
  }
}

export interface PreviewActionEvent {
  type: 'grade' | 'mask' | 'export_modal' | 'delete_clip' | 'spotlight_selector';
  selector?: string;
  label?: string;
}

const previewActionListeners = new Set<(ev: PreviewActionEvent) => void>();
export function onPreviewAction(cb: (ev: PreviewActionEvent) => void): () => void {
  previewActionListeners.add(cb);
  return () => previewActionListeners.delete(cb);
}
function firePreviewAction(ev: PreviewActionEvent) {
  previewActionListeners.forEach((cb) => cb(ev));
}

function getElementCenterNorm(selector: string): { x: number; y: number } {
  if (typeof document === 'undefined') return { x: 0.2, y: 0.2 };
  const el = document.querySelector(selector);
  if (!el) return { x: 0.2, y: 0.2 };
  const r = el.getBoundingClientRect();
  return {
    x: (r.left + r.width / 2) / Math.max(1, window.innerWidth),
    y: (r.top + r.height / 2) / Math.max(1, window.innerHeight),
  };
}

/**
 * Interactive browser preview simulator used ONLY when opening the renderer
 * outside Electron. Drives the live Luma Studio sandbox so every macro,
 * slash command, spotlight cutout, safety gate, and color preset works live.
 */
function createBrowserDemoAPI(): SpaceDiveAPI {
  let settings: SpaceDiveSettings = structuredClone(DEFAULT_SETTINGS);
  let memory: MemoryItem[] = [
    { id: 'mem_1', text: 'Prefer keyboard shortcuts over nested menus.', createdAt: Date.now() - 86000 },
  ];
  let annotations: OverlayAnnotation[] = [];
  let timeline: StepEvent[] = [
    {
      id: 'tl_init',
      phase: 'observe',
      label: 'Observed Luma Studio workspace',
      status: 'ok',
      durationMs: 48,
      timestamp: Date.now() - 2000,
    },
  ];
  let transcript: TranscriptEntry[] = [
    {
      id: 't_1',
      role: 'assistant',
      text: 'Connected to Luma Studio. Run a Macro, type "/" for commands, or speak to guide or control the app.',
      timestamp: Date.now() - 1800,
      source: 'text',
    },
  ];
  let state: SessionSnapshot['state'] = 'idle';
  let inputMode: 'voice' | 'text' = 'text';
  let muted = false;
  let stepCount = 1;
  let elapsedSec = 0;
  let lastLatencyMs = 48;
  let estimatedCostUsd = 0.0006;
  let skippedFrames = 3;
  let statusLine = 'Ready — type "/" or run a macro';
  let pendingConfirmation: SessionSnapshot['pendingConfirmation'];
  let pendingKind: 'export' | 'delete' | null = null;
  let cursor: SessionSnapshot['cursor'] = { visible: false, x: 0.42, y: 0.45, mode: 'act' };

  const snapListeners = new Set<(s: SessionSnapshot) => void>();
  const settingsListeners = new Set<(s: SpaceDiveSettings) => void>();

  const snapshot = (): SessionSnapshot => {
    const provider =
      settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0];
    return {
      sessionId: 'preview-session',
      state,
      mode: settings.mode,
      inputMode,
      muted,
      speaking: false,
      activeProviderName: provider.name,
      activeModel:
        settings.modelSpeed === 'fastest' && provider.fastestModel
          ? provider.fastestModel
          : provider.model,
      isRealtime: provider.kind === 'openai-realtime' || provider.kind === 'gemini-live',
      actionSpeed: settings.actionSpeed,
      modelSpeed: settings.modelSpeed,
      stepCount,
      elapsedSec,
      lastLatencyMs,
      estimatedCostUsd,
      skippedFrames,
      overlayStyle: { ...settings.overlayStyle },
      pendingConfirmation,
      statusLine,
      cursor: { ...cursor, mode: settings.mode },
      annotations: annotations.map((a) => ({ ...a })),
      transcript: transcript.slice(-60),
      timeline: timeline.slice(-14),
      memory: memory.slice(),
    };
  };

  const emit = () => {
    const s = snapshot();
    snapListeners.forEach((cb) => cb(s));
  };
  const emitSettings = () => {
    const s = structuredClone(settings);
    settingsListeners.forEach((cb) => cb(s));
    emit();
  };

  const addLog = (role: TranscriptEntry['role'], text: string, status?: TranscriptEntry['status']) => {
    transcript = [
      ...transcript,
      { id: `t_${Date.now()}_${Math.random()}`, role, text, timestamp: Date.now(), status },
    ];
  };

  const pushTl = (phase: StepEvent['phase'], label: string, status: StepEvent['status'], durationMs?: number) => {
    timeline = [
      ...timeline,
      { id: `tl_${Date.now()}_${Math.random()}`, phase, label, status, durationMs, timestamp: Date.now() },
    ];
  };

  const applyNoteTheme = (name: string) => {
    const preset = NOTE_COLOR_PRESETS.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!preset) return false;
    settings.overlayStyle = {
      ...settings.overlayStyle,
      noteBackground: preset.background,
      noteTextColor: preset.textColor,
      accentColor: preset.accentColor,
    };
    annotations = annotations.map((a) =>
      a.kind === 'note'
        ? { ...a, background: preset.background, textColor: preset.textColor, color: preset.accentColor }
        : { ...a, color: preset.accentColor },
    );
    return true;
  };

  const api: SpaceDiveAPI = {
    getSnapshot: async () => snapshot(),
    getSettings: async () => structuredClone(settings),
    updateSettings: async (patch) => {
      settings = {
        ...settings,
        ...patch,
        overlayStyle: patch.overlayStyle
          ? { ...settings.overlayStyle, ...patch.overlayStyle }
          : settings.overlayStyle,
        hotkeys: patch.hotkeys ? { ...settings.hotkeys, ...patch.hotkeys } : settings.hotkeys,
        safety: patch.safety ? { ...settings.safety, ...patch.safety } : settings.safety,
        usage: patch.usage ? { ...settings.usage, ...patch.usage } : settings.usage,
        privacy: patch.privacy ? { ...settings.privacy, ...patch.privacy } : settings.privacy,
      };
      emitSettings();
      return structuredClone(settings);
    },
    testProvider: async (profile: ProviderProfile) => ({
      ok: Boolean(profile.apiKey || profile.baseUrl.includes('localhost')),
      latencyMs: 118,
      message:
        profile.apiKey || profile.baseUrl.includes('localhost')
          ? `Connected to ${profile.name} (${profile.model}).`
          : 'Enter an API key (or local Ollama URL) to test live in desktop mode.',
      detectedModels: [profile.model, ...(profile.fastestModel ? [profile.fastestModel] : [])],
    }),
    listDisplays: async (): Promise<DisplayInfo[]> => [
      {
        id: 'primary',
        label: 'Primary Studio Display (Simulated)',
        width: 1440,
        height: 900,
        scaleFactor: 2,
        isPrimary: true,
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
      },
    ],
    getPermissions: async (): Promise<PermissionStatus> => ({
      platform: 'linux',
      displayServer: 'x11',
      screenRecording: 'granted',
      accessibility: 'granted',
      microphone: 'granted',
      inputBackend: 'mock-simulator',
      notes: ['Running inside interactive browser studio sandbox. Run `npm start` for OS-level control.'],
    }),
    openPermissionSettings: async () => undefined,
    startSession: async () => {
      state = inputMode === 'voice' && !muted ? 'listening' : 'paused';
      statusLine = state === 'listening' ? 'Listening live — speak anytime' : 'Session active';
      emit();
    },
    stopSession: async (reason = 'Stopped') => {
      state = 'idle';
      pendingConfirmation = undefined;
      pendingKind = null;
      cursor = { ...cursor, visible: false };
      statusLine = reason;
      emit();
    },
    interrupt: async (reason = 'Interrupted') => {
      state = 'paused';
      pendingConfirmation = undefined;
      pendingKind = null;
      statusLine = reason;
      addLog('system', reason, 'paused');
      pushTl('gate', reason, 'blocked');
      emit();
    },
    sendUserText: async (text) => {
      const clean = text.trim();
      if (!clean) return;

      // Handle Slash Commands cleanly
      const slash = parseSlashCommand(clean);
      if (slash) {
        addLog('user', clean);
        switch (slash.command) {
          case '/teach':
            settings.mode = 'teach';
            addLog('system', 'Switched to Teach mode (annotations only).');
            emitSettings();
            return;
          case '/act':
            settings.mode = 'act';
            addLog('system', 'Switched to Act mode (control enabled).');
            emitSettings();
            return;
          case '/clear':
            annotations = [];
            cursor = { ...cursor, visible: false };
            addLog('action', 'Cleared all overlay marks', 'ok');
            pushTl('teach', 'Cleared overlay marks', 'ok', 12);
            statusLine = 'Overlay cleared';
            emit();
            return;
          case '/note':
            if (applyNoteTheme(slash.arg || 'amber')) {
              addLog('assistant', `Updated note style to ${slash.arg || 'amber'}.`);
              emitSettings();
            } else {
              addLog('system', 'Choose: amber, mint, sky, coral, slate, or paper.');
              emit();
            }
            return;
          case '/speed':
            if (['deliberate', 'balanced', 'fast'].includes(slash.arg)) {
              settings.actionSpeed = slash.arg as ActionSpeed;
              addLog('system', `Action speed set to ${slash.arg}.`);
              emitSettings();
            }
            return;
          case '/model':
            if (['default', 'fastest'].includes(slash.arg)) {
              settings.modelSpeed = slash.arg as ModelSpeed;
              addLog('system', `Model speed set to ${slash.arg}.`);
              emitSettings();
            }
            return;
          case '/remember':
            if (slash.arg) {
              memory = [...memory, { id: `mem_${Date.now()}`, text: slash.arg, createdAt: Date.now() }];
              addLog('assistant', `Saved to memory: "${slash.arg}"`);
              emit();
            }
            return;
          case '/settings':
            void api.openSettings();
            return;
          case '/stop':
            void api.interrupt('Stopped by /stop');
            return;
          case '/spotlight': {
            const pt = getElementCenterNorm('#stx-mask-btn');
            annotations = [
              ...annotations.filter((a) => a.kind !== 'spotlight'),
              {
                id: `spot_${Date.now()}`,
                kind: 'spotlight',
                x: pt.x,
                y: pt.y,
                radius: 0.085,
                label: slash.arg || 'Mask Control',
                color: settings.overlayStyle.accentColor,
                createdAt: Date.now(),
              },
            ];
            addLog('assistant', `Spotlighting ${slash.arg || 'Mask Control'}.`);
            emit();
            return;
          }
          default:
            break;
        }
      }

      addLog('user', clean);
      state = 'thinking';
      statusLine = 'Analyzing screen…';
      elapsedSec += 2;
      emit();

      // Recolor notes intent
      if (/yellow|amber|mint|coral|sky/i.test(clean) && /note|color|theme/i.test(clean)) {
        const hit = clean.match(/amber|mint|coral|sky/i)?.[0] || 'amber';
        applyNoteTheme(hit);
        lastLatencyMs = 94;
        estimatedCostUsd += 0.0005;
        stepCount++;
        state = 'paused';
        statusLine = `Switched notes to ${hit}`;
        addLog('assistant', `Done — on-screen notes are now ${hit}.`);
        pushTl('teach', `set_note_style(${hit})`, 'ok', 94);
        emitSettings();
        return;
      }

      // Clear overlay intent
      if (/^(clear|clear overlay|clear marks)/i.test(clean)) {
        annotations = [];
        cursor = { ...cursor, visible: false };
        state = 'paused';
        statusLine = 'Overlay cleared';
        addLog('action', 'Cleared overlay marks', 'ok');
        emit();
        return;
      }

      // Safety Gate triggers for Delete / Export
      const risk = assessToolCallRisk(
        { id: 'sim', name: 'click', args: { x: 500, y: 500, label: clean } },
        settings.safety,
        settings.customInstructions,
      );
      if (risk.requiresConfirm && settings.mode === 'act') {
        pendingKind = /export/i.test(clean) ? 'export' : 'delete';
        pendingConfirmation = {
          id: `cfm_${Date.now()}`,
          actionName: 'click',
          summary: `Click "${clean}"`,
          risk,
          toolCall: { id: 'sim', name: 'click', args: { x: 500, y: 500, label: clean } },
          createdAt: Date.now(),
          expiresAt:
            settings.safety.confirmTimeoutSec > 0
              ? Date.now() + settings.safety.confirmTimeoutSec * 1000
              : undefined,
        };
        state = 'awaiting_confirm';
        statusLine = `Review required: ${clean}`;
        pushTl('gate', `Safety Gate: ${clean}`, 'running');
        emit();
        return;
      }

      stepCount++;
      lastLatencyMs = settings.modelSpeed === 'fastest' ? 88 : 146;
      estimatedCostUsd += settings.modelSpeed === 'fastest' ? 0.0006 : 0.002;
      skippedFrames++;

      setTimeout(() => {
        if (/mask|teach|explain/i.test(clean) || settings.mode === 'teach') {
          const pt = getElementCenterNorm('#stx-mask-btn');
          annotations = [
            ...annotations.filter((a) => a.kind !== 'spotlight' && a.kind !== 'note'),
            {
              id: `spot_${Date.now()}`,
              kind: 'spotlight',
              x: pt.x,
              y: pt.y,
              radius: 0.08,
              label: 'Layer Mask',
              color: settings.overlayStyle.accentColor,
              createdAt: Date.now(),
            },
            {
              id: `note_${Date.now()}`,
              kind: 'note',
              x: Math.min(0.6, pt.x + 0.08),
              y: Math.max(0.14, pt.y + 0.06),
              text: 'Click Mask to reveal a soft non-destructive vignette. Hover × to dismiss.',
              background: settings.overlayStyle.noteBackground,
              textColor: settings.overlayStyle.noteTextColor,
              color: settings.overlayStyle.accentColor,
              createdAt: Date.now(),
            },
          ];
          addLog('action', 'Spotlight "Layer Mask" + Note', 'ok');
          addLog('assistant', 'Spotlit the Mask toggle without clicking anything — hover × to dismiss.');
          pushTl('teach', 'Spotlight Layer Mask', 'ok', lastLatencyMs);
        } else if (/grade|warm|golden|exposure|contrast|saturation/i.test(clean)) {
          const pt = getElementCenterNorm('#stx-grade-panel');
          cursor = { visible: true, x: pt.x, y: pt.y, label: 'Adjust Grade', clicking: true, mode: 'act' };
          firePreviewAction({ type: 'grade' });
          addLog('action', 'Adjust Exposure 112% · Contrast 116% · Warmth +18', 'ok');
          addLog('assistant', 'Applied a warm golden-hour color grade to Coastal Pavilion.');
          pushTl('act', 'Applied Golden Grade', 'ok', lastLatencyMs);
          setTimeout(() => {
            cursor = { ...cursor, clicking: false };
            emit();
          }, 500);
        } else {
          const pt = getElementCenterNorm('#stx-export-btn');
          cursor = { visible: true, x: pt.x, y: pt.y, label: clean.slice(0, 22), clicking: true, mode: 'act' };
          addLog('action', `Click "${clean.slice(0, 32)}"`, 'ok');
          addLog('assistant', `Completed step for "${clean}".`);
          pushTl('act', clean.slice(0, 32), 'ok', lastLatencyMs);
          setTimeout(() => {
            cursor = { ...cursor, clicking: false };
            emit();
          }, 420);
        }
        state = inputMode === 'voice' && !muted ? 'listening' : 'paused';
        statusLine = 'Ready for next instruction';
        emit();
      }, 320);
    },
    setMode: async (mode: SessionMode) => {
      settings.mode = mode;
      addLog('system', `Switched to ${mode === 'teach' ? 'Teach (spotlight & notes)' : 'Act (control enabled)'} mode.`);
      emitSettings();
    },
    setInputMode: async (mode) => {
      inputMode = mode;
      muted = mode === 'text';
      state = mode === 'voice' ? 'listening' : 'paused';
      statusLine = mode === 'voice' ? 'Voice mode — listening' : 'Text mode — mic muted';
      emit();
    },
    setMuted: async (m) => {
      muted = m;
      statusLine = m ? 'Microphone muted' : 'Listening';
      state = m ? 'paused' : inputMode === 'voice' ? 'listening' : 'paused';
      emit();
    },
    setSpeeds: async (patch: { actionSpeed?: ActionSpeed; modelSpeed?: ModelSpeed }) => {
      settings = { ...settings, ...patch };
      emitSettings();
    },
    resolveConfirmation: async (id: string, decision: ConfirmDecision) => {
      if (pendingConfirmation?.id !== id) return;
      const summary = pendingConfirmation.summary;
      const kind = pendingKind;
      pendingConfirmation = undefined;
      pendingKind = null;
      state = 'paused';
      if (decision === 'deny') {
        statusLine = 'Action denied — nothing changed';
        addLog('action', `Denied: ${summary}`, 'blocked');
        pushTl('gate', `Denied: ${summary}`, 'blocked');
      } else {
        statusLine = 'Approved & executed';
        addLog('action', `Approved: ${summary}`, 'ok');
        pushTl('act', `Approved: ${summary}`, 'ok', 62);
        if (kind === 'export') firePreviewAction({ type: 'export_modal' });
        if (kind === 'delete') firePreviewAction({ type: 'delete_clip' });
      }
      emit();
    },
    dismissAnnotation: async (id) => {
      annotations = annotations.filter((a) => a.id !== id);
      emit();
    },
    clearAnnotations: async () => {
      annotations = [];
      emit();
    },
    setOverlayInteractive: async () => undefined,
    sendAudioChunk: async () => undefined,
    commitAudio: async () => undefined,
    addMemory: async (text) => {
      memory = [...memory, { id: `mem_${Date.now()}`, text: text.trim(), createdAt: Date.now() }];
      emit();
      return memory;
    },
    deleteMemory: async (id) => {
      memory = memory.filter((m) => m.id !== id);
      emit();
      return memory;
    },
    resetMemory: async () => {
      memory = [];
      emit();
      return memory;
    },
    openSettings: async () => {
      window.open('./settings.html', '_blank', 'width=980,height=700');
    },
    hideHud: async () => undefined,
    setHudExpanded: async () => undefined,
    onSnapshot: (cb) => {
      snapListeners.add(cb);
      return () => snapListeners.delete(cb);
    },
    onSettings: (cb) => {
      settingsListeners.add(cb);
      return () => settingsListeners.delete(cb);
    },
    onAudioOutput: () => () => undefined,
    onSpeakText: () => () => undefined,
    onTriggerEscape: () => () => undefined,
  };

  return api;
}

export const spaceDive: SpaceDiveAPI =
  typeof window !== 'undefined' && window.spacedive
    ? window.spacedive
    : createBrowserDemoAPI();

export const isElectronEnv =
  typeof window !== 'undefined' && Boolean(window.spacedive);
