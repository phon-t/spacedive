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
  }) => void;
  getPhysicalCursor?: () => { x: number; y: number } | null;
  onHumanTakeover?: (deltaPx: number) => void;
}

export class ActionExecutor {
  private nativeDriver: InputDriver;
  readonly mockDriver = new MockInputDriver();
  private lastPlacedPx: { x: number; y: number } | null = null;
  private lastX = 0.5;
  private lastY = 0.5;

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
  }

  /**
   * Checks whether the physical mouse moved significantly away from where
   * SpaceDive last placed it — ensuring human input always takes priority.
   */
  private checkHumanTakeover(thresholdPx = 42): boolean {
    if (!this.lastPlacedPx || !this.hooks.getPhysicalCursor) return false;
    const current = this.hooks.getPhysicalCursor();
    if (!current) return false;
    const dx = current.x - this.lastPlacedPx.x;
    const dy = current.y - this.lastPlacedPx.y;
    const dist = Math.hypot(dx, dy);
    if (dist > thresholdPx) {
      this.hooks.onHumanTakeover?.(dist);
      return true;
    }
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
      signal: AbortSignal;
    },
  ): Promise<{ driverUsed: string; supersededByHuman: boolean }> {
    const profile = ACTION_SPEED_PROFILES[options.speed];
    const driver = await this.resolveDriver(options.driverMode, options.dryRun);
    const isPointerAction =
      action.x !== undefined && action.y !== undefined && action.type !== 'wait';

    if (options.humanInputPriority && driver.name !== 'mock-simulator') {
      if (this.checkHumanTakeover()) {
        return { driverUsed: driver.name, supersededByHuman: true };
      }
    }

    if (isPointerAction) {
      const targetX = action.x!;
      const targetY = action.y!;
      const steps = Math.max(1, Math.round(profile.cursorGlideMs / 24));
      const fromX = this.lastX;
      const fromY = this.lastY;

      for (let i = 1; i <= steps; i++) {
        checkAborted(options.signal);
        const t = i / steps;
        // Smooth ease-out curve for natural cursor glide
        const ease = 1 - Math.pow(1 - t, 3);
        const ix = fromX + (targetX - fromX) * ease;
        const iy = fromY + (targetY - fromY) * ease;
        this.hooks.onCursorUpdate?.({
          visible: true,
          x: ix,
          y: iy,
          label: action.label,
          clicking: false,
          dragging: action.type === 'drag',
        });
        if (steps > 1) {
          await sleepAbortable(Math.round(profile.cursorGlideMs / steps), options.signal);
        }
      }

      this.lastX = targetX;
      this.lastY = targetY;

      if (action.type.includes('click')) {
        await sleepAbortable(profile.preClickPauseMs, options.signal);
        this.hooks.onCursorUpdate?.({
          visible: true,
          x: targetX,
          y: targetY,
          label: action.label,
          clicking: true,
        });
      }
    }

    checkAborted(options.signal);

    await driver.execute(action, display, {
      signal: options.signal,
      typeCharDelayMs: profile.typeCharDelayMs,
      dragDurationMs: profile.dragDurationMs,
    });

    if (isPointerAction && driver.name !== 'mock-simulator') {
      const px = normToDisplayPx(
        action.type === 'drag' ? action.endX ?? action.x! : action.x!,
        action.type === 'drag' ? action.endY ?? action.y! : action.y!,
        display,
      );
      this.lastPlacedPx = px;
      this.lastX = action.type === 'drag' ? action.endX ?? action.x! : action.x!;
      this.lastY = action.type === 'drag' ? action.endY ?? action.y! : action.y!;
    } else if (action.type === 'drag' && action.endX !== undefined && action.endY !== undefined) {
      this.lastX = action.endX;
      this.lastY = action.endY;
    }

    await sleepAbortable(profile.postActionDelayMs, options.signal);

    if (isPointerAction) {
      this.hooks.onCursorUpdate?.({
        visible: true,
        x: this.lastX,
        y: this.lastY,
        label: undefined,
        clicking: false,
        dragging: false,
      });
    }

    return { driverUsed: driver.name, supersededByHuman: false };
  }
}
