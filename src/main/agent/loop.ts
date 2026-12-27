import { randomUUID } from 'node:crypto';
import { MODEL_SPEED_PROFILES, NOTE_COLOR_PRESETS } from '../../shared/defaults';
import { deriveProviderDisplayLabel } from '../../shared/provider-label';
import { assessToolCallRisk } from '../../shared/safety';
import { parseSlashCommand } from '../../shared/slash';
import {
  getToolsForMode,
  parseComputerAction,
  parseOverlayAnnotation,
  summarizeToolCall,
} from '../../shared/tools';
import type {
  ActionCursorState,
  ActionSpeed,
  CaptureFrame,
  ConfirmDecision,
  DisplayInfo,
  MemoryItem,
  ModelSpeed,
  OverlayAnnotation,
  PendingConfirmation,
  PersistedSession,
  ProviderProfile,
  ReplyMode,
  RiskCategory,
  SessionMode,
  SessionSnapshot,
  SessionState,
  SpaceDiveSettings,
  StepEvent,
  ToolCall,
  ToolResult,
  TranscriptEntry,
} from '../../shared/types';
import { focusOrLaunchApp } from '../input/app-switcher';
import type { ActionExecutor } from '../input/executor';
import { sleepAbortable } from '../input/types';
import { readUiTree, type UiElement, type UiTreeResult } from '../input/ui-tree';
import {
  calculateTurnCost,
  isTransientError,
  type AgentTurnMessage,
  type TurnModelAdapter,
} from '../providers/base';
import {
  createRealtimeSession,
  createTurnAdapter,
  isRealtimeProvider,
} from '../providers/registry';
import type { RealtimeSession } from '../providers/realtime';
import { FrameDiffDetector } from './frame-diff';
import { normalizeZoomRegion, type ZoomRegion1000 } from './grounding';
import { GroundingCache } from './grounding-cache';
import { parseInstantCommand } from './instant';
import { LoopGuard } from './loop-guard';
import { buildSystemPrompt } from './prompt';
import { computeEncodedFrameDelta } from './visual-proof';

export interface AgentLoopDeps {
  getSettings: () => SpaceDiveSettings;
  updateSettings: (patch: Partial<SpaceDiveSettings>) => SpaceDiveSettings;
  getMemory: () => MemoryItem[];
  addMemory?: (text: string) => MemoryItem[];
  loadSession?: () => PersistedSession | null;
  saveSession?: (session: PersistedSession) => void;
  clearSession?: () => void;
  captureFrame: (
    displayId: string | undefined,
    modelSpeed: ModelSpeed,
    markPoint?: { x: number; y: number },
    dragLine?: { x1: number; y1: number; x2: number; y2: number },
  ) => Promise<CaptureFrame>;
  captureRegion?: (
    displayId: string | undefined,
    region: ZoomRegion1000,
  ) => Promise<CaptureFrame>;
  readUiTree?: (
    display: DisplayInfo,
    opts: { query?: string; dryRun?: boolean; signal?: AbortSignal },
  ) => Promise<UiTreeResult>;
  resolveDisplay: (displayId?: string) => DisplayInfo;
  executor: ActionExecutor;
  onSnapshot: (snapshot: SessionSnapshot) => void;
  onAudioOutput?: (pcm16Base64: string, sampleRate: number) => void;
  onSpeakText?: (text: string) => void;
  onStopAudio?: () => void;
  onOverlayResetInteractive?: () => void;
  /** Runs around real desktop input / UI-tree inspection to blur SpaceDive's HUD and dodge overlapping clicks. */
  withInputTargetReady?: <T>(
    opts: {
      isKeyboard?: boolean;
      point?: { x: number; y: number };
      display?: DisplayInfo;
      dryRun?: boolean;
    },
    fn: () => Promise<T>,
  ) => Promise<T>;
  createAdapter?: (profile: ProviderProfile) => TurnModelAdapter;
  createRealtime?: typeof createRealtimeSession;
}

export class AgentLoop {
  private sessionId: string = randomUUID();
  private state: SessionState = 'idle';
  private inputMode: 'voice' | 'text' = 'text';
  private muted = false;
  private speaking = false;
  private stepCount = 0;
  private taskStepCount = 0;
  private extraTaskSteps = 0;
  private taskCapReached = false;
  private canResume = false;
  private sessionStartedAt = 0;
  private lastLatencyMs?: number;
  private lastTimings?: {
    captureMs: number;
    modelMs: number;
    actionMs: number;
    totalMs: number;
  };
  private framePumpInFlight = false;
  private estimatedCostUsd = 0;
  private costKnown = false;
  private costIsFree = false;
  private taskEnded = true;
  private canRetry = false;
  private lastSource: 'text' | 'voice' = 'text';
  private statusLine = 'Ready';
  private lastError?: string;
  private failedHotkeys: string[] = [];
  private budgetWarning?: string;
  private pendingConfirmation?: PendingConfirmation;
  private confirmResolver?: (decision: ConfirmDecision) => void;
  private confirmTimer?: ReturnType<typeof setTimeout>;
  private annotations: OverlayAnnotation[] = [];
  private transcript: TranscriptEntry[] = [];
  private timeline: StepEvent[] = [];
  private messages: AgentTurnMessage[] = [];
  private sessionAllowedCategories = new Set<RiskCategory>();
  private frameDiff = new FrameDiffDetector();
  private groundingCache = new GroundingCache(12);
  private loopGuard = new LoopGuard();
  private lastUiElements: UiElement[] = [];
  private lastFrameBase64?: string;
  private cursor: ActionCursorState = {
    visible: false,
    x: 0.5,
    y: 0.5,
    mode: 'act',
  };
  private abortController: AbortController | null = null;
  private realtime: RealtimeSession | null = null;
  private realtimeQueue: Promise<void> = Promise.resolve();
  private frameTimer?: ReturnType<typeof setInterval>;
  private elapsedTimer?: ReturnType<typeof setInterval>;
  private persistTimer?: ReturnType<typeof setTimeout>;
  private expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private activeRun = false;
  private queuedSteering?: { text: string; source: 'text' | 'voice' };

  constructor(private readonly deps: AgentLoopDeps) {
    const saved = this.deps.loadSession?.();
    if (saved) {
      this.sessionId = saved.sessionId || randomUUID();
      this.sessionStartedAt = saved.sessionStartedAt || 0;
      this.stepCount = saved.stepCount || 0;
      this.estimatedCostUsd = saved.estimatedCostUsd || 0;
      this.costKnown = Boolean(saved.costKnown);
      this.costIsFree = Boolean(saved.costIsFree);
      this.lastLatencyMs = saved.lastLatencyMs;
      this.transcript = saved.transcript ?? [];
      this.timeline = saved.timeline ?? [];
      // Keep LLM context clean on launch so earlier failed tasks never bleed in.
      this.messages = [];
      this.taskEnded = true;
    }
  }

  private getActiveProvider(): ProviderProfile {
    const settings = this.deps.getSettings();
    return (
      settings.providers.find((p) => p.id === settings.activeProviderId) ??
      settings.providers[0]
    );
  }

  private getFallbackProvider(primaryId: string): ProviderProfile | null {
    const settings = this.deps.getSettings();
    if (!settings.fallbackProviderId || settings.fallbackProviderId === primaryId) return null;
    const candidate = settings.providers.find((p) => p.id === settings.fallbackProviderId) ?? null;
    if (!candidate) return null;
    // Realtime-only profiles without a companion model should not be used for REST failover.
    if (isRealtimeProvider(candidate) && !candidate.companionModel) return null;
    return candidate;
  }

  setFailedHotkeys(failed: string[]): void {
    this.failedHotkeys = failed;
    this.emit();
  }

