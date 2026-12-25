"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normToDisplayPx = normToDisplayPx;
exports.sleepAbortable = sleepAbortable;
exports.checkAborted = checkAborted;
/**
 * Maps normalized [0..1] display coordinates strictly inside [bounds.x, bounds.x + bounds.width - 1]
 * so xNorm=1 or yNorm=1 never spills 1px onto an adjacent monitor.
 */
function normToDisplayPx(xNorm, yNorm, display) {
    const safeX = Number.isFinite(xNorm) ? Math.max(0, Math.min(1, xNorm)) : 0.5;
    const safeY = Number.isFinite(yNorm) ? Math.max(0, Math.min(1, yNorm)) : 0.5;
    const maxW = Math.max(1, display.bounds.width - 1);
    const maxH = Math.max(1, display.bounds.height - 1);
    const x = Math.round(display.bounds.x + safeX * maxW);
    const y = Math.round(display.bounds.y + safeY * maxH);
    return { x, y };
}
function sleepAbortable(ms, signal) {
    if (ms <= 0)
        return Promise.resolve();
    if (signal.aborted)
        return Promise.reject(new Error('Aborted'));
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
function checkAborted(signal) {
    if (signal.aborted)
        throw new Error('Aborted');
}
//# sourceMappingURL=types.js.map