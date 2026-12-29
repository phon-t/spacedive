import { ACTION_SPEED_PROFILES } from '../../shared/defaults';
import type { ActionSpeed, ComputerAction, DisplayInfo, PointerMode } from '../../shared/types';
import { LinuxInputDriver } from './linux';
import { MacOSInputDriver } from './macos';
import { MockInputDriver } from './mock';
import { checkAborted, normToDisplayPx, sleepAbortable, smoothDragPathPoints, type InputDriver } from './types';
import { WindowsInputDriver } from './windows';

export interface ExecutorHooks {
  onCursorUpdate?: (state: {
    visible: boolean;
    x: number;
    y: number;
    label?: string;
    clicking?: boolean;
    dragging?: boolean;
    dragFromX?: number;
    dragFromY?: number;
    glideMs?: number;
    pointerMode?: PointerMode;
    simulated?: boolean;
  }) => void;
  getPhysicalCursor?: () => { x: number; y: number } | null;
  onHumanTakeover?: (deltaPx: number) => void;
}

export class ActionExecutor {
  private nativeDriver: InputDriver;
  readonly mockDriver = new MockInputDriver();
  private lastPlacedPx: { x: number; y: number } | null = null;
  private lastPlacedAt = 0;
  private lastGraceMs = 450;
  private driftStrikeCount = 0;
  private lastX = 0.5;
  private lastY = 0.5;
  private hideCursorTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly hooks: ExecutorHooks = {}) {
    if (process.platform === 'darwin') {
      this.nativeDriver = new MacOSInputDriver();
    } else if (process.platform === 'win32') {
      this.nativeDriver = new WindowsInputDriver();
    } else {
      this.nativeDriver = new LinuxInputDriver();
    }
  }

  async resolveDriver(mode: 'auto' | 'native' | 'mock', dryRun: boolean): Promise<InputDriver> {
    if (dryRun || mode === 'mock') return this.mockDriver;
    if (await this.nativeDriver.isAvailable()) return this.nativeDriver;
    if (mode === 'native') {
      throw new Error(`Native input backend (${this.nativeDriver.name}) is unavailable on this system.`);
    }
    return this.mockDriver;
  }

  async getBackendName(mode: 'auto' | 'native' | 'mock', dryRun: boolean): Promise<string> {
    const driver = await this.resolveDriver(mode, dryRun);
    return driver.name;
  }

  resetCursorBaseline(): void {
    this.lastPlacedPx = null;
    this.lastPlacedAt = 0;
    this.lastGraceMs = 450;
    this.driftStrikeCount = 0;
  }

  warmUp(): void {
    if ('warmUp' in this.nativeDriver && typeof this.nativeDriver.warmUp === 'function') {
      (this.nativeDriver as { warmUp: () => void }).warmUp();
    }
  }

  getWorkerStatus(): { status: 'ready' | 'warming' | 'idle' | 'error' | 'n/a'; detail?: string } {
    if ('getWorkerStatus' in this.nativeDriver && typeof this.nativeDriver.getWorkerStatus === 'function') {
      return (this.nativeDriver as { getWorkerStatus: () => { status: 'ready' | 'warming' | 'idle' | 'error' | 'n/a'; detail?: string } }).getWorkerStatus();
    }
    return { status: 'n/a', detail: `Driver: ${this.nativeDriver.name}` };
  }

  async testWorker(): Promise<{ ok: boolean; status: string; latencyMs: number; message: string }> {
    if ('testWorker' in this.nativeDriver && typeof this.nativeDriver.testWorker === 'function') {
      return (this.nativeDriver as { testWorker: () => Promise<{ ok: boolean; status: string; latencyMs: number; message: string }> }).testWorker();
    }
    const t0 = Date.now();
    const ok = await this.nativeDriver.isAvailable();
    return {
      ok,
      status: ok ? 'ready' : 'error',
      latencyMs: Date.now() - t0,
      message: ok ? `Backend ${this.nativeDriver.name} available.` : `Backend ${this.nativeDriver.name} unavailable.`,
    };
  }

  dispose(): void {
    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = undefined;
    }
    if ('dispose' in this.nativeDriver && typeof this.nativeDriver.dispose === 'function') {
      (this.nativeDriver as { dispose: () => void }).dispose();
    }
  }

  /** Immediately hides the virtual agent cursor (called as soon as a task finishes, pauses, or stops). */
  hideCursor(): void {
    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = undefined;
    }
    this.hooks.onCursorUpdate?.({
      visible: false,
      x: this.lastX,
      y: this.lastY,
      label: undefined,
      clicking: false,
      dragging: false,
      dragFromX: undefined,
      dragFromY: undefined,
    });
  }

  private scheduleCursorHide(): void {
    if (this.hideCursorTimer) clearTimeout(this.hideCursorTimer);
    this.hideCursorTimer = setTimeout(() => {
      this.hideCursor();
    }, 1200);
  }

  /**
   * Robust human-input priority check that prevents false pauses from DPI rounding,
   * edge clamping, drag settle lag, or trackpad micro-jitter.
   * Only active in 'system' pointer mode (in 'parked' mode, user's own mouse is never hijacked!).
   */
  private checkHumanTakeover(thresholdPx = 72): boolean {
    if (!this.lastPlacedPx || !this.hooks.getPhysicalCursor) return false;
    if (Date.now() - this.lastPlacedAt < this.lastGraceMs) return false;
    const current = this.hooks.getPhysicalCursor();
    if (!current) return false;

    const dist = Math.hypot(current.x - this.lastPlacedPx.x, current.y - this.lastPlacedPx.y);
    if (dist > Math.max(thresholdPx * 1.8, 130)) {
      this.driftStrikeCount = 0;
      this.hooks.onHumanTakeover?.(dist);
      return true;
    }
    if (dist > thresholdPx) {
      this.driftStrikeCount++;
      if (this.driftStrikeCount >= 2) {
        this.driftStrikeCount = 0;
        this.hooks.onHumanTakeover?.(dist);
        return true;
      }
      return false;
    }
    this.driftStrikeCount = 0;
    return false;
  }

  async run(
    action: ComputerAction,
    display: DisplayInfo,
    options: {
      speed: ActionSpeed;
      driverMode: 'auto' | 'native' | 'mock';
      dryRun: boolean;
      pointerMode?: PointerMode;
      humanInputPriority: boolean;
      mouseTakeoverThresholdPx?: number;
      signal: AbortSignal;
    },
  ): Promise<{ driverUsed: string; supersededByHuman: boolean }> {
    const profile = ACTION_SPEED_PROFILES[options.speed];
    const driver = await this.resolveDriver(options.driverMode, options.dryRun);
    const pointerMode: PointerMode = options.pointerMode ?? 'parked';
    const isDragPath = action.type === 'drag_path' && Array.isArray(action.points) && action.points.length >= 2;
    const isPointerAction =
      isDragPath || (action.x !== undefined && action.y !== undefined && action.type !== 'wait');
    const threshold = Math.max(36, options.mouseTakeoverThresholdPx ?? 72);

    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = undefined;
    }

    // In 'system' pointer mode, yield immediately when physical mouse moves.
    // In 'parked' mode, the user's real cursor stays parked and free at all times.
    if (options.humanInputPriority && pointerMode === 'system' && driver.name !== 'mock-simulator') {
      if (this.checkHumanTakeover(threshold)) {
        return { driverUsed: driver.name, supersededByHuman: true };
      }
    }

    const isSimulated = driver.name === 'mock-simulator';

    if (isPointerAction) {
      const targetX = isDragPath ? action.points![0].x : action.x!;
      const targetY = isDragPath ? action.points![0].y : action.y!;
      const isDrag = action.type === 'drag' || isDragPath;
      const destX = isDragPath
        ? action.points![action.points!.length - 1].x
        : isDrag
          ? (action.endX ?? targetX)
          : targetX;
      const destY = isDragPath
        ? action.points![action.points!.length - 1].y
        : isDrag
          ? (action.endY ?? targetY)
          : targetY;

      // Non-blocking GPU cursor glide: emit target + transition duration directly to the overlay
      // instead of stalling execution in a JS sleep loop.
      this.hooks.onCursorUpdate?.({
        visible: true,
        x: targetX,
        y: targetY,
        label: isSimulated ? `Simulated · ${action.label ?? action.type}` : action.label,
        clicking: action.type.includes('click'),
        dragging: isDrag,
        dragFromX: isDrag ? targetX : undefined,
        dragFromY: isDrag ? targetY : undefined,
        glideMs: profile.cursorGlideMs,
        pointerMode,
        simulated: isSimulated,
      });

      if (profile.preClickPauseMs > 0 && action.type.includes('click')) {
        await sleepAbortable(profile.preClickPauseMs, options.signal);
      }

      if (isDrag) {
        this.hooks.onCursorUpdate?.({
          visible: true,
          x: destX,
          y: destY,
          label: isSimulated ? `Simulated · ${action.label ?? 'Drag'}` : action.label,
          clicking: false,
          dragging: true,
          dragFromX: targetX,
          dragFromY: targetY,
          glideMs: Math.max(80, profile.dragDurationMs),
          pointerMode,
          simulated: isSimulated,
        });
      }
    }

    checkAborted(options.signal);

    // In 'parked' mode, move_mouse only moves SpaceDive's dedicated virtual cursor (never hijacks user's OS mouse).
    const skipOsForParkedMove = pointerMode === 'parked' && action.type === 'move_mouse';
    if (!skipOsForParkedMove) {
      const execAction =
        isDragPath && action.points!.length >= 3
          ? { ...action, points: smoothDragPathPoints(action.points!) }
          : action;
      await driver.execute(execAction, display, {
        signal: options.signal,
        typeCharDelayMs: profile.typeCharDelayMs,
        dragDurationMs: profile.dragDurationMs,
        pointerMode,
      });
    }

    if (profile.postActionDelayMs > 0) {
      await sleepAbortable(profile.postActionDelayMs, options.signal);
    }

    if (isPointerAction) {
      const finalX = isDragPath
        ? action.points![action.points!.length - 1].x
        : action.type === 'drag'
          ? action.endX ?? action.x!
          : action.x!;
      const finalY = isDragPath
        ? action.points![action.points!.length - 1].y
        : action.type === 'drag'
          ? action.endY ?? action.y!
          : action.y!;
      this.lastX = finalX;
      this.lastY = finalY;

      if (!isSimulated && pointerMode === 'system') {
        const actualCursor = this.hooks.getPhysicalCursor?.();
        this.lastPlacedPx = actualCursor ?? normToDisplayPx(finalX, finalY, display);
        this.lastPlacedAt = Date.now();
        this.lastGraceMs = action.type === 'drag' || isDragPath ? 900 : 450;
        this.driftStrikeCount = 0;
      }

      this.hooks.onCursorUpdate?.({
        visible: true,
        x: this.lastX,
        y: this.lastY,
        label: isSimulated ? 'Simulated' : undefined,
        clicking: false,
        dragging: false,
        dragFromX: undefined,
        dragFromY: undefined,
        glideMs: 60,
        pointerMode,
        simulated: isSimulated,
      });
      this.scheduleCursorHide();
    }

    return { driverUsed: driver.name, supersededByHuman: false };
  }
}
