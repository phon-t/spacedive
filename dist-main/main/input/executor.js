"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActionExecutor = void 0;
const defaults_1 = require("../../shared/defaults");
const linux_1 = require("./linux");
const macos_1 = require("./macos");
const mock_1 = require("./mock");
const types_1 = require("./types");
const windows_1 = require("./windows");
class ActionExecutor {
    hooks;
    nativeDriver;
    mockDriver = new mock_1.MockInputDriver();
    lastPlacedPx = null;
    lastPlacedAt = 0;
    driftStrikeCount = 0;
    lastX = 0.5;
    lastY = 0.5;
    hideCursorTimer;
    constructor(hooks = {}) {
        this.hooks = hooks;
        if (process.platform === 'darwin') {
            this.nativeDriver = new macos_1.MacOSInputDriver();
        }
        else if (process.platform === 'win32') {
            this.nativeDriver = new windows_1.WindowsInputDriver();
        }
        else {
            this.nativeDriver = new linux_1.LinuxInputDriver();
        }
    }
    async resolveDriver(mode, dryRun) {
        if (dryRun || mode === 'mock')
            return this.mockDriver;
        if (await this.nativeDriver.isAvailable())
            return this.nativeDriver;
        if (mode === 'native') {
            throw new Error(`Native input backend (${this.nativeDriver.name}) is unavailable on this system.`);
        }
        return this.mockDriver;
    }
    async getBackendName(mode, dryRun) {
        const driver = await this.resolveDriver(mode, dryRun);
        return driver.name;
    }
    resetCursorBaseline() {
        this.lastPlacedPx = null;
        this.lastPlacedAt = 0;
        this.driftStrikeCount = 0;
    }
    scheduleCursorHide() {
        if (this.hideCursorTimer)
            clearTimeout(this.hideCursorTimer);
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
     * edge clamping, or trackpad micro-jitter:
     * - Respects a 400ms settle grace window after SpaceDive places the mouse
     * - Compares against the ACTUAL OS cursor read right after placement
     * - Requires 2 consecutive drift samples (> thresholdPx) OR a decisive jump (> 130px)
     */
    checkHumanTakeover(thresholdPx = 72) {
        if (!this.lastPlacedPx || !this.hooks.getPhysicalCursor)
            return false;
        if (Date.now() - this.lastPlacedAt < 400)
            return false;
        const current = this.hooks.getPhysicalCursor();
        if (!current)
            return false;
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
    async run(action, display, options) {
        const profile = defaults_1.ACTION_SPEED_PROFILES[options.speed];
        const driver = await this.resolveDriver(options.driverMode, options.dryRun);
        const isPointerAction = action.x !== undefined && action.y !== undefined && action.type !== 'wait';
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
        if (isPointerAction) {
            const targetX = action.x;
            const targetY = action.y;
            const steps = Math.max(1, Math.round(profile.cursorGlideMs / 24));
            const fromX = this.lastX;
            const fromY = this.lastY;
            for (let i = 1; i <= steps; i++) {
                (0, types_1.checkAborted)(options.signal);
                const t = i / steps;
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
                    await (0, types_1.sleepAbortable)(Math.round(profile.cursorGlideMs / steps), options.signal);
                }
            }
            if (action.type.includes('click')) {
                await (0, types_1.sleepAbortable)(profile.preClickPauseMs, options.signal);
                this.hooks.onCursorUpdate?.({
                    visible: true,
                    x: targetX,
                    y: targetY,
                    label: action.label,
                    clicking: true,
                });
            }
        }
        (0, types_1.checkAborted)(options.signal);
        await driver.execute(action, display, {
            signal: options.signal,
            typeCharDelayMs: profile.typeCharDelayMs,
            dragDurationMs: profile.dragDurationMs,
        });
        // Record baseline ONLY after successful execution, using the ACTUAL OS cursor reading
        // so DPI scaling / edge clamping never falsely triggers "mouse moved" takeover.
        if (isPointerAction) {
            const finalX = action.type === 'drag' ? action.endX ?? action.x : action.x;
            const finalY = action.type === 'drag' ? action.endY ?? action.y : action.y;
            this.lastX = finalX;
            this.lastY = finalY;
            if (driver.name !== 'mock-simulator') {
                const actualCursor = this.hooks.getPhysicalCursor?.();
                this.lastPlacedPx = actualCursor ?? (0, types_1.normToDisplayPx)(finalX, finalY, display);
                this.lastPlacedAt = Date.now();
                this.driftStrikeCount = 0;
            }
        }
        await (0, types_1.sleepAbortable)(profile.postActionDelayMs, options.signal);
        if (isPointerAction) {
            this.hooks.onCursorUpdate?.({
                visible: true,
                x: this.lastX,
                y: this.lastY,
                label: undefined,
                clicking: false,
                dragging: false,
            });
            this.scheduleCursorHide();
        }
        return { driverUsed: driver.name, supersededByHuman: false };
    }
}
exports.ActionExecutor = ActionExecutor;
//# sourceMappingURL=executor.js.map