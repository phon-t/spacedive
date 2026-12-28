import type { ComputerAction, DisplayInfo, PointerMode } from '../../shared/types';

export interface InputDriver {
  readonly name: string;
  isAvailable(): Promise<boolean>;
  execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void>;
}

export interface ExecuteOptions {
  signal: AbortSignal;
  typeCharDelayMs: number;
  dragDurationMs: number;
  pointerMode?: PointerMode;
  onCursorMove?: (xNorm: number, yNorm: number, label?: string, clicking?: boolean, dragging?: boolean) => void;
}

/**
 * Maps normalized [0..1] display coordinates strictly inside [bounds.x, bounds.x + bounds.width - 1]
 * so xNorm=1 or yNorm=1 never spills 1px onto an adjacent monitor.
 */
export function normToDisplayPx(xNorm: number, yNorm: number, display: DisplayInfo): { x: number; y: number } {
  const safeX = Number.isFinite(xNorm) ? Math.max(0, Math.min(1, xNorm)) : 0.5;
  const safeY = Number.isFinite(yNorm) ? Math.max(0, Math.min(1, yNorm)) : 0.5;
  const maxW = Math.max(1, display.bounds.width - 1);
  const maxH = Math.max(1, display.bounds.height - 1);
  const x = Math.round(display.bounds.x + safeX * maxW);
  const y = Math.round(display.bounds.y + safeY * maxH);
  return { x, y };
}

/**
 * Maps normalized [0..1] display coordinates into exact PHYSICAL screen pixels
 * (required on Windows when SetProcessDPIAware() is active on 125%/150%/200% displays).
 */
export function normToPhysicalPx(xNorm: number, yNorm: number, display: DisplayInfo): { x: number; y: number } {
  const safeX = Number.isFinite(xNorm) ? Math.max(0, Math.min(1, xNorm)) : 0.5;
  const safeY = Number.isFinite(yNorm) ? Math.max(0, Math.min(1, yNorm)) : 0.5;
  const scale = Number.isFinite(display.scaleFactor) && display.scaleFactor > 0 ? display.scaleFactor : 1;
  const phys = display.physicalBounds ?? {
    x: Math.round(display.bounds.x * scale),
    y: Math.round(display.bounds.y * scale),
    width: Math.round(display.bounds.width * scale),
    height: Math.round(display.bounds.height * scale),
  };
  const maxW = Math.max(1, phys.width - 1);
  const maxH = Math.max(1, phys.height - 1);
  return {
    x: Math.round(phys.x + safeX * maxW),
    y: Math.round(phys.y + safeY * maxH),
  };
}

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal.aborted) return Promise.reject(new Error('Aborted'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('Aborted');
}

/**
 * Computes dense pixel-proportional drag interpolation steps (~4px per step, 24..180)
 * so brush/pen strokes in paint apps (MS Paint, GIMP, Photoshop, Excalidraw, Freeform)
 * stay continuous without dotted gaps or skipped segments.
 */
export function computeContinuousDragSteps(
  start: { x: number; y: number },
  end: { x: number; y: number },
  maxSteps = 180,
): number {
  const distPx = Math.hypot(end.x - start.x, end.y - start.y);
  if (distPx <= 2) return 12;
  return Math.max(24, Math.min(maxSteps, Math.round(distPx / 4)));
}

