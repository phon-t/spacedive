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

/**
 * Smooths multi-point drag_path waypoints via Catmull-Rom spline interpolation so
 * curves drawn in MS Paint / GIMP / Photoshop / Krita flow smoothly instead of
 * looking like jagged straight-line polygons.
 */
export function smoothDragPathPoints(
  points: Array<{ x: number; y: number }>,
  maxPoints = 96,
): Array<{ x: number; y: number }> {
  if (points.length < 3) return points;
  const clampedMax = Math.max(points.length, Math.min(160, maxPoints));
  const segCount = points.length - 1;
  const subsPerSeg = Math.max(2, Math.min(8, Math.floor((clampedMax - 1) / segCount)));
  if (subsPerSeg <= 1) return points;

  const out: Array<{ x: number; y: number }> = [points[0]];
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  for (let i = 0; i < segCount; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    for (let s = 1; s <= subsPerSeg; s++) {
      const t = s / subsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push({ x: clamp01(x), y: clamp01(y) });
    }
  }
  const last = points[points.length - 1];
  out[out.length - 1] = { x: clamp01(last.x), y: clamp01(last.y) };
  return out;
}