  private pushTimeline(
    phase: StepEvent['phase'],
    label: string,
    status: StepEvent['status'],
    durationMs?: number,
  ): void {
    this.timeline.push({
      id: `tl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      phase,
      label,
      status,
      durationMs,
      timestamp: Date.now(),
    });
    if (this.timeline.length > 30) {
      this.timeline.splice(0, this.timeline.length - 30);
    }
  }

  getSnapshot(): SessionSnapshot {
    const settings = this.deps.getSettings();
    const provider = this.getActiveProvider();
    const elapsedSec =
      this.sessionStartedAt > 0
        ? Math.floor((Date.now() - this.sessionStartedAt) / 1000)
        : 0;
    const activeModel = isRealtimeProvider(provider) && this.inputMode === 'text' && provider.companionModel
      ? provider.companionModel
      : settings.modelSpeed === 'fastest' && provider.fastestModel
        ? provider.fastestModel
        : provider.model;

    return {
      sessionId: this.sessionId,
      state: this.state,
      mode: settings.mode,
      inputMode: this.inputMode,
      replyMode: settings.replyMode ?? (settings.autoSpeakReplies ? 'voice' : 'text'),
      muted: this.muted,
      speaking: this.speaking,
      activeProviderName: deriveProviderDisplayLabel(provider),
      activeModel,
      isRealtime: isRealtimeProvider(provider),
      actionSpeed: settings.actionSpeed,
      modelSpeed: settings.modelSpeed,
      stepCount: this.stepCount,
      taskStepCount: this.taskStepCount,
      taskStepLimit: settings.usage.maxStepsPerTask > 0
        ? settings.usage.maxStepsPerTask + this.extraTaskSteps
        : undefined,
      taskCapReached: this.taskCapReached,
      canResume: this.canResume,
      queuedPrompt: this.queuedSteering?.text,
      elapsedSec,
      lastLatencyMs: this.lastLatencyMs,
      estimatedCostUsd: this.estimatedCostUsd,
      costKnown: this.costKnown,
      costIsFree: this.costIsFree,
      visionEnabled: provider.supportsVision,
      dryRun: Boolean(settings.dryRun),
      canRetry: this.canRetry,
      skippedFrames: this.frameDiff.skippedCount,
      overlayStyle: { ...settings.overlayStyle },
      cursorStyle: settings.cursorStyle ? { ...settings.cursorStyle } : undefined,
      lastError: this.lastError,
      lastTimings: this.lastTimings ? { ...this.lastTimings } : undefined,
      failedHotkeys: this.failedHotkeys.length > 0 ? [...this.failedHotkeys] : undefined,
      pendingConfirmation: this.pendingConfirmation
        ? { ...this.pendingConfirmation }
        : undefined,
      statusLine: this.statusLine,
      budgetWarning: this.budgetWarning,
      cursor: { ...this.cursor, mode: settings.mode },
      annotations: this.annotations.map((a) => ({ ...a })),
      transcript: this.transcript.slice(-80),
      timeline: this.timeline.slice(-12),
      memory: this.deps.getMemory(),
    };
  }

  private schedulePersist(): void {
    if (!this.deps.saveSession || this.sessionStartedAt === 0) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.deps.saveSession?.({
        sessionId: this.sessionId,
        sessionStartedAt: this.sessionStartedAt,
        stepCount: this.stepCount,
        estimatedCostUsd: this.estimatedCostUsd,
        costKnown: this.costKnown,
        costIsFree: this.costIsFree,
        lastLatencyMs: this.lastLatencyMs,
        transcript: this.transcript,
        timeline: this.timeline,
      });
    }, 250);
  }

  private emit(persist = true): void {
    this.deps.onSnapshot(this.getSnapshot());
    if (persist) {
      this.schedulePersist();
    }
  }

  private addTranscript(
    role: TranscriptEntry['role'],
    text: string,
    extra: Partial<Pick<TranscriptEntry, 'source' | 'status'>> = {},
  ): void {
    const clean = text.trim();
    if (!clean) return;
    this.transcript.push({
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      text: clean,
      timestamp: Date.now(),
      ...extra,
    });
    if (this.transcript.length > 200) {
      this.transcript.splice(0, this.transcript.length - 200);
    }
  }

  private pruneHistory(): void {
    // Keep only 1 live screenshot in fastest mode (matches DeskDive/freefall/localdive)
    // and 2 in default mode for visual comparison & grounding accuracy.
    const maxImages = this.deps.getSettings().modelSpeed === 'fastest' ? 1 : 2;
    let seen = 0;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.image) {
        seen++;
        if (seen > maxImages) m.image = undefined;
      }
      if (m.toolResults) {
        for (const tr of m.toolResults) {
          if (tr.imageBase64) {
            seen++;
            if (seen > maxImages) {
              tr.imageBase64 = undefined;
              tr.imageMime = undefined;
            }
          }
        }
      }
    }
    // Trim very old text history safely at a user boundary so tool_call/result pairs stay intact.
    if (this.messages.length > 48) {
      let cut = this.messages.length - 36;
      while (cut < this.messages.length && this.messages[cut].role !== 'user') {
        cut++;
      }
      if (cut > 0 && cut < this.messages.length) {
        this.messages.splice(0, cut);
      }
    }
  }

  private checkBudgets(): boolean {
    const settings = this.deps.getSettings();
    const { maxSessionMinutes, maxStepsPerTask, warnThreshold } = settings.usage;
    this.budgetWarning = undefined;
    this.taskCapReached = false;

    if (maxStepsPerTask > 0) {
      const limit = maxStepsPerTask + this.extraTaskSteps;
      const ratio = this.taskStepCount / limit;
      if (ratio >= 1) {
        this.taskCapReached = true;
        this.canResume = true;
        this.budgetWarning = `Paused at ${limit} steps for this task. Click Continue (+25) or send a new prompt.`;
        return true;
      }
      if (ratio >= warnThreshold) {
        this.budgetWarning = `${this.taskStepCount}/${limit} steps used for this task.`;
      }
    }

    if (maxSessionMinutes > 0 && this.sessionStartedAt > 0) {
      const elapsedMin = (Date.now() - this.sessionStartedAt) / 60000;
      const ratio = elapsedMin / maxSessionMinutes;
      if (ratio >= 1) {
        this.canResume = true;
        this.budgetWarning = `Session reached ${maxSessionMinutes}m soft budget cap.`;
        return true;
      }
      if (ratio >= warnThreshold && !this.budgetWarning) {
        this.budgetWarning = `${Math.round(elapsedMin)}m / ${maxSessionMinutes}m session budget used.`;
      }
    }

    return false;
  }

  private ensureSessionStarted(): void {
    if (this.sessionStartedAt === 0) {
      this.sessionId = randomUUID();
      this.sessionStartedAt = Date.now();
      this.messages = [];
      this.transcript = [];
      this.timeline = [];
      this.stepCount = 0;
      this.taskStepCount = 0;
      this.extraTaskSteps = 0;
      this.taskCapReached = false;
      this.canResume = false;
      this.estimatedCostUsd = 0;
      this.costKnown = false;
      this.costIsFree = false;
      this.lastLatencyMs = undefined;
      this.budgetWarning = undefined;
      this.lastError = undefined;
      this.sessionAllowedCategories.clear();
      this.frameDiff.reset();
      this.loopGuard.reset();
      this.deps.executor.resetCursorBaseline();
    }
    if (!this.elapsedTimer) {
      this.elapsedTimer = setInterval(() => {
        if (this.state !== 'idle') this.emit();
      }, 1000);
    }
  }

  async startSession(): Promise<void> {
    this.ensureSessionStarted();
    const provider = this.getActiveProvider();

    if (isRealtimeProvider(provider) && this.inputMode === 'voice') {
      try {
        await this.connectRealtime(provider);
        this.state = 'listening';
        this.statusLine = `Listening live (${provider.name})`;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        this.state = 'error';
        this.statusLine = this.lastError.slice(0, 90);
        this.addTranscript('system', `Voice connection failed: ${this.lastError}`, { status: 'error' });
      }
    } else {
      this.state = this.inputMode === 'voice' && !this.muted ? 'listening' : 'paused';
      this.statusLine =
        this.state === 'listening'
          ? 'Listening — speak a command…'
          : 'Ready — type an instruction or "/" for commands';
    }
    this.emit();
  }

  private async connectRealtime(provider: ProviderProfile): Promise<void> {
    this.disconnectRealtime();
    const settings = this.deps.getSettings();
    const display = this.deps.resolveDisplay(settings.preferredDisplayId);
    const systemPrompt = buildSystemPrompt({
      mode: settings.mode,
      settings,
      memory: this.deps.getMemory(),
      screenWidth: display.width,
      screenHeight: display.height,
      platform: process.platform,
    });
    const tools = getToolsForMode(settings.mode);
    const factory = this.deps.createRealtime ?? createRealtimeSession;

    const session = factory(
      provider,
      systemPrompt,
      tools,
      {
        onTranscriptUser: (text) => {
          this.addTranscript('user', text, { source: 'voice' });
          this.emit();
        },
        onTranscriptAssistant: (text, isFinal) => {
          if (isFinal) {
            this.addTranscript('assistant', text, { source: 'voice' });
            this.showSpeechOnScreen(text);
          } else {
            this.statusLine = text.slice(0, 90);
          }
          this.emit();
        },
        onAudioOutput: (pcm, rate) => {
          const s = this.deps.getSettings();
          if (s.replyMode === 'text') return;
          this.speaking = true;
          this.deps.onAudioOutput?.(pcm, rate);
        },
        onSpeechStart: () => {
          this.speaking = false;
          this.deps.onStopAudio?.();
          this.realtime?.interrupt();
        },
        onToolCall: (call) => {
          // Serialize realtime tool calls in FIFO order so clicks never interleave.
          this.realtimeQueue = this.realtimeQueue
            .then(() => this.handleRealtimeToolCall(call))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              this.addTranscript('system', `Tool error: ${msg}`, { status: 'error' });
              this.emit();
            });
        },
        onError: (err) => {
          this.lastError = err;
          this.state = 'error';
          this.statusLine = `Realtime error: ${err.slice(0, 80)}`;
          this.addTranscript('system', `Realtime error: ${err}`, { status: 'error' });
          this.emit();
        },
        onClose: (reason) => {
          if (this.realtime === session) {
            this.realtime = null;
            this.stopFramePump();
            if (reason) {
              this.lastError = reason;
              this.state = 'error';
              this.statusLine = reason.slice(0, 80);
              this.emit();
            }
          }
        },
      },
      settings.modelSpeed,
      settings.replyMode ?? 'voice',
    );

    if (!session) return;
    await session.connect();
    this.realtime = session;
    this.startFramePump();
  }

  private startFramePump(): void {
    this.stopFramePump();
    const settings = this.deps.getSettings();
    const interval = MODEL_SPEED_PROFILES[settings.modelSpeed].frameIntervalMs;
    this.frameTimer = setInterval(async () => {
      if (this.framePumpInFlight || !this.realtime || this.state === 'idle' || this.state === 'paused') return;
      this.framePumpInFlight = true;
      try {
        const s = this.deps.getSettings();
        const frame = await this.deps.captureFrame(s.preferredDisplayId, s.modelSpeed);
        if (s.frameDiffEnabled !== false && !this.frameDiff.hasChanged(frame)) {
          return;
        }
        this.realtime?.sendScreenFrame(frame);
      } catch {
        // Skip transient capture errors
      } finally {
        this.framePumpInFlight = false;
      }
    }, Math.max(400, interval * 2));
  }

  private stopFramePump(): void {
    if (this.frameTimer) {
      clearInterval(this.frameTimer);
      this.frameTimer = undefined;
    }
  }

  private disconnectRealtime(): void {
    this.stopFramePump();
    if (this.realtime) {
      this.realtime.close();
      this.realtime = null;
    }
    this.speaking = false;
    this.deps.onStopAudio?.();
  }

  private async handleRealtimeToolCall(call: ToolCall): Promise<void> {
    if (this.checkBudgets()) {
      this.state = 'paused';
      this.statusLine = this.budgetWarning ?? 'Budget cap reached';
      this.realtime?.sendToolResult(call.id, call.name, this.statusLine);
      this.emit();
      return;
    }
    if (!this.abortController) {
      this.abortController = new AbortController();
    }
    try {
      const result = await this.executeSingleTool(call, this.abortController.signal);
      this.realtime?.sendToolResult(call.id, call.name, result.output);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.realtime?.sendToolResult(call.id, call.name, `Tool failed: ${msg}`);
    }
    this.emit();
  }

  async stopSession(reason = 'Stopped by user'): Promise<void> {
    this.interrupt(reason);
    this.disconnectRealtime();
    if (this.elapsedTimer) {
      clearInterval(this.elapsedTimer);
      this.elapsedTimer = undefined;
    }
    this.state = 'idle';
    this.statusLine = reason;
    this.cursor = { ...this.cursor, visible: false, clicking: false, dragging: false };
    this.sessionStartedAt = 0;
    this.stepCount = 0;
    this.sessionAllowedCategories.clear();
    this.deps.onOverlayResetInteractive?.();
    this.emit();
  }

  interrupt(reason = 'Interrupted'): void {
    this.abortController?.abort();
    this.abortController = null;
    this.realtime?.interrupt();
    this.speaking = false;
    this.deps.onStopAudio?.();
    this.queuedSteering = undefined;
    this.clearPendingConfirm('deny');
    if (this.state === 'acting' || this.state === 'thinking' || this.state === 'awaiting_confirm') {
      this.state = 'paused';
      this.statusLine = reason;
      this.addTranscript('system', reason, { status: 'paused' });
    }
    this.emit();
  }

  private handleSlash(text: string): boolean {
    const slash = parseSlashCommand(text);
    if (!slash) return false;
    const arg = slash.arg.trim();

    switch (slash.command) {
      case '/teach':
        this.setMode('teach');
        return true;
      case '/act':
        this.setMode('act');
        return true;
      case '/clear':
        this.clearAnnotations();
        this.addTranscript('action', 'Cleared overlay annotations', { source: 'tool', status: 'ok' });
        this.statusLine = 'Overlay cleared';
        this.emit();
        return true;
      case '/note': {
        const preset = NOTE_COLOR_PRESETS.find((p) => p.name.toLowerCase() === (arg || 'amber').toLowerCase());
        if (!preset) {
          this.addTranscript('system', 'Choose a note theme: slate, amber, mint, sky, coral, or paper.');
          this.emit();
          return true;
        }
        const s = this.deps.getSettings();
        this.deps.updateSettings({
          overlayStyle: {
            ...s.overlayStyle,
            noteBackground: preset.background,
            noteTextColor: preset.textColor,
            accentColor: preset.accentColor,
          },
        });
        this.annotations = this.annotations.map((a) =>
          a.kind === 'note'
            ? { ...a, background: preset.background, textColor: preset.textColor, color: preset.accentColor }
            : { ...a, color: preset.accentColor },
        );
        this.addTranscript('system', `Switched note theme to ${preset.name}.`);
        this.emit();
        return true;
      }
      case '/speed': {
        if (arg === 'deliberate' || arg === 'balanced' || arg === 'fast') {
          this.setSpeeds({ actionSpeed: arg });
          this.addTranscript('system', `Action speed set to ${arg}.`);
        } else {
          this.addTranscript('system', 'Usage: /speed deliberate | balanced | fast');
        }
        this.emit();
        return true;
      }
      case '/model': {
        if (arg === 'default' || arg === 'fastest') {
          this.setSpeeds({ modelSpeed: arg });
          this.addTranscript('system', `Model speed set to ${arg}.`);
        } else {
          this.addTranscript('system', 'Usage: /model default | fastest');
        }
        this.emit();
        return true;
      }
      case '/reply': {
        if (arg === 'text' || arg === 'voice') {
          this.setReplyMode(arg);
        } else {
          this.addTranscript('system', 'Usage: /reply text | voice');
          this.emit();
        }
        return true;
      }
      case '/remember': {
        if (arg && this.deps.addMemory) {
          this.deps.addMemory(arg);
          this.addTranscript('system', `Saved to memory: "${arg}"`);
        } else {
          this.addTranscript('system', 'Usage: /remember <preference>');
        }
        this.emit();
        return true;
      }
      case '/new':
        this.newSession();
        return true;
      case '/stop':
        this.interrupt('Stopped via /stop');
        return true;
      default:
        return false;
    }
  }

  newSession(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.queuedSteering = undefined;
    this.clearPendingConfirm('deny');
    this.disconnectRealtime();
    this.deps.onStopAudio?.();
    this.sessionId = randomUUID();
    this.sessionStartedAt = 0;
    this.stepCount = 0;
    this.taskStepCount = 0;
    this.extraTaskSteps = 0;
    this.taskCapReached = false;
    this.canResume = false;
    this.estimatedCostUsd = 0;
    this.costKnown = false;
    this.costIsFree = false;
    this.lastLatencyMs = undefined;
    this.budgetWarning = undefined;
    this.lastError = undefined;
    this.canRetry = false;
    this.messages = [];
    this.transcript = [];
    this.timeline = [];
    this.annotations = [];
    this.sessionAllowedCategories.clear();
    this.frameDiff.reset();
    this.loopGuard.reset();
    this.deps.executor.resetCursorBaseline();
    this.deps.onOverlayResetInteractive?.();
    this.taskEnded = true;
    this.state = 'idle';
    this.statusLine = 'Ready';
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    this.deps.clearSession?.();
    this.emit();
  }

  /** Resumes from the exact failed/paused step keeping conversation context intact. */
  async retryLastTurn(): Promise<void> {
    if (this.activeRun || this.messages.length === 0) return;
    this.lastError = undefined;
    this.canRetry = false;
    this.canResume = false;
    this.taskEnded = false;
    this.deps.executor.resetCursorBaseline();
    this.addTranscript('system', 'Retrying failed step…');
    this.emit();
    await this.runTurnLoop(undefined, this.lastSource);
  }

  /** Un-wedges a paused session (e.g. after mouse takeover, deny, or step cap) and resumes cleanly. */
  async resumeSession(): Promise<void> {
    if (this.activeRun) return;
    this.deps.executor.resetCursorBaseline();
    this.lastError = undefined;
    this.canResume = false;
    this.canRetry = false;
    if (this.taskCapReached) {
      this.extraTaskSteps += 25;
      this.taskCapReached = false;
      this.budgetWarning = undefined;
    }
    if (this.messages.length === 0) {
      this.state = 'paused';
      this.statusLine = 'Ready — type an instruction to continue';
      this.emit();
      return;
    }
    this.taskEnded = false;
    this.addTranscript('system', 'Resuming…');
    this.emit();
    await this.runTurnLoop(undefined, this.lastSource);
  }

  /** Grants extra steps to the current task when the per-task cap is reached and immediately resumes. */
  async extendTaskSteps(extra = 25): Promise<void> {
    const safeExtra = Math.max(5, Math.min(200, Math.round(extra || 25)));
    this.extraTaskSteps += safeExtra;
    this.taskCapReached = false;
    this.budgetWarning = undefined;
    this.addTranscript('system', `Added +${safeExtra} steps for this task.`);
    this.emit();
    if (!this.activeRun && this.messages.length > 0) {
      await this.resumeSession();
    }
  }

  async sendUserText(text: string, source: 'text' | 'voice' = 'text'): Promise<void> {
    const clean = text.trim();
    if (!clean) return;

    if (/^(stop|halt|cancel|abort|never\s*mind|freeze)[.!]?$/i.test(clean)) {
      this.interrupt('Stopped on command');
      return;
    }

    if (this.handleSlash(clean)) return;

    this.ensureSessionStarted();
    this.lastError = undefined;
    this.canResume = false;
    this.taskCapReached = false;
    this.deps.executor.resetCursorBaseline();

    if (this.realtime) {
      this.addTranscript('user', clean, { source });
      this.realtime.sendText(clean);
      this.state = 'thinking';
      this.statusLine = 'Steering live session…';
      this.emit();
      return;
    }

    if (this.activeRun) {
      // Mid-task steering: inject immediately and abort the current turn so SpaceDive redirects cleanly.
      this.addTranscript('user', clean, { source });
      this.queuedSteering = { text: clean, source };
      this.abortController?.abort();
      this.clearPendingConfirm('deny');
      this.statusLine = `Queued: ${clean.slice(0, 60)}`;
      this.emit();
      return;
    }

    // Start fresh LLM context, per-task step budget, and task-scoped safety approvals.
    if (this.taskEnded) {
      this.messages = [];
      this.taskStepCount = 0;
      this.extraTaskSteps = 0;
      this.taskCapReached = false;
      this.budgetWarning = undefined;
      this.sessionAllowedCategories.clear();
      this.loopGuard.reset();
      this.taskEnded = false;
    }

    this.addTranscript('user', clean, { source });

    // Zero-LLM instant fast-path for unambiguous deterministic commands (<50ms).
    const instant = parseInstantCommand(clean);
    if (instant) {
      const settings = this.deps.getSettings();
      if (instant.kind === 'clear_overlay') {
        this.clearAnnotations();
        this.statusLine = 'Cleared overlay';
        this.pushTimeline('done', instant.label, 'ok', 1);
        this.emit();
        return;
      }
      if (settings.mode === 'act') {
        const tStart = Date.now();
        try {
          this.state = 'acting';
          this.statusLine = instant.label;
          this.emit(false);
          if (instant.kind === 'focus_app') {
            const ac = new AbortController();
            const res = await focusOrLaunchApp(instant.app, {
              launchIfMissing: instant.launchIfMissing,
              dryRun: settings.dryRun,
              signal: ac.signal,
            });
            if (res.ok) {
              const dt = Date.now() - tStart;
              this.stepCount++;
              this.lastTimings = { captureMs: 0, modelMs: 0, actionMs: dt, totalMs: dt };
              this.addTranscript('action', `${res.message} (instant, ${dt}ms)`, { source: 'tool', status: 'ok' });
              this.pushTimeline('done', `${instant.label} (instant)`, 'ok', dt);
              this.state = this.inputMode === 'voice' && !this.muted ? 'listening' : 'paused';
              this.statusLine = res.message;
              this.emit();
              return;
            }
            // Fall through to normal LLM loop if app switch couldn't find the app
          } else {
            const display = this.deps.resolveDisplay(settings.preferredDisplayId);
            const ac = new AbortController();
            await this.deps.executor.run(
              instant.kind === 'scroll'
                ? { type: 'scroll', x: 0.5, y: 0.5, dy: instant.dy, label: instant.label }
                : { type: 'press_key', key: instant.key, label: instant.label },
              display,
              {
                speed: settings.actionSpeed,
                driverMode: settings.inputDriver,
                dryRun: settings.dryRun,
                humanInputPriority: settings.safety.humanInputPriority,
                mouseTakeoverThresholdPx: settings.safety.mouseTakeoverThresholdPx,
                signal: ac.signal,
              },
            );
            const dt = Date.now() - tStart;
            this.stepCount++;
            this.lastTimings = { captureMs: 0, modelMs: 0, actionMs: dt, totalMs: dt };
            this.addTranscript('action', `${instant.label} (instant, ${dt}ms)`, { source: 'tool', status: 'ok' });
            this.pushTimeline('done', `${instant.label} (instant)`, 'ok', dt);
            this.state = this.inputMode === 'voice' && !this.muted ? 'listening' : 'paused';
            this.statusLine = instant.label;
            this.emit();
            return;
          }
        } catch {
          // Fall through to full agent loop if instant path fails
        }
      }
    }

    await this.runTurnLoop(clean, source);
  }

  private async runTurnLoop(initialPrompt: string | undefined, source: 'text' | 'voice'): Promise<void> {
    this.activeRun = true;
    let promptText: string | undefined = initialPrompt;
    let promptSource = source;
    let resumeExisting = initialPrompt === undefined && this.messages.length > 0;

    try {
      while (promptText || resumeExisting) {
        const controller = new AbortController();
        this.abortController = controller;
        this.queuedSteering = undefined;

        const settings = this.deps.getSettings();
        const provider = this.getActiveProvider();
        const adapterFactory = this.deps.createAdapter ?? createTurnAdapter;
        const adapter = adapterFactory(provider);
        const turnDisplay = this.deps.resolveDisplay(settings.preferredDisplayId);
        const tools = getToolsForMode(settings.mode);

        let turnCaptureMs = 0;
        if (promptText) {
          this.state = 'thinking';
          this.statusLine = 'Observing screen…';
          this.emit();

          let frame: CaptureFrame | undefined;
          const capT0 = Date.now();
          try {
            frame = await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed);
          } catch (err) {
            this.addTranscript(
              'system',
              `Screen capture unavailable (${err instanceof Error ? err.message : String(err)}). Continuing text-only.`,
              { status: 'error' },
            );
          }
          turnCaptureMs += Date.now() - capT0;
          if (frame?.base64) {
            this.lastFrameBase64 = frame.base64;
          }

          this.messages.push({ role: 'user', text: promptText, image: frame });
          this.pruneHistory();
          promptText = undefined;
        }
        resumeExisting = false;

        let finished = false;
        while (!finished && !controller.signal.aborted) {
          if (this.checkBudgets()) {
            this.state = 'paused';
            this.statusLine = this.budgetWarning ?? 'Budget cap reached';
            this.addTranscript('system', this.statusLine, { status: 'paused' });
            this.emit();
            finished = true;
            break;
          }

          const currentSettings = this.deps.getSettings();
          const activeModelLabel =
            currentSettings.modelSpeed === 'fastest' && provider.fastestModel
              ? provider.fastestModel
              : provider.companionModel || provider.model;
          const systemPrompt = buildSystemPrompt({
            mode: currentSettings.mode,
            settings: currentSettings,
            memory: this.deps.getMemory(),
            screenWidth: turnDisplay.width,
            screenHeight: turnDisplay.height,
            platform: process.platform,
          });

          this.state = 'thinking';
          this.statusLine = `Thinking (${activeModelLabel})…`;
          this.pushTimeline('plan', `Plan via ${activeModelLabel}`, 'running');
          this.emit();

          const t0 = Date.now();
          let resp;
          let usedProviderKind: ProviderProfile['kind'] = adapter.profile.kind;
          const runWithRetry = async (target: TurnModelAdapter, label: string) => {
            const maxAttempts = 3;
            let lastErr: unknown;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
              if (controller.signal.aborted) {
                throw new Error('Aborted');
              }
              try {
                return await target.runTurn({
                  systemPrompt,
                  messages: this.messages,
                  tools,
                  modelSpeed: currentSettings.modelSpeed,
                  signal: controller.signal,
                });
              } catch (err) {
                lastErr = err;
                const userAborted = controller.signal.aborted;
                const retryable = !userAborted && isTransientError(err);
                if (!retryable || attempt >= maxAttempts) {
                  throw err;
                }
                const nextAttempt = attempt + 1;
                const delayMs = attempt === 1 ? 400 : 1200;
                this.statusLine = `Retrying ${label}… ${nextAttempt}/${maxAttempts}`;
                this.pushTimeline('plan', `Retrying… ${nextAttempt}/${maxAttempts}`, 'running');
                this.emit();
                await sleepAbortable(delayMs, controller.signal);
              }
            }
            throw lastErr;
          };

          try {
            resp = await runWithRetry(adapter, activeModelLabel);
          } catch (primaryErr) {
            const fb = !controller.signal.aborted ? this.getFallbackProvider(provider.id) : null;
            if (!fb) throw primaryErr;
            const fbLabel = deriveProviderDisplayLabel(fb);
            this.addTranscript(
              'system',
              `Primary provider failed — failing over to ${fbLabel} (${fb.model}).`,
              { status: 'paused' },
            );
            this.pushTimeline('plan', `Failover → ${fbLabel}`, 'running');
            this.emit();
            const fbAdapter = adapterFactory(fb);
            usedProviderKind = fbAdapter.profile.kind;
            resp = await runWithRetry(fbAdapter, fb.model || fbLabel);
          }

          const turnMs = Date.now() - t0;
          this.lastLatencyMs = turnMs;
          const costProfile =
            usedProviderKind === adapter.profile.kind
              ? provider
              : this.getFallbackProvider(provider.id) ?? provider;
          const turnCost = calculateTurnCost(costProfile, activeModelLabel, resp.usage);
          if (turnCost.known) {
            this.costKnown = true;
            this.costIsFree = turnCost.isFree && this.estimatedCostUsd === 0;
            this.estimatedCostUsd += turnCost.costUsd;
          } else {
            this.costKnown = false;
            this.costIsFree = false;
          }
          this.pushTimeline(
            'plan',
            resp.toolCalls.length > 0
              ? `Planned ${resp.toolCalls.length} action${resp.toolCalls.length === 1 ? '' : 's'}`
              : 'Responded',
            'ok',
            turnMs,
          );

          if (controller.signal.aborted) break;

          if (resp.text) {
            this.addTranscript('assistant', resp.text, { source: promptSource });
            this.showSpeechOnScreen(resp.text);
            const shouldSpeak =
              (currentSettings.replyMode ?? (currentSettings.autoSpeakReplies ? 'voice' : 'text')) === 'voice';
            if (shouldSpeak && !this.muted) {
              this.deps.onSpeakText?.(resp.text);
            }
          }

          this.messages.push({
            role: 'assistant',
            text: resp.text,
            toolCalls: resp.toolCalls,
            rawAssistant: resp.rawAssistant,
            rawProviderKind: usedProviderKind,
          });

          if (resp.toolCalls.length === 0) {
            this.lastTimings = {
              captureMs: turnCaptureMs,
              modelMs: turnMs,
              actionMs: 0,
              totalMs: turnCaptureMs + turnMs,
            };
            turnCaptureMs = 0;
            this.state = this.inputMode === 'voice' && !this.muted ? 'listening' : 'paused';
            this.statusLine = resp.text ? resp.text.slice(0, 72) : 'Waiting for your next instruction';
            this.taskEnded = true;
            finished = true;
            break;
          }

          // Execute tool calls while GUARANTEEING every call.id receives a matching ToolResult
          // (prevents HTTP 400 orphaned tool_calls on abort, deny, finish, pause, or error).
          // Safe batching: allow click -> type_text -> press_key chains in ONE round-trip,
          // pausing for reobserve only before a second pointer click/drag (e.g. menu -> submenu).
          const results: ToolResult[] = [];
          const answeredIds = new Set<string>();
          let denied = false;
          let reobserve = false;
          let turnActionMs = 0;
          const isPointerClickOrDrag = (name: string) =>
            name === 'click' || name === 'click_element' || name === 'double_click' || name === 'right_click' || name === 'middle_click' || name === 'drag';
          try {
            for (let idx = 0; idx < resp.toolCalls.length; idx++) {
              const call = resp.toolCalls[idx];
              if (controller.signal.aborted || denied || reobserve) break;
              const nextCall = resp.toolCalls[idx + 1];
              const isClickAction =
                call.name === 'click' || call.name === 'click_element' || call.name === 'double_click' || call.name === 'right_click';
              const mustReobserveBeforeNext =
                isClickAction && Boolean(nextCall && isPointerClickOrDrag(nextCall.name));
              // Skip wasted intermediate capture when another safe step runs right after in the same batch.
              const skipPostCapture =
                Boolean(nextCall) && !mustReobserveBeforeNext && nextCall.name !== 'finish';
              const actT0 = Date.now();
              const tr = await this.executeSingleTool(call, controller.signal, turnDisplay, skipPostCapture);
              const stepDt = Date.now() - actT0;
              turnActionMs += stepDt;
              results.push(tr);
              answeredIds.add(call.id);
              this.pushTimeline(
                call.name === 'finish'
                  ? 'done'
                  : currentSettings.mode === 'teach'
                    ? 'teach'
                    : 'act',
                summarizeToolCall(call),
                tr.ok ? 'ok' : 'blocked',
                stepDt,
              );
              if (tr.output.startsWith('User denied')) {
                denied = true;
                finished = true;
                this.state = 'paused';
                this.statusLine = 'Action denied — paused for instructions';
                break;
              }
              if (call.name === 'finish') {
                finished = true;
                this.taskEnded = true;
                this.canRetry = false;
                this.state = this.inputMode === 'voice' && !this.muted ? 'listening' : 'paused';
                this.statusLine = String(call.args.summary ?? 'Task complete');
                break;
              }
              if ((this.state as SessionState) === 'paused') {
                finished = true;
                if (!this.canResume) {
                  this.taskEnded = true;
                }
                break;
              }
              // Guard against blind chained menu clicks (e.g. clicking a submenu before confirming it opened).
              if (tr.ok && mustReobserveBeforeNext && tr.imageBase64) {
                reobserve = true;
              }
            }
          } finally {
            for (const call of resp.toolCalls) {
              if (!answeredIds.has(call.id)) {
                results.push({
                  toolCallId: call.id,
                  name: call.name,
                  ok: false,
                  output: denied
                    ? 'Skipped because the previous action was denied by the user.'
                    : reobserve
                      ? 'Paused batch so you can verify the updated screenshot (confirm menu/window state) before the next click.'
                      : 'Skipped because execution was interrupted.',
                });
              }
            }
            if (results.length > 0) {
              this.messages.push({ role: 'tool', toolResults: results });
              this.pruneHistory();
            }
          }
          const totalMs = turnCaptureMs + turnMs + turnActionMs;
          this.lastTimings = {
            captureMs: turnCaptureMs,
            modelMs: turnMs,
            actionMs: turnActionMs,
            totalMs,
          };
          console.debug(
            `[SpaceDive timing] capture=${turnCaptureMs}ms model=${turnMs}ms action=${turnActionMs}ms total=${totalMs}ms`,
          );
          turnCaptureMs = 0;
          this.emit();
        }

        if (this.queuedSteering) {
          const next: { text: string; source: 'text' | 'voice' } = this.queuedSteering;
          this.queuedSteering = undefined;
          promptText = next.text;
          promptSource = next.source;
          this.taskEnded = false;
          this.canRetry = false;
        }
      }
    } catch (err) {
      if (this.queuedSteering) {
        const next: { text: string; source: 'text' | 'voice' } = this.queuedSteering;
        this.queuedSteering = undefined;
        promptText = next.text;
        this.activeRun = false;
        await this.runTurnLoop(next.text, next.source);
        return;
      }
      if (err instanceof Error && (err.name === 'AbortError' || err.message === 'Aborted')) {
        this.taskEnded = true;
        this.canRetry = false;
        if (this.state === 'thinking' || this.state === 'acting') {
          this.state = 'paused';
          this.statusLine = 'Paused';
        }
      } else {
        this.taskEnded = true;
        this.canRetry = this.messages.length > 0;
        this.lastSource = promptSource;
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = msg;
        this.state = 'error';
        this.statusLine = msg.slice(0, 96);
        this.addTranscript('system', `Error: ${msg}`, { status: 'error' });
      }
    } finally {
      this.activeRun = false;
      this.abortController = null;
      this.emit();
    }
  }

  private async executeSingleTool(
    call: ToolCall,
    signal: AbortSignal,
    fixedDisplay?: DisplayInfo,
    skipPostCapture = false,
  ): Promise<ToolResult> {
    const settings = this.deps.getSettings();
    const summary = summarizeToolCall(call);

    const computerAction = parseComputerAction(call);
    if (computerAction && settings.mode === 'teach') {
      this.addTranscript('action', `Blocked in Teach mode: ${summary}`, {
        source: 'tool',
        status: 'blocked',
      });
      return {
        toolCallId: call.id,
        name: call.name,
        ok: false,
        output: 'Cannot execute mouse/keyboard actions in Teach mode. Use overlay annotation tools instead.',
      };
    }

    // Safety review gate (sessionAllowedCategories kept in RAM only!).
    const safetyView = {
      ...settings.safety,
      sessionAllowedCategories: Array.from(this.sessionAllowedCategories),
    };
    if (call.name === 'click_element' && typeof call.args.label !== 'string') {
      const el = this.lastUiElements.find((e) => e.ref === Math.round(Number(call.args.ref)));
      if (el) call.args.label = el.name;
    }
    const risk = assessToolCallRisk(call, safetyView, settings.customInstructions);
    if (risk.requiresConfirm) {
      const decision = await this.awaitConfirmation(call, summary, risk);
      if (decision === 'deny' || signal.aborted) {
        this.canResume = !signal.aborted;
        this.addTranscript('action', `Denied: ${summary}`, { source: 'tool', status: 'blocked' });
        if (!signal.aborted) {
          const note = `Skipped "${summary}" as requested. Tell me how you'd like to proceed or click Resume to continue another way.`;
          this.addTranscript('assistant', note, { source: 'tool' });
          this.showSpeechOnScreen(note);
        }
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'User denied this action at the safety review gate. Ask how they would like to proceed.',
        };
      }
      if (decision === 'approve_session' && risk.category) {
        this.sessionAllowedCategories.add(risk.category);
      }
    }

    this.stepCount++;
    this.taskStepCount++;

    if (call.name === 'clear_annotations') {
      this.clearAnnotations();
      this.addTranscript('action', 'Cleared overlay annotations', { source: 'tool', status: 'ok' });
      this.emit();
      return { toolCallId: call.id, name: call.name, ok: true, output: 'Cleared all overlay marks.' };
    }

    if (call.name === 'set_note_style') {
      const a = call.args;
      const patchStyle = {
        ...settings.overlayStyle,
        ...(typeof a.background === 'string' ? { noteBackground: a.background } : {}),
        ...(typeof a.textColor === 'string' ? { noteTextColor: a.textColor } : {}),
        ...(typeof a.accentColor === 'string' ? { accentColor: a.accentColor } : {}),
        ...(typeof a.fontSize === 'number' && Number.isFinite(a.fontSize)
          ? { fontSize: Math.max(10, Math.min(48, a.fontSize)) }
          : {}),
        ...(typeof a.fontFamily === 'string'
          ? { fontFamily: a.fontFamily as typeof settings.overlayStyle.fontFamily }
          : {}),
        ...(typeof a.fontWeight === 'string'
          ? { fontWeight: a.fontWeight as typeof settings.overlayStyle.fontWeight }
          : {}),
        ...(typeof a.strokeWidth === 'number' && Number.isFinite(a.strokeWidth)
          ? { strokeWidth: Math.max(1, Math.min(12, a.strokeWidth)) }
          : {}),
      };
      this.deps.updateSettings({ overlayStyle: patchStyle });
      // Also update live non-speech annotations immediately so font/size/color changes take effect on screen!
      this.annotations = this.annotations.map((ann) =>
        ann.kind === 'note' && !ann.isSpeech
          ? {
              ...ann,
              background: patchStyle.noteBackground,
              textColor: patchStyle.noteTextColor,
              color: patchStyle.accentColor,
              fontSize: patchStyle.fontSize,
              fontFamily: patchStyle.fontFamily,
              fontWeight: patchStyle.fontWeight,
            }
          : ann.kind !== 'note'
            ? { ...ann, color: patchStyle.accentColor, strokeWidth: patchStyle.strokeWidth }
            : ann,
      );
      this.addTranscript('action', `Updated overlay style (${patchStyle.fontFamily ?? 'sans'} ${patchStyle.fontSize}px)`, {
        source: 'tool',
        status: 'ok',
      });
      this.emit();
      return { toolCallId: call.id, name: call.name, ok: true, output: 'Updated overlay note style.' };
    }

    if (call.name === 'update_annotation') {
      const count = this.applyAnnotationUpdate(call.args);
      this.addTranscript('action', count > 0 ? `Updated ${count} on-screen item${count === 1 ? '' : 's'}` : 'No matching on-screen item found', {
        source: 'tool',
        status: count > 0 ? 'ok' : 'error',
      });
      this.emit();
      return {
        toolCallId: call.id,
        name: call.name,
        ok: count > 0,
        output: count > 0 ? `Updated ${count} annotation(s).` : 'No matching annotation found on screen.',
      };
    }

    const ann = parseOverlayAnnotation(
      call,
      `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      settings.overlayStyle,
    );
    if (ann) {
      this.annotations.push(ann);
      if (this.annotations.length > 24) {
        const dropped = this.annotations.shift();
        if (dropped) this.clearExpiryTimer(dropped.id);
      }
      if (ann.expiresAt) this.scheduleExpiry(ann.id, ann.expiresAt - Date.now());
      this.addTranscript('action', summary, { source: 'tool', status: 'ok' });
      this.emit();
      return { toolCallId: call.id, name: call.name, ok: true, output: `Overlay updated: ${summary}` };
    }

    if (call.name === 'focus_app') {
      if (settings.mode === 'teach') {
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'Blocked: Teach mode does not switch or launch apps.',
        };
      }
      this.state = 'acting';
      this.statusLine = summary;
      this.emit();
      const res = await focusOrLaunchApp(String(call.args.app ?? ''), {
        launchIfMissing: Boolean(call.args.launchIfMissing),
        dryRun: settings.dryRun,
        signal,
      });
      this.addTranscript('action', res.message, { source: 'tool', status: res.ok ? 'ok' : 'error' });
      this.emit();
      return {
        toolCallId: call.id,
        name: call.name,
        ok: res.ok,
        output: res.message,
      };
    }

    if (call.name === 'screenshot') {
      const frame = await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed);
      return {
        toolCallId: call.id,
        name: call.name,
        ok: true,
        output: `Captured fresh frame (${frame.width}x${frame.height}).`,
        imageBase64: frame.base64,
        imageMime: frame.mimeType,
      };
    }

    if (call.name === 'zoom_region') {
      const region = normalizeZoomRegion(call.args);
      if (!this.deps.captureRegion) {
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'Region zoom is unavailable on this capture backend.',
        };
      }
      const zoomed = await this.deps.captureRegion(settings.preferredDisplayId, region);
      this.addTranscript('action', summary, { source: 'tool', status: 'ok' });
      this.emit();
      return {
        toolCallId: call.id,
        name: call.name,
        ok: true,
        output: `Zoomed region (${zoomed.width}x${zoomed.height}) covering FULL-SCREEN x=[${region.x1}..${region.x2}], y=[${region.y1}..${region.y2}]. The overlaid dashed grid lines and white badges show exact FULL-SCREEN 0..1000 coordinates—read directly from them and pass those full-screen (x, y) coordinates to click.`,
        imageBase64: zoomed.base64,
        imageMime: zoomed.mimeType,
      };
    }

    if (call.name === 'read_ui_tree') {
      const display = fixedDisplay ?? this.deps.resolveDisplay(settings.preferredDisplayId);
      const query = typeof call.args.query === 'string' ? call.args.query : '';
      const reader = this.deps.readUiTree ?? readUiTree;
      const runRead = () => reader(display, { query, dryRun: settings.dryRun, signal });
      const res = this.deps.withInputTargetReady
        ? await this.deps.withInputTargetReady(
            { isKeyboard: true, display, dryRun: settings.dryRun },
            runRead,
          )
        : await runRead();
      if (res.ok) {
        this.lastUiElements = res.elements;
        for (const el of res.elements) {
          this.groundingCache.set(this.lastFrameBase64, el.name, {
            x: el.x,
            y: el.y,
            label: el.name,
            source: 'ui_tree',
          });
        }
      }
      this.addTranscript('action', `${summary}${res.ok ? ` (${res.elements.length} controls)` : ''}`, {
        source: 'tool',
        status: res.ok ? 'ok' : 'error',
      });
      this.emit();
      return {
        toolCallId: call.id,
        name: call.name,
        ok: res.ok,
        output: res.message,
      };
    }

    if (call.name === 'click_element') {
      if (settings.mode === 'teach') {
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'Cannot click elements in Teach mode. Use overlay annotation tools instead.',
        };
      }
      const refNum = Math.round(Number(call.args.ref));
      const target = this.lastUiElements.find((e) => e.ref === refNum);
      if (!target) {
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: `Element #${refNum} not found. Call read_ui_tree first to refresh element refs.`,
        };
      }
      const clickKind =
        call.args.clickType === 'double_click' || call.args.clickType === 'right_click'
          ? call.args.clickType
          : 'click';
      const display = fixedDisplay ?? this.deps.resolveDisplay(settings.preferredDisplayId);
      const execClickEl = () =>
        this.deps.executor.run(
          {
            type: clickKind,
            x: target.x / 1000,
            y: target.y / 1000,
            label: `${target.name} (#${target.ref})`,
          },
          display,
          {
            speed: settings.actionSpeed,
            driverMode: settings.inputDriver,
            dryRun: settings.dryRun,
            humanInputPriority: settings.safety.humanInputPriority,
            mouseTakeoverThresholdPx: settings.safety.mouseTakeoverThresholdPx,
            signal,
          },
        );
      let outcome: { driverUsed: string; supersededByHuman: boolean };
      try {
        outcome = this.deps.withInputTargetReady
          ? await this.deps.withInputTargetReady(
              {
                point: { x: target.x / 1000, y: target.y / 1000 },
                display,
                dryRun: settings.dryRun,
              },
              execClickEl,
            )
          : await execClickEl();
      } catch (err) {
        if (signal.aborted || (err instanceof Error && (err.name === 'AbortError' || err.message === 'Aborted'))) {
          throw err;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        this.addTranscript('action', `Click element failed (recovering): #${target.ref} — ${errMsg}`, {
          source: 'tool',
          status: 'error',
        });
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: `Failed to click #${target.ref} "${target.name}": ${errMsg}. Refresh read_ui_tree or use click/zoom_region instead.`,
        };
      }
      if (outcome.supersededByHuman) {
        this.state = 'paused';
        this.canResume = true;
        this.statusLine = 'Paused — you moved the mouse';
        this.addTranscript('system', 'Paused — you moved the mouse. Type a message or click Resume to continue.', { status: 'paused' });
        this.emit();
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'Paused because the user moved the mouse to take control.',
        };
      }
      this.addTranscript(
        'action',
        `Clicked #${target.ref} "${target.name}" @ (${target.x}, ${target.y})${settings.dryRun ? ' (dry-run)' : ''}`,
        { source: 'tool', status: 'ok' },
      );
      const markPoint = { x: target.x / 1000, y: target.y / 1000 };
      const prevB64 = this.lastFrameBase64;
      let frame: CaptureFrame | undefined;
      if (!skipPostCapture) {
        try {
          frame = await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed, markPoint);
          if (frame?.base64) this.lastFrameBase64 = frame.base64;
        } catch {
          // Optional post-action frame
        }
      }
      const delta = frame?.delta ?? (frame ? computeEncodedFrameDelta(prevB64, frame.base64) : undefined);
      let proofNote = '';
      if (delta && !delta.changed && !settings.dryRun) {
        proofNote = ' Warning: no visual change detected after this click — verify whether it missed, hit a disabled control, or needs a fresh read_ui_tree/zoom_region.';
        this.groundingCache.invalidate();
      } else if (delta?.changed && delta.changedBox) {
        proofNote = ` Screen changed in [${delta.changedBox.x1},${delta.changedBox.y1}..${delta.changedBox.x2},${delta.changedBox.y2}].`;
      }
      return {
        toolCallId: call.id,
        name: call.name,
        ok: true,
        output: `Clicked #${target.ref} [${target.role}] "${target.name}" at exact center (${target.x}, ${target.y}) via ${outcome.driverUsed}.${proofNote}`,
        imageBase64: frame?.base64,
        imageMime: frame?.mimeType,
      };
    }

    if (call.name === 'finish') {
      const sum = String(call.args.summary ?? 'Done.');
      this.addTranscript('action', `Finished: ${sum}`, { source: 'tool', status: 'ok' });
      this.showSpeechOnScreen(sum);
      return { toolCallId: call.id, name: call.name, ok: true, output: sum };
    }

    if (computerAction) {
      this.state = 'acting';
      this.statusLine = summary;
      this.emit();

      let waitWarning = '';
      if (computerAction.type === 'wait') {
        const wv = this.loopGuard.recordWait(computerAction.durationMs ?? 400);
        computerAction.durationMs = wv.clampedMs;
        if (wv.warning) waitWarning = ` ${wv.warning}`;
      }

      const display = fixedDisplay ?? this.deps.resolveDisplay(settings.preferredDisplayId);
      const isKeyboard =
        computerAction.type === 'type_text' ||
        computerAction.type === 'press_key' ||
        computerAction.type === 'hotkey';
      const point =
        computerAction.x !== undefined && computerAction.y !== undefined
          ? { x: computerAction.x, y: computerAction.y }
          : undefined;
      const runExec = () =>
        this.deps.executor.run(computerAction, display, {
          speed: settings.actionSpeed,
          driverMode: settings.inputDriver,
          dryRun: settings.dryRun,
          humanInputPriority: settings.safety.humanInputPriority,
          mouseTakeoverThresholdPx: settings.safety.mouseTakeoverThresholdPx,
          signal,
        });

      let outcome: { driverUsed: string; supersededByHuman: boolean };
      try {
        outcome = this.deps.withInputTargetReady
          ? await this.deps.withInputTargetReady(
              { isKeyboard, point, display, dryRun: settings.dryRun },
              runExec,
            )
          : await runExec();
      } catch (err) {
        if (signal.aborted || (err instanceof Error && (err.name === 'AbortError' || err.message === 'Aborted'))) {
          throw err;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        this.addTranscript('action', `Action failed (recovering): ${summary} — ${errMsg}`, {
          source: 'tool',
          status: 'error',
        });
        let recoveryFrame: CaptureFrame | undefined;
        if (!skipPostCapture) {
          try {
            recoveryFrame = await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed);
            if (recoveryFrame?.base64) this.lastFrameBase64 = recoveryFrame.base64;
          } catch {
            // Optional recovery screenshot
          }
        }
        const verdict = this.loopGuard.recordAction(call, { ok: false, visualChanged: false });
        if (verdict.shouldPause) {
          this.state = 'paused';
          this.canResume = true;
          this.statusLine = verdict.warning ?? 'Paused — repeated action failures';
          this.addTranscript('assistant', this.statusLine, { source: 'tool' });
          this.showSpeechOnScreen(this.statusLine);
          this.emit();
        }
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: `Action "${summary}" failed: ${errMsg}. Do NOT repeat the exact same action — try a different coordinate (e.g. center of screen), keyboard shortcut (e.g. Page_Down/ArrowDown/Tab/Enter), reload, or alternative approach.${verdict.warning ? ` ${verdict.warning}` : ''}`,
          imageBase64: recoveryFrame?.base64,
          imageMime: recoveryFrame?.mimeType,
        };
      }

      if (outcome.supersededByHuman) {
        this.state = 'paused';
        this.canResume = true;
        this.statusLine = 'Paused — you moved the mouse';
        this.addTranscript('system', 'Paused — you moved the mouse. Type a message or click Resume to continue.', { status: 'paused' });
        this.emit();
        return {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          output: 'Paused because the user moved the mouse to take control.',
        };
      }

      this.addTranscript('action', `${summary}${settings.dryRun ? ' (dry-run)' : ''}`, {
        source: 'tool',
        status: 'ok',
      });

      const isClickLike =
        (computerAction.type === 'click' ||
          computerAction.type === 'double_click' ||
          computerAction.type === 'right_click' ||
          computerAction.type === 'middle_click') &&
        computerAction.x !== undefined &&
        computerAction.y !== undefined;
      const isDragLike =
        computerAction.type === 'drag' &&
        computerAction.x !== undefined &&
        computerAction.y !== undefined &&
        computerAction.endX !== undefined &&
        computerAction.endY !== undefined;
      const markPoint = isClickLike
        ? { x: computerAction.x!, y: computerAction.y! }
        : undefined;
      const dragLine = isDragLike
        ? {
            x1: computerAction.x!,
            y1: computerAction.y!,
            x2: computerAction.endX!,
            y2: computerAction.endY!,
          }
        : undefined;

      const prevB64 = this.lastFrameBase64;
      let frame: CaptureFrame | undefined;
      if (!skipPostCapture) {
        try {
          frame = dragLine
            ? await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed, markPoint, dragLine)
            : await this.deps.captureFrame(settings.preferredDisplayId, settings.modelSpeed, markPoint);
          if (frame?.base64) this.lastFrameBase64 = frame.base64;
        } catch {
          // Optional post-action frame
        }
      }

      const delta =
        (isClickLike || isDragLike) && frame
          ? frame.delta ?? computeEncodedFrameDelta(prevB64, frame.base64)
          : undefined;
      let proofNote = '';
      if (delta && !delta.changed && !settings.dryRun) {
        proofNote = isDragLike
          ? ' Warning: no visual change detected after this drag — confirm the active drawing tool and coordinates before retrying (max 1 corrective retry).'
          : ' Warning: no visual change detected after this click — verify whether it missed, hit a disabled control, or try read_ui_tree/zoom_region.';
        this.groundingCache.invalidate();
      } else if (delta?.changed && delta.changedBox) {
        proofNote = ` Screen changed in [${delta.changedBox.x1},${delta.changedBox.y1}..${delta.changedBox.x2},${delta.changedBox.y2}].`;
      }

      const verdict = this.loopGuard.recordAction(call, {
        ok: true,
        visualChanged: delta ? delta.changed : true,
      });
      if (verdict.shouldPause) {
        this.state = 'paused';
        this.canResume = true;
        this.statusLine = verdict.warning ?? 'Paused — no progress detected';
        this.addTranscript('assistant', this.statusLine, { source: 'tool' });
        this.showSpeechOnScreen(this.statusLine);
        this.emit();
      }

      const verifyNote = dragLine && frame
        ? ` Verify the emerald start dot (${Math.round(dragLine.x1 * 1000)}, ${Math.round(dragLine.y1 * 1000)}) → magenta end crosshair (${Math.round(dragLine.x2 * 1000)}, ${Math.round(dragLine.y2 * 1000)}) drew the intended shape/tool; allow at most 1 corrective retry before moving on or asking the user.`
        : markPoint && frame
          ? ` Verify the magenta crosshair at (${Math.round(markPoint.x * 1000)}, ${Math.round(markPoint.y * 1000)}) hit the intended element; if off-target, adjust directly from the marker.`
          : '';

      return {
        toolCallId: call.id,
        name: call.name,
        ok: true,
        output: `Executed: ${summary} via ${outcome.driverUsed}.${proofNote}${waitWarning}${verdict.warning ? ` ${verdict.warning}` : ''}${verifyNote}`,
        imageBase64: frame?.base64,
        imageMime: frame?.mimeType,
      };
    }

    return {
      toolCallId: call.id,
      name: call.name,
      ok: false,
      output: `Unknown tool: ${call.name}`,
    };
  }

  private awaitConfirmation(
    call: ToolCall,
    summary: string,
    risk: PendingConfirmation['risk'],
  ): Promise<ConfirmDecision> {
    if (this.confirmResolver) {
      this.clearPendingConfirm('deny');
    }
    const settings = this.deps.getSettings();
    const timeoutSec = settings.safety.confirmTimeoutSec;
    const id = `cfm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    this.pendingConfirmation = {
      id,
      actionName: call.name,
      summary,
      risk,
      toolCall: call,
      createdAt: Date.now(),
      expiresAt: timeoutSec > 0 ? Date.now() + timeoutSec * 1000 : undefined,
    };
    this.state = 'awaiting_confirm';
    this.statusLine = `Review required: ${summary}`;
    this.emit();

    return new Promise<ConfirmDecision>((resolve) => {
      this.confirmResolver = resolve;
      if (timeoutSec > 0) {
        this.confirmTimer = setTimeout(() => {
          this.clearPendingConfirm('deny');
          if (this.state === 'awaiting_confirm') {
            this.state = 'paused';
            this.statusLine = 'Review timed out — action cancelled';
            this.emit();
          }
        }, timeoutSec * 1000);
      }
    });
  }

  resolveConfirmation(id: string, decision: ConfirmDecision): void {
    if (!this.pendingConfirmation || this.pendingConfirmation.id !== id) return;
    this.clearPendingConfirm(decision);
    if (decision !== 'deny' && this.state === 'awaiting_confirm') {
      this.state = 'acting';
      this.statusLine = 'Approved — continuing…';
    } else if (decision === 'deny' && this.state === 'awaiting_confirm') {
      this.state = 'paused';
      this.statusLine = 'Denied — paused';
    }
    this.emit();
  }

  private clearPendingConfirm(decision: ConfirmDecision): void {
    if (this.confirmTimer) {
      clearTimeout(this.confirmTimer);
      this.confirmTimer = undefined;
    }
    const resolver = this.confirmResolver;
    this.confirmResolver = undefined;
    this.pendingConfirmation = undefined;
    resolver?.(decision);
  }

  setMode(mode: SessionMode): void {
    this.deps.updateSettings({ mode });
    this.cursor = { ...this.cursor, mode };
    this.addTranscript('system', `Switched to ${mode === 'teach' ? 'Teach (draw & explain only)' : 'Act (control enabled)'} mode.`);
    this.emit();
  }

  setReplyMode(mode: ReplyMode): void {
    this.deps.updateSettings({ replyMode: mode, autoSpeakReplies: mode === 'voice' });
    this.realtime?.setReplyMode(mode);
    if (mode === 'text') {
      this.speaking = false;
      this.deps.onStopAudio?.();
    }
    this.addTranscript('system', `Replies switched to ${mode === 'voice' ? 'spoken voice' : 'on-screen text'}.`);
    this.emit();
  }

  async setInputMode(mode: 'voice' | 'text'): Promise<void> {
    this.inputMode = mode;
    if (mode === 'text') {
      this.muted = true;
      this.disconnectRealtime();
      if (this.state === 'listening') {
        this.state = 'paused';
        this.statusLine = 'Text mode — mic muted';
      }
    } else {
      this.muted = false;
      const provider = this.getActiveProvider();
      if (this.sessionStartedAt > 0 && isRealtimeProvider(provider) && !this.realtime) {
        try {
          await this.connectRealtime(provider);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          this.state = 'error';
          this.statusLine = this.lastError.slice(0, 80);
        }
      }
      if (this.state === 'idle' || this.state === 'paused') {
        this.state = 'listening';
        this.statusLine = 'Voice mode — listening';
      }
    }
    this.emit();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.deps.onStopAudio?.();
      if (this.state === 'listening') {
        this.state = 'paused';
        this.statusLine = 'Microphone muted';
      }
    } else if (this.inputMode === 'voice' && (this.state === 'paused' || this.state === 'idle')) {
      this.state = 'listening';
      this.statusLine = 'Listening';
    }
    this.emit();
  }

  setSpeeds(patch: { actionSpeed?: ActionSpeed; modelSpeed?: ModelSpeed }): void {
    this.deps.updateSettings(patch);
    if (this.realtime && patch.modelSpeed) {
      this.startFramePump();
    }
    this.emit();
  }

  setCursor(cursor: Partial<ActionCursorState>): void {
    this.cursor = { ...this.cursor, ...cursor };
    this.emit(false);
  }

  private clearExpiryTimer(id: string): void {
    const t = this.expiryTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.expiryTimers.delete(id);
    }
  }

  private scheduleExpiry(id: string, delayMs: number): void {
    this.clearExpiryTimer(id);
    const ms = Math.max(500, Math.min(120_000, Math.round(delayMs)));
    const timer = setTimeout(() => {
      this.expiryTimers.delete(id);
      const before = this.annotations.length;
      this.annotations = this.annotations.filter((a) => a.id !== id);
      if (this.annotations.length !== before) {
        if (this.annotations.length === 0) this.deps.onOverlayResetInteractive?.();
        this.emit();
      }
    }, ms);
    timer.unref?.();
    this.expiryTimers.set(id, timer);
  }

  showSpeechOnScreen(rawText: string): void {
    const text = rawText.trim();
    if (!text) return;
    // Remove previous ephemeral speech bubble so replies never stack up on screen.
    for (const old of this.annotations) {
      if (old.isSpeech) this.clearExpiryTimer(old.id);
    }
    this.annotations = this.annotations.filter((a) => !a.isSpeech);

    const id = `speech_${Date.now()}`;
    const displayMs = Math.max(4500, Math.min(12_000, Math.round(text.length * 65)));
    const now = Date.now();
    this.annotations.push({
      id,
      kind: 'note',
      isSpeech: true,
      x: 0.5,
      y: 0.14,
      text,
      background: '#ffffff',
      textColor: '#111827',
      color: '#111827',
      fontSize: 15,
      fontFamily: 'sans',
      fontWeight: 'medium',
      maxWidth: 520,
      padding: 12,
      createdAt: now,
      expiresAt: now + displayMs,
    });
    this.scheduleExpiry(id, displayMs);
    this.emit();
  }

  private applyAnnotationUpdate(a: Record<string, unknown>): number {
    const id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : undefined;
    const target = typeof a.target === 'string' ? a.target.toLowerCase() : 'latest';
    const matches = new Set<string>();

    if (id) {
      for (const ann of this.annotations) {
        if (ann.id === id) matches.add(ann.id);
      }
    } else if (target === 'all') {
      for (const ann of this.annotations) matches.add(ann.id);
    } else if (target === 'speech') {
      const hit = [...this.annotations].reverse().find((x) => x.isSpeech);
      if (hit) matches.add(hit.id);
    } else if (target === 'note') {
      const hit = [...this.annotations].reverse().find((x) => x.kind === 'note' && !x.isSpeech)
        ?? [...this.annotations].reverse().find((x) => x.kind === 'note');
      if (hit) matches.add(hit.id);
    } else {
      const latest = this.annotations[this.annotations.length - 1];
      if (latest) matches.add(latest.id);
    }

    if (matches.size === 0) return 0;

    const scale =
      typeof a.scale === 'number' && Number.isFinite(a.scale) && a.scale > 0
        ? Math.max(0.4, Math.min(3.0, a.scale))
        : undefined;
    const now = Date.now();

    this.annotations = this.annotations.map((ann) => {
      if (!matches.has(ann.id)) return ann;
      const next = { ...ann };
      if (typeof a.text === 'string') next.text = a.text;
      if (typeof a.label === 'string') next.label = a.label;
      if (typeof a.background === 'string') next.background = a.background;
      if (typeof a.textColor === 'string') next.textColor = a.textColor;
      if (typeof a.color === 'string') next.color = a.color;
      if (typeof a.fontFamily === 'string') next.fontFamily = a.fontFamily;
      if (
        a.fontWeight === 'normal' ||
        a.fontWeight === 'medium' ||
        a.fontWeight === 'semibold' ||
        a.fontWeight === 'bold'
      ) {
        next.fontWeight = a.fontWeight;
      } else if (typeof a.fontWeight === 'number' && Number.isFinite(a.fontWeight)) {
        next.fontWeight = a.fontWeight;
      }
      if (typeof a.opacity === 'number' && Number.isFinite(a.opacity)) {
        next.opacity = Math.max(0.2, Math.min(1, a.opacity));
      }
      if (typeof a.strokeWidth === 'number' && Number.isFinite(a.strokeWidth)) {
        next.strokeWidth = Math.max(1, Math.min(12, a.strokeWidth));
      }
      if (typeof a.padding === 'number' && Number.isFinite(a.padding)) {
        next.padding = Math.max(4, Math.min(40, a.padding));
      }
      if (typeof a.x === 'number' && Number.isFinite(a.x)) {
        next.x = Math.max(0, Math.min(1, a.x / 1000));
      }
      if (typeof a.y === 'number' && Number.isFinite(a.y)) {
        next.y = Math.max(0, Math.min(1, a.y / 1000));
      }

      if (typeof a.fontSize === 'number' && Number.isFinite(a.fontSize)) {
        next.fontSize = Math.max(10, Math.min(72, a.fontSize));
      } else if (scale && next.kind === 'note') {
        next.fontSize = Math.max(10, Math.min(72, Math.round((next.fontSize ?? 13) * scale)));
      }

      if (typeof a.maxWidth === 'number' && Number.isFinite(a.maxWidth)) {
        next.maxWidth = Math.max(140, Math.min(840, a.maxWidth));
      } else if (scale && next.kind === 'note') {
        next.maxWidth = Math.max(140, Math.min(840, Math.round((next.maxWidth ?? 280) * scale)));
      }

      if (typeof a.radius === 'number' && Number.isFinite(a.radius)) {
        next.radius = Math.max(0.015, Math.min(0.45, a.radius / 1000));
      } else if (scale && (next.kind === 'circle' || next.kind === 'spotlight')) {
        next.radius = Math.max(0.015, Math.min(0.45, (next.radius ?? 0.06) * scale));
      }

      if (typeof a.durationSec === 'number' && Number.isFinite(a.durationSec)) {
        if (a.durationSec <= 0) {
          next.expiresAt = undefined;
          this.clearExpiryTimer(next.id);
        } else {
          const ms = Math.min(120_000, Math.round(a.durationSec * 1000));
          next.expiresAt = now + ms;
          this.scheduleExpiry(next.id, ms);
        }
      }

      return next;
    });

    return matches.size;
  }

  dismissAnnotation(id: string): void {
    this.clearExpiryTimer(id);
    this.annotations = this.annotations.filter((a) => a.id !== id);
    if (this.annotations.length === 0) {
      this.deps.onOverlayResetInteractive?.();
    }
    this.emit();
  }

  clearAnnotations(): void {
    for (const id of Array.from(this.expiryTimers.keys())) {
      this.clearExpiryTimer(id);
    }
    this.annotations = [];
    this.deps.onOverlayResetInteractive?.();
    this.emit();
  }

  sendAudioChunk(pcm16Base64: string): void {
    if (this.muted || !this.realtime) return;
    this.realtime.sendAudioChunk(pcm16Base64);
  }

  commitAudio(): void {
    if (this.muted || !this.realtime) return;
    this.realtime.commitAudio();
  }

  reportVoiceError(message: string): void {
    const clean = message.trim() || 'Microphone unavailable.';
    this.lastError = clean;
    this.statusLine = clean.slice(0, 96);
    if (this.state === 'listening') {
      this.state = 'paused';
    }
    this.addTranscript('system', `Voice error: ${clean}`, { status: 'error' });
    this.emit();
  }
}
