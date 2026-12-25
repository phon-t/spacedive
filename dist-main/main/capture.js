"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listDisplays = listDisplays;
exports.resolveDisplay = resolveDisplay;
exports.captureScreenFrame = captureScreenFrame;
const electron_1 = require("electron");
const defaults_1 = require("../shared/defaults");
function listDisplays() {
    const primaryId = String(electron_1.screen.getPrimaryDisplay().id);
    return electron_1.screen.getAllDisplays().map((d, idx) => ({
        id: String(d.id),
        label: d.label || `Display ${idx + 1}${String(d.id) === primaryId ? ' (Primary)' : ''}`,
        width: d.bounds.width,
        height: d.bounds.height,
        scaleFactor: d.scaleFactor || 1,
        isPrimary: String(d.id) === primaryId,
        bounds: { ...d.bounds },
    }));
}
function resolveDisplay(preferredDisplayId) {
    const all = listDisplays();
    if (preferredDisplayId) {
        const found = all.find((d) => d.id === preferredDisplayId);
        if (found)
            return found;
    }
    return all.find((d) => d.isPrimary) ?? all[0];
}
/**
 * Captures the target display strictly in memory (never written to disk).
 * Fails fast instead of silently capturing a different monitor (prevents wrong-screen clicks!)
 * and checks for empty 0×0 frames caused by denied Screen Recording permissions.
 */
async function captureScreenFrame(opts) {
    const display = resolveDisplay(opts.displayId);
    const profile = defaults_1.MODEL_SPEED_PROFILES[opts.modelSpeed];
    const aspect = display.height > 0 ? display.width / display.height : 16 / 9;
    const targetWidth = Math.round(Math.min(display.width * display.scaleFactor, profile.maxCaptureWidth));
    const targetHeight = Math.round(targetWidth / aspect);
    const sources = await electron_1.desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: targetWidth, height: targetHeight },
        fetchWindowIcons: false,
    });
    if (sources.length === 0) {
        throw new Error('No screen capture source available. Check Screen Recording permissions.');
    }
    let source = sources.find((s) => s.display_id === display.id);
    if (!source) {
        if (sources.length === 1 && !opts.displayId) {
            source = sources[0];
        }
        else {
            throw new Error(`Could not match capture source for display "${display.label}". Re-select your target display in Settings → System & Privacy.`);
        }
    }
    const size = source.thumbnail.getSize();
    if (size.width === 0 || size.height === 0) {
        throw new Error('Screen capture returned an empty image (0×0). Grant Screen Recording permission in System Settings.');
    }
    const jpeg = source.thumbnail.toJPEG(profile.jpegQuality);
    return {
        base64: jpeg.toString('base64'),
        mimeType: 'image/jpeg',
        width: size.width,
        height: size.height,
        displayId: display.id,
        capturedAt: Date.now(),
    };
}
//# sourceMappingURL=capture.js.map