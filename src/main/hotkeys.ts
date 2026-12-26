import { globalShortcut } from 'electron';
import type { HotkeyConfig } from '../shared/types';

export interface HotkeyHandlers {
  onToggleSession: () => void;
  onToggleHud: () => void;
  onSwitchInputMode: () => void;
  onToggleMute: () => void;
  onClearOverlay: () => void;
}

export class HotkeyManager {
  private registered: string[] = [];

  register(config: HotkeyConfig, handlers: HotkeyHandlers): { failed: string[] } {
    this.unregisterAll();
    const failed: string[] = [];

    const bindings: Array<[string | undefined, () => void]> = [
      [config.toggleSession, handlers.onToggleSession],
      [config.toggleHud, handlers.onToggleHud],
      [config.switchInputMode, handlers.onSwitchInputMode],
      [config.toggleMute, handlers.onToggleMute],
      [config.clearOverlay, handlers.onClearOverlay],
    ];

    for (const [accel, fn] of bindings) {
      if (!accel) continue;
      try {
        const ok = globalShortcut.register(accel, fn);
        if (ok) this.registered.push(accel);
        else failed.push(accel);
      } catch {
        failed.push(accel);
      }
    }
    return { failed };
  }

  unregisterAll(): void {
    for (const accel of this.registered) {
      try {
        globalShortcut.unregister(accel);
      } catch {
        // Ignore stale registrations
      }
    }
    this.registered = [];
  }
}

export { DoubleEscapeDetector } from '../shared/double-escape';
