import type { ComputerAction, DisplayInfo } from '../../shared/types';

export interface InputDriver {
  readonly name: string;
  isAvailable(): Promise<boolean>;
  execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void>;
}

export interface ExecuteOptions {
  signal: AbortSignal;
  typeCharDelayMs: number;
  dragDurationMs: number;
  onCursorMove?: (xNorm: number, yNorm: number, label?: string, clicking?: boolean, dragging?: boolean) => void;
}

export function normToDisplayPx(xNorm: number, yNorm: number, display: DisplayInfo): { x: number; y: number } {
  const x = Math.round(display.bounds.x + Math.max(0, Math.min(1, xNorm)) * display.bounds.width);
  const y = Math.round(display.bounds.y + Math.max(0, Math.min(1, yNorm)) * display.bounds.height);
  return { x, y };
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
