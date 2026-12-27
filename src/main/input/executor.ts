import { ACTION_SPEED_PROFILES } from '../../shared/defaults';
import type { ActionSpeed, ComputerAction, DisplayInfo } from '../../shared/types';
import { LinuxInputDriver } from './linux';
import { MacOSInputDriver } from './macos';
import { MockInputDriver } from './mock';
import { checkAborted, normToDisplayPx, sleepAbortable, type InputDriver } from './types';
import { WindowsInputDriver } from './windows';

export interface ExecutorHooks {
  onCursorUpdate?: (state: {
    visible: boolean;
    x: number;
    y: number;
    label?: string;
    clicking?: boolean;
    dragging?: boolean;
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

  dispose(): void {
    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = undefined;
    }
    if ('dispose' in this.nativeDriver && typeof this.nativeDriver.dispose === 'function') {
      (this.nativeDriver as { dispose: () => void }).dispose();
    }
  }

  private scheduleCursorHide(): void {
    if (this.hideCursorTimer) clearTimeout(this.hideCursorTimer);
    this.hideCursorTimer = setTimeout(() => {
      this.hooks.onCursorUpdate?.({
        visible: false,
        x: this.lastX,
        y: this.lastY,
        label: undefined,
        clicking: false,
        dragging: false,
      });
    }, 3200);
  }

  /**
   * Robust human-input priority check that prevents false pauses from DPI rounding,
   * edge clamping, drag settle lag, or trackpad micro-jitter:
   * - Respects a 450ms settle grace window (900ms after drags) after SpaceDive places the mouse
   * - Compares against the ACTUAL OS cursor read after postActionDelayMs
   * - Requires 2 consecutive drift samples (> thresholdPx) OR a decisive jump (> 130px)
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
      humanInputPriority: boolean;
      mouseTakeoverThresholdPx?: number;
      signal: AbortSignal;
    },
  ): Promise<{ driverUsed: string; supersededByHuman: boolean }> {
    const profile = ACTION_SPEED_PROFILES[options.speed];
    const driver = await this.resolveDriver(options.driverMode, options.dryRun);
    const isPointerAction =
      action.x !== undefined && action.y !== undefined && action.type !== 'wait';
    const threshold = Math.max(36, options.mouseTakeoverThresholdPx ?? 72);

    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = undefined;
    }

    if (options.humanInputPriority && driver.name !== 'mock-simulator') {
      if (this.checkHumanTakeover(threshold)) {
        return { driverUsed: driver.name, supersededByHuman: true };
      }
    }

    const isSimulated = driver.name === 'mock-simulator';

    if (isPointerAction) {
      const targetX = action.x!;
      const targetY = action.y!;
      const steps = Math.max(1, Math.round(profile.cursorGlideMs / 24));
      const fromX = this.lastX;
      const fromY = this.lastY;

      for (let i = 1; i <= steps; i++) {
        checkAborted(options.signal);
        const t = i / steps;
        const ease = 1 - Math.pow(1 - t, 3);
        const ix = fromX + (targetX - fromX) * ease;
        const iy = fromY + (targetY - fromY) * ease;
        this.hooks.onCursorUpdate?.({
          visible: true,
          x: ix,
          y: iy,
          label: isSimulated ? `Simulated · ${action.label ?? action.type}` : action.label,
          clicking: false,
          dragging: action.type === 'drag',
          simulated: isSimulated,
        });
        if (steps > 1) {
          await sleepAbortable(Math.round(profile.cursorGlideMs / steps), options.signal);
        }
      }

      if (action.type.includes('click')) {
        await sleepAbortable(profile.preClickPauseMs, options.signal);
        this.hooks.onCursorUpdate?.({
          visible: true,
          x: targetX,
          y: targetY,
          label: isSimulated ? `Simulated · ${action.label ?? action.type}` : action.label,
          clicking: true,
          simulated: isSimulated,
        });
      }
    }

    checkAborted(options.signal);

    await driver.execute(action, display, {
      signal: options.signal,
      typeCharDelayMs: profile.typeCharDelayMs,
      dragDurationMs: profile.dragDurationMs,
    });

    await sleepAbortable(profile.postActionDelayMs, options.signal);

    // Record baseline AFTER postActionDelayMs settles, using the ACTUAL OS cursor reading
    // so DPI scaling, X11 drag latency, or edge clamping never falsely triggers "mouse moved".
    if (isPointerAction) {
      const finalX = action.type === 'drag' ? action.endX ?? action.x! : action.x!;
      const finalY = action.type === 'drag' ? action.endY ?? action.y! : action.y!;
      this.lastX = finalX;
      this.lastY = finalY;

      if (!isSimulated) {
        const actualCursor = this.hooks.getPhysicalCursor?.();
        this.lastPlacedPx = actualCursor ?? normToDisplayPx(finalX, finalY, display);
        this.lastPlacedAt = Date.now();
        this.lastGraceMs = action.type === 'drag' ? 900 : 450;
        this.driftStrikeCount = 0;
      }

      this.hooks.onCursorUpdate?.({
        visible: true,
        x: this.lastX,
        y: this.lastY,
        label: isSimulated ? 'Simulated' : undefined,
        clicking: false,
        dragging: false,
        simulated: isSimulated,
      });
      this.scheduleCursorHide();
    }

    return { driverUsed: driver.name, supersededByHuman: false };
  }
}
