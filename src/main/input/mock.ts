import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

export interface RecordedAction {
  action: ComputerAction;
  displayId: string;
  timestamp: number;
}

/**
 * Dry-run / headless simulator driver used for automated testing and safe previewing.
 */
export class MockInputDriver implements InputDriver {
  readonly name = 'mock-simulator';
  readonly history: RecordedAction[] = [];

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    this.history.push({ action, displayId: display.id, timestamp: Date.now() });
    if (action.type === 'wait') {
      await sleepAbortable(Math.min(action.durationMs ?? 50, 200), opts.signal);
    }
  }

  clear(): void {
    this.history.length = 0;
  }
}
