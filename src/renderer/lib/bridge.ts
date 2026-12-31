import { DEFAULT_SETTINGS, NOTE_COLOR_PRESETS } from '@shared/defaults';
import { deriveProviderDisplayLabel } from '@shared/provider-label';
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
  ReplyMode,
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
  if (typeof document === 'undefined') return { x: 0.25, y: 0.35 };
  const el = document.querySelector(selector);
  if (!el) return { x: 0.25, y: 0.35 };
  const r = el.getBoundingClientRect();
  return {
    x: (r.left + r.width / 2) / Math.max(1, window.innerWidth),
    y: (r.top + r.height / 2) / Math.max(1, window.innerHeight),
  };
}

function resolveTargetSelector(target: string): { selector: string; label: string } {
  const t = target.toLowerCase();
  if (/export|download|save/.test(t)) return { selector: '#stx-export-btn', label: 'Export Final' };
  if (/delete|trash|clip/.test(t)) return { selector: '#stx-delete-btn', label: 'Delete Clip' };
  if (/grade|exposure|contrast|slider|warm|color/.test(t)) return { selector: '#stx-grade-panel', label: 'Color Grade' };
  return { selector: '#stx-mask-btn', label: target.trim() || 'Layer Mask' };
}

function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(url.trim());
}

/**
 * Interactive browser preview simulator used ONLY when opening the renderer
 * outside Electron. Drives the live Luma Studio sandbox cleanly without side effects.
 */
