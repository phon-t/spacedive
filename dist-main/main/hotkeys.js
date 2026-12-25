"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DoubleEscapeDetector = exports.HotkeyManager = void 0;
const electron_1 = require("electron");
class HotkeyManager {
    registered = [];
    register(config, handlers) {
        this.unregisterAll();
        const failed = [];
        const bindings = [
            [config.toggleSession, handlers.onToggleSession],
            [config.switchInputMode, handlers.onSwitchInputMode],
            [config.toggleMute, handlers.onToggleMute],
            [config.clearOverlay, handlers.onClearOverlay],
        ];
        for (const [accel, fn] of bindings) {
            if (!accel)
                continue;
            try {
                const ok = electron_1.globalShortcut.register(accel, fn);
                if (ok)
                    this.registered.push(accel);
                else
                    failed.push(accel);
            }
            catch {
                failed.push(accel);
            }
        }
        return { failed };
    }
    unregisterAll() {
        for (const accel of this.registered) {
            try {
                electron_1.globalShortcut.unregister(accel);
            }
            catch {
                // Ignore stale registrations
            }
        }
        this.registered = [];
    }
}
exports.HotkeyManager = HotkeyManager;
var double_escape_1 = require("../shared/double-escape");
Object.defineProperty(exports, "DoubleEscapeDetector", { enumerable: true, get: function () { return double_escape_1.DoubleEscapeDetector; } });
//# sourceMappingURL=hotkeys.js.map