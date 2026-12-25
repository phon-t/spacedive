"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MockInputDriver = void 0;
const types_1 = require("./types");
/**
 * Dry-run / headless simulator driver used for automated testing and safe previewing.
 */
class MockInputDriver {
    name = 'mock-simulator';
    history = [];
    async isAvailable() {
        return true;
    }
    async execute(action, display, opts) {
        this.history.push({ action, displayId: display.id, timestamp: Date.now() });
        if (action.type === 'wait') {
            await (0, types_1.sleepAbortable)(Math.min(action.durationMs ?? 50, 200), opts.signal);
        }
    }
    clear() {
        this.history.length = 0;
    }
}
exports.MockInputDriver = MockInputDriver;
//# sourceMappingURL=mock.js.map