function createBrowserDemoAPI(): SpaceDiveAPI {
  let settings: SpaceDiveSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    onboardingComplete: true,
    cursorStyle: { ...DEFAULT_SETTINGS.cursorStyle! },
    hudAppearance: { ...DEFAULT_SETTINGS.hudAppearance! },
    accentPreset: DEFAULT_SETTINGS.accentPreset,
  };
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
      durationMs: 42,
      timestamp: Date.now() - 2000,
    },
  ];
  let transcript: TranscriptEntry[] = [
    {
      id: 't_1',
      role: 'assistant',
      text: 'Ready. Ask me to spotlight a control, grade the photo, draw a note, or type "/" for commands.',
      timestamp: Date.now() - 1800,
      source: 'text',
    },
  ];
  let state: SessionSnapshot['state'] = 'idle';
  let inputMode: 'voice' | 'text' = 'text';
  let muted = false;
  let stepCount = 1;
  let startedAt = 0;
  let lastLatencyMs = 42;
  let estimatedCostUsd = 0.0006;
  let skippedFrames = 3;
  let statusLine = 'Ready';
  let canResume = false;
  let pendingConfirmation: SessionSnapshot['pendingConfirmation'];
  let pendingKind: 'export' | 'delete' | 'none' = 'none';
  let cursor: SessionSnapshot['cursor'] = { visible: false, x: 0.42, y: 0.45, mode: 'act' };
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  const snapListeners = new Set<(s: SessionSnapshot) => void>();
  const settingsListeners = new Set<(s: SpaceDiveSettings) => void>();
  const stopAudioListeners = new Set<() => void>();

  const clearTimers = () => {
    for (const t of activeTimers) clearTimeout(t);
    activeTimers.clear();
  };

  const schedule = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      activeTimers.delete(t);
      fn();
    }, ms);
    activeTimers.add(t);
  };

  const snapshot = (): SessionSnapshot => {
    const provider =
      settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0];
    const elapsedSec = startedAt > 0 ? Math.floor((Date.now() - startedAt) / 1000) : 0;
    return {
      sessionId: 'preview-session',
      state,
      mode: settings.mode,
      inputMode,
      replyMode: settings.replyMode ?? 'text',
      muted,
      speaking: false,
      activeProviderName: deriveProviderDisplayLabel(provider),
      activeModel:
        settings.modelSpeed === 'fastest' && provider.fastestModel
          ? provider.fastestModel
          : provider.companionModel || provider.model,
      isRealtime: provider.kind === 'openai-realtime' || provider.kind === 'gemini-live',
      actionSpeed: settings.actionSpeed,
      modelSpeed: settings.modelSpeed,
      stepCount,
      canResume,
      elapsedSec,
      lastLatencyMs,
      estimatedCostUsd,
      costKnown: true,
      costIsFree: false,
      visionEnabled: provider.supportsVision,
      dryRun: Boolean(settings.dryRun),
      skippedFrames,
      overlayStyle: { ...settings.overlayStyle },
      cursorStyle: settings.cursorStyle ? { ...settings.cursorStyle } : undefined,
      pendingConfirmation,
      statusLine,
      cursor: { ...cursor, mode: settings.mode },
      annotations: annotations.map((a) => ({ ...a })),
      transcript: transcript.slice(-80),
      timeline: timeline.slice(-12),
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
        cursorStyle: patch.cursorStyle
          ? { ...(settings.cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!), ...patch.cursorStyle }
          : settings.cursorStyle,
        hudAppearance: patch.hudAppearance
          ? { ...(settings.hudAppearance ?? DEFAULT_SETTINGS.hudAppearance!), ...patch.hudAppearance }
          : settings.hudAppearance,
        mascot: patch.mascot
          ? { ...(settings.mascot ?? DEFAULT_SETTINGS.mascot!), ...patch.mascot }
          : settings.mascot,
        hotkeys: patch.hotkeys ? { ...settings.hotkeys, ...patch.hotkeys } : settings.hotkeys,
        safety: patch.safety ? { ...settings.safety, ...patch.safety } : settings.safety,
        usage: patch.usage ? { ...settings.usage, ...patch.usage } : settings.usage,
        privacy: patch.privacy ? { ...settings.privacy, ...patch.privacy } : settings.privacy,
      };
      emitSettings();
      return structuredClone(settings);
    },
    testProvider: async (profile: ProviderProfile) => {
      if (!profile.apiKey?.trim() && !isLocalUrl(profile.baseUrl)) {
        return {
          ok: false,
          latencyMs: 0,
          message: 'Enter an API key first (not required for localhost / Ollama / LM Studio).',
        };
      }
      const detectedModels = Array.from(
        new Set(
          [
            profile.model,
            profile.fastestModel,
            profile.kind === 'anthropic' ? 'claude-opus-5-6' : undefined,
            profile.kind === 'openai-compatible' ? 'gpt-6.3-astra' : undefined,
            profile.kind === 'gemini' ? 'gemini-3.8-flash' : undefined,
          ].filter((x): x is string => Boolean(x)),
        ),
      );
      return {
        ok: true,
        latencyMs: 96,
        message: `Preview OK (${detectedModels.length} models listed — live HTTP test runs in desktop app).`,
        detectedModels,
        modelFound: profile.model ? detectedModels.includes(profile.model) : undefined,
      };
    },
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
      notes: ['Running inside interactive browser preview sandbox. Run `npm start` for native OS control.'],
    }),
    openPermissionSettings: async () => undefined,
    openExternal: async (url) => {
      if (/^https:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
    },
    getDiagnostics: async () => {
      const active = settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0];
      const fallbacks = settings.providers.filter(
        (p) =>
          p.id !== active.id &&
          !p.supportsRealtimeVoice &&
          (Boolean(p.apiKey?.trim()) || isLocalUrl(p.baseUrl)),
      ).length;
      return {
        appVersion: '0.2.6',
        platform: 'win32',
        arch: 'x64',
        electronVersion: '34.x (Preview)',
        activeProviderName: active.name,
        activeProviderId: active.id,
        activeModel: active.companionModel || active.model,
        configuredFallbackCount: fallbacks,
        inputBackend: 'windows-user32 (preview)',
        inputWorkerStatus: 'ready',
        inputWorkerDetail: 'Persistent user32 worker active (preview)',
        crashLogPath: '%APPDATA%/spacedive/spacedive-crash.log',
        crashLogTail: `[${new Date().toISOString()}] [INFO] [pid=1042] app-startup | {"version":"0.2.6","platform":"win32"}\n[${new Date().toISOString()}] [INFO] [pid=1042] worker-warmed | {"latencyMs":12}\n`,
        collectedAt: new Date().toISOString(),
      };
    },
    clearCrashLog: async () => undefined,
    testInputWorker: async () => ({
      ok: true,
      status: 'ready',
      latencyMs: 12,
      message: 'Windows user32 worker ready (12ms, preview).',
    }),
    startSession: async () => {
      if (startedAt === 0) startedAt = Date.now();
      state = inputMode === 'voice' && !muted ? 'listening' : 'paused';
      statusLine = state === 'listening' ? 'Listening live — speak or type' : 'Ready';
      emit();
    },
    newSession: async () => {
      clearTimers();
      startedAt = 0;
      stepCount = 0;
      estimatedCostUsd = 0;
      lastLatencyMs = 0;
      pendingConfirmation = undefined;
      annotations = [];
      transcript = [];
      timeline = [];
      cursor = { visible: false, x: 0.5, y: 0.5, mode: settings.mode };
      state = 'idle';
      statusLine = 'Ready';
      emit();
    },
    resumeSession: async () => undefined,
    extendTaskSteps: async () => undefined,
    retryLastTurn: async () => {
      statusLine = 'Ready';
      state = 'paused';
      emit();
    },
    stopSession: async (reason = 'Stopped') => {
      clearTimers();
      state = 'idle';
      pendingConfirmation = undefined;
      pendingKind = 'none';
      cursor = { ...cursor, visible: false, clicking: false };
      startedAt = 0;
      statusLine = reason;
      stopAudioListeners.forEach((cb) => cb());
      emit();
    },
    interrupt: async (reason = 'Interrupted') => {
      clearTimers();
      state = 'paused';
      pendingConfirmation = undefined;
      pendingKind = 'none';
      cursor = { ...cursor, visible: false, clicking: false };
      statusLine = reason;
      addLog('system', reason, 'paused');
      pushTl('gate', reason, 'blocked');
      stopAudioListeners.forEach((cb) => cb());
      emit();
    },
    sendUserText: async (text) => {
      const clean = text.trim();
      if (!clean) return;
      if (startedAt === 0) startedAt = Date.now();

      const slash = parseSlashCommand(clean);
      if (slash) {
        addLog('user', clean);
        switch (slash.command) {
          case '/teach':
            settings.mode = 'teach';
            addLog('system', 'Switched to Teach mode (draw & explain only).');
            emitSettings();
            return;
          case '/act':
            settings.mode = 'act';
            addLog('system', 'Switched to Act mode (control enabled).');
            emitSettings();
            return;
          case '/reply':
            if (slash.arg === 'text' || slash.arg === 'voice') {
              settings.replyMode = slash.arg;
              settings.autoSpeakReplies = slash.arg === 'voice';
              addLog('system', `Replies switched to ${slash.arg === 'voice' ? 'spoken voice' : 'on-screen text'}.`);
              emitSettings();
            } else {
              addLog('system', 'Usage: /reply text | voice');
              emit();
            }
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
              addLog('system', 'Choose: paper, graphite, amber, mint, slate, or coral.');
              emit();
            }
            return;
          case '/speed':
            if (['deliberate', 'balanced', 'fast'].includes(slash.arg)) {
              settings.actionSpeed = slash.arg as ActionSpeed;
              addLog('system', `Action speed set to ${slash.arg}.`);
              emitSettings();
            } else {
              addLog('system', 'Usage: /speed deliberate | balanced | fast');
              emit();
            }
            return;
          case '/model':
            if (['default', 'fastest'].includes(slash.arg)) {
              settings.modelSpeed = slash.arg as ModelSpeed;
              addLog('system', `Model speed set to ${slash.arg}.`);
              emitSettings();
            } else {
              addLog('system', 'Usage: /model default | fastest');
              emit();
            }
            return;
          case '/remember':
            if (slash.arg) {
              memory = [...memory, { id: `mem_${Date.now()}`, text: slash.arg, createdAt: Date.now() }];
              addLog('assistant', `Saved to memory: "${slash.arg}"`);
            } else {
              addLog('system', 'Usage: /remember <preference>');
            }
            emit();
            return;
          case '/settings':
            void api.openSettings();
            return;
          case '/new':
            void api.newSession();
            return;
          case '/stop':
            void api.interrupt('Stopped by /stop');
            return;
          case '/spotlight': {
            const target = resolveTargetSelector(slash.arg);
            const pt = getElementCenterNorm(target.selector);
            annotations = [
              ...annotations.filter((a) => a.kind !== 'spotlight'),
              {
                id: `spot_${Date.now()}`,
                kind: 'spotlight',
                x: pt.x,
                y: pt.y,
                radius: 0.085,
                label: target.label,
                color: settings.overlayStyle.accentColor,
                createdAt: Date.now(),
              },
            ];
            addLog('assistant', `Spotlighting ${target.label}.`);
            emit();
            return;
          }
          default:
            addLog('system', `Unknown command "${slash.command}". Type "/" to see available commands.`);
            emit();
            return;
        }
      }

      addLog('user', clean);

      // Skydive-style conversational approval/denial while a review card is pending
      if (pendingConfirmation) {
        const lower = clean.toLowerCase();
        if (/\b(yes|yeah|yep|go ahead|confirm|approve|do it|send it|proceed|ok|okay)\b/.test(lower)) {
          await api.resolveConfirmation(pendingConfirmation.id, 'approve');
          return;
        }
        if (/\b(no|nope|cancel|deny|don'?t|abort|stop)\b/.test(lower)) {
          await api.resolveConfirmation(pendingConfirmation.id, 'deny');
          return;
        }
      }

      state = 'thinking';
      statusLine = 'Analyzing screen…';
      emit();

      // Recolor notes intent (includes slate & paper!)
      const colorHit = clean.match(/\b(yellow|amber|mint|coral|sky|slate|paper|graphite)\b/i)?.[1];
      if (colorHit && /\b(note|notes|color|theme)\b/i.test(clean)) {
        const mapped = colorHit.toLowerCase() === 'yellow' ? 'amber' : colorHit.toLowerCase();
        applyNoteTheme(mapped);
        lastLatencyMs = 82;
        estimatedCostUsd += 0.0005;
        stepCount++;
        state = 'paused';
        statusLine = `Notes switched to ${mapped}`;
        addLog('assistant', `Done — on-screen notes are now ${mapped}.`);
        pushTl('teach', `set_note_style(${mapped})`, 'ok', 82);
        emitSettings();
        return;
      }

      if (/^(clear|clear overlay|clear marks)/i.test(clean)) {
        annotations = [];
        cursor = { ...cursor, visible: false };
        state = 'paused';
        statusLine = 'Overlay cleared';
        addLog('action', 'Cleared overlay marks', 'ok');
        emit();
        return;
      }

      // Safety Gate triggers — hover virtual cursor over target & anchor confirm pill beside it
      const risk = assessToolCallRisk(
        { id: 'sim', name: 'click', args: { x: 500, y: 500, label: clean } },
        settings.safety,
        settings.customInstructions,
      );
      if (risk.requiresConfirm && settings.mode === 'act') {
        pendingKind = /\bexport\b/i.test(clean)
          ? 'export'
          : /\b(delete|trash|remove)\b/i.test(clean)
            ? 'delete'
            : 'none';
        const targetSel =
          pendingKind === 'export'
            ? '#stx-export-btn'
            : pendingKind === 'delete'
              ? '#stx-delete-btn'
              : '#stx-mask-btn';
        const pt = getElementCenterNorm(targetSel);
        cursor = {
          visible: true,
          x: pt.x,
          y: pt.y,
          label: 'Confirm?',
          clicking: false,
          mode: 'act',
          glideMs: 110,
          pointerMode: settings.cursorStyle?.pointerMode ?? 'parked',
        };
        pendingConfirmation = {
          id: `cfm_${Date.now()}`,
          actionName: 'click',
          summary: `Click "${clean}"`,
          risk,
          toolCall: {
            id: 'sim',
            name: 'click',
            args: { x: Math.round(pt.x * 1000), y: Math.round(pt.y * 1000), label: clean },
          },
          x: pt.x,
          y: pt.y,
          createdAt: Date.now(),
          expiresAt:
            settings.safety.confirmTimeoutSec > 0
              ? Date.now() + settings.safety.confirmTimeoutSec * 1000
              : undefined,
        };
        state = 'awaiting_confirm';
        statusLine = `Review required — click Confirm or say "yes"`;
        pushTl('gate', `Safety Gate: ${clean}`, 'running');
        emit();
        return;
      }

      stepCount++;
      lastLatencyMs = settings.modelSpeed === 'fastest' ? 68 : 114;
      estimatedCostUsd += settings.modelSpeed === 'fastest' ? 0.0006 : 0.002;
      skippedFrames++;

      schedule(() => {
        if (/\b(scoreboard|rock paper scissors|canvas|glass\s*&\s*ink|rps)\b/i.test(clean)) {
          const now = Date.now();
          annotations = [
            {
              id: 'score_luke',
              groupId: 'rps_demo',
              kind: 'badge',
              x: 0.37,
              y: 0.25,
              label: 'Luke',
              badgeValue: '1',
              badgeSubtitle: 'SCISSORS',
              color: '#38bdf8',
              createdAt: now,
            },
            {
              id: 'score_ryan',
              groupId: 'rps_demo',
              kind: 'badge',
              x: 0.69,
              y: 0.25,
              label: 'Ryan',
              badgeValue: '0',
              badgeSubtitle: 'PAPER',
              color: '#fbbf24',
              createdAt: now,
            },
            {
              id: 'icon_scissors',
              groupId: 'rps_demo',
              kind: 'icon',
              x: 0.37,
              y: 0.39,
              radius: 0.032,
              iconName: 'scissors',
              color: '#38bdf8',
              label: 'Wins round',
              createdAt: now,
            },
            {
              id: 'icon_paper',
              groupId: 'rps_demo',
              kind: 'icon',
              x: 0.69,
              y: 0.39,
              radius: 0.032,
              iconName: 'paper',
              color: '#fbbf24',
              createdAt: now,
            },
            {
              id: 'rps_arrow',
              groupId: 'rps_demo',
              kind: 'arrow',
              x: 0.43,
              y: 0.37,
              x2: 0.63,
              y2: 0.37,
              curved: true,
              strokeWidth: 3,
              color: '#38bdf8',
              label: 'cuts',
              createdAt: now,
            },
            {
              id: 'ink_arc',
              groupId: 'rps_demo',
              kind: 'path',
              x: 0.52,
              y: 0.62,
              smooth: true,
              strokeWidth: 3.5,
              color: '#f4f4f5',
              points: [
                { x: 0.38, y: 0.63 },
                { x: 0.45, y: 0.58 },
                { x: 0.53, y: 0.63 },
                { x: 0.61, y: 0.58 },
                { x: 0.68, y: 0.62 },
              ],
              createdAt: now,
            },
          ];
          addLog('action', 'draw_canvas: 2 scorecards + vector icons + curved arrow + smooth Bezier ink', 'ok');
          addLog('assistant', 'Rendered live glass scorecards, crisp vector icons, and smooth Catmull-Rom ink directly on screen.');
          pushTl('teach', 'draw_canvas (Glass & Ink)', 'ok', lastLatencyMs);
        } else if (/\b(mask|teach|explain|draw|circle|note|point|show|where)\b/i.test(clean) || settings.mode === 'teach') {
          const target = resolveTargetSelector(clean);
          const pt = getElementCenterNorm(target.selector);
          annotations = [
            ...annotations.filter((a) => a.kind !== 'spotlight' && a.kind !== 'note'),
            {
              id: `spot_${Date.now()}`,
              kind: 'spotlight',
              x: pt.x,
              y: pt.y,
              radius: 0.08,
              label: target.label,
              color: settings.overlayStyle.accentColor,
              createdAt: Date.now(),
            },
            {
              id: `note_${Date.now()}`,
              kind: 'note',
              x: Math.min(0.68, pt.x + 0.07),
              y: Math.max(0.16, pt.y + 0.05),
              text: `${target.label}: click here to toggle. Hover × to dismiss.`,
              background: settings.overlayStyle.noteBackground,
              textColor: settings.overlayStyle.noteTextColor,
              color: settings.overlayStyle.accentColor,
              createdAt: Date.now(),
            },
          ];
          addLog('action', `Spotlight "${target.label}" + Note`, 'ok');
          addLog('assistant', `Highlighted ${target.label} with a note — hover × to dismiss.`);
          pushTl('teach', `Spotlight ${target.label}`, 'ok', lastLatencyMs);
        } else if (/\b(grade|warm|golden|exposure|contrast|saturation)\b/i.test(clean)) {
          const pt = getElementCenterNorm('#stx-grade-panel');
          cursor = {
            visible: true,
            x: pt.x,
            y: pt.y,
            label: 'Adjust Grade',
            clicking: true,
            mode: 'act',
            glideMs: 110,
            pointerMode: settings.cursorStyle?.pointerMode ?? 'parked',
          };
          state = 'acting';
          statusLine = 'Adjusting Exposure, Contrast & Warmth…';
          firePreviewAction({ type: 'grade' });
          addLog('action', 'Adjust Exposure 112% · Contrast 116% · Warmth +18', 'ok');
          addLog('assistant', 'Applied a warm golden-hour color grade to Coastal Pavilion.');
          pushTl('act', 'Applied Golden Grade', 'ok', lastLatencyMs);
          annotations = [
            ...annotations.filter((a) => !a.isSpeech),
            {
              id: `speech_${Date.now()}`,
              kind: 'note',
              isSpeech: true,
              x: 0.5,
              y: 0.16,
              text: 'Applied a warm golden-hour color grade to Coastal Pavilion.',
              background: '#ffffff',
              textColor: '#111827',
              color: '#111827',
              fontSize: 14.5,
              fontFamily: 'sans',
              fontWeight: 'medium',
              maxWidth: 480,
              padding: 11,
              createdAt: Date.now(),
              expiresAt: Date.now() + 4500,
            },
          ];
          emit();
          schedule(() => {
            cursor = { ...cursor, clicking: false };
            emit();
            schedule(() => {
              cursor = { ...cursor, visible: false };
              annotations = annotations.filter((a) => !a.isSpeech);
              state = inputMode === 'voice' && !muted ? 'listening' : 'paused';
              statusLine = 'Ready';
              emit();
            }, 2200);
          }, 500);
          return;
        } else {
          // Honest response instead of blindly clicking Export Final!
          addLog(
            'assistant',
            `Preview sandbox doesn't run a live LLM for "${clean}" yet. Connect an API key in Settings and launch \`npm start\` for real desktop actions, or try "Glass & Ink", "Guide Mask", "Auto Grade", or "/".`,
          );
          pushTl('plan', 'Preview response (no live API)', 'ok', lastLatencyMs);
        }
        state = inputMode === 'voice' && !muted ? 'listening' : 'paused';
        statusLine = 'Ready';
        emit();
      }, 220);
    },
    setMode: async (mode: SessionMode) => {
      settings.mode = mode;
      addLog('system', `Switched to ${mode === 'teach' ? 'Teach (draw & explain)' : 'Act (control enabled)'} mode.`);
      emitSettings();
    },
    setInputMode: async (mode) => {
      inputMode = mode;
      muted = mode === 'text';
      state = mode === 'voice' ? 'listening' : 'paused';
      statusLine = mode === 'voice' ? 'Listening live…' : 'Ready';
      emit();
    },
    setReplyMode: async (mode: ReplyMode) => {
      settings.replyMode = mode;
      settings.autoSpeakReplies = mode === 'voice';
      if (mode === 'text') stopAudioListeners.forEach((cb) => cb());
      addLog('system', `Replies set to ${mode === 'voice' ? 'spoken voice' : 'on-screen text'}.`);
      emitSettings();
    },
    setMuted: async (m) => {
      muted = m;
      if (m) stopAudioListeners.forEach((cb) => cb());
      statusLine = m ? 'Mic muted' : 'Listening';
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
      pendingKind = 'none';
      cursor = { ...cursor, visible: false, clicking: false };
      state = 'paused';
      if (decision === 'deny') {
        canResume = true;
        statusLine = 'Action denied — click Resume or send a new instruction';
        addLog('action', `Denied: ${summary}`, 'blocked');
        pushTl('gate', `Denied: ${summary}`, 'blocked');
      } else {
        canResume = false;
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
    checkForUpdates: async () => ({ status: 'up-to-date', currentVersion: '0.2.6' }),
    installUpdate: async () => ({ ok: false, message: 'Updates are available in the desktop app.' }),
    getAppVersion: async () => '0.2.6',
    sendAudioChunk: async () => undefined,
    commitAudio: async () => undefined,
    transcribeUtterance: async () => ({ ok: false, error: 'Voice transcription requires the desktop app.' }),
    tinyAsrGetStatus: async () => ({
      modelsDir: '%APPDATA%/spacedive/models/tinyasr',
      vadDownloaded: false,
      vadSizeBytes: 0,
      paraDownloaded: false,
      paraSizeBytes: 0,
      installedPacks: [],
      totalSizeBytes: 0,
      activeDownloadPackId: null,
    }),
    tinyAsrDownloadPack: async () => {
      throw new Error('Model downloads require the desktop app.');
    },
    tinyAsrCancelDownload: async () => false,
    tinyAsrDeletePack: async () => ({
      freedBytes: 0,
      status: {
        modelsDir: '%APPDATA%/spacedive/models/tinyasr',
        vadDownloaded: false,
        vadSizeBytes: 0,
        paraDownloaded: false,
        paraSizeBytes: 0,
        installedPacks: [],
        totalSizeBytes: 0,
        activeDownloadPackId: null,
      },
    }),
    tinyAsrLoadPack: async () => {
      throw new Error('TinyASR offline loading requires the desktop app.');
    },
    onTinyAsrProgress: () => () => undefined,
    reportVoiceError: async () => undefined,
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
    setHudHeight: async () => undefined,
    setHudInteractive: async () => undefined,
    moveHudBy: async () => undefined,
    resetHudPosition: async () => undefined,
    quitApp: async () => undefined,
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
    onStopAudio: (cb) => {
      stopAudioListeners.add(cb);
      return () => stopAudioListeners.delete(cb);
    },
    onTriggerEscape: () => () => undefined,
    onUpdateAvailable: () => () => undefined,
    onUpdateProgress: () => () => undefined,
  };

  return api;
}

export const spaceDive: SpaceDiveAPI =
  typeof window !== 'undefined' && window.spacedive
    ? window.spacedive
    : createBrowserDemoAPI();

export const isElectronEnv =
  typeof window !== 'undefined' && Boolean(window.spacedive);
