"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DoubleEscapeDetector = void 0;
/**
 * Pure cross-runtime detector for double-Escape pressed within a configurable
 * window (default 1000ms) — SpaceDive's instant emergency stop gesture.
 */
class DoubleEscapeDetector {
    windowMs;
    lastPressAt = 0;
    constructor(windowMs = 1000) {
        this.windowMs = windowMs;
    }
    recordPress(now = Date.now()) {
        if (now - this.lastPressAt <= this.windowMs && this.lastPressAt > 0) {
            this.lastPressAt = 0;
            return true;
        }
        this.lastPressAt = now;
        return false;
    }
    reset() {
        this.lastPressAt = 0;
    }
}
exports.DoubleEscapeDetector = DoubleEscapeDetector;
//# sourceMappingURL=double-escape.js.map