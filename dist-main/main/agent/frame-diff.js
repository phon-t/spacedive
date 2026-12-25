"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FrameDiffDetector = void 0;
const node_crypto_1 = require("node:crypto");
/**
 * Lightweight frame-change detector that fingerprints incoming screen frames
 * strictly in memory so SpaceDive can skip redundant vision API calls when
 * the desktop hasn't visually changed (cutting latency & API cost).
 */
class FrameDiffDetector {
    lastHash = null;
    lastSample = null;
    skippedCount = 0;
    /**
     * Returns true if the new frame differs meaningfully from the previous frame.
     */
    hasChanged(frame, thresholdRatio = 0.015) {
        const buf = Buffer.from(frame.base64, 'base64');
        const hash = (0, node_crypto_1.createHash)('sha1').update(buf).digest('hex');
        if (this.lastHash === hash) {
            this.skippedCount++;
            return false;
        }
        // Subsample evenly across the compressed byte payload for ultra-fast O(N=512) diff.
        const samples = 512;
        const cur = new Uint8Array(samples);
        const step = Math.max(1, Math.floor(buf.length / samples));
        for (let i = 0; i < samples; i++) {
            cur[i] = buf[Math.min(buf.length - 1, i * step)];
        }
        if (this.lastSample) {
            let diffCount = 0;
            for (let i = 0; i < samples; i++) {
                if (Math.abs(cur[i] - this.lastSample[i]) > 14) {
                    diffCount++;
                }
            }
            const ratio = diffCount / samples;
            if (ratio < thresholdRatio) {
                this.skippedCount++;
                return false;
            }
        }
        this.lastHash = hash;
        this.lastSample = cur;
        return true;
    }
    reset() {
        this.lastHash = null;
        this.lastSample = null;
        this.skippedCount = 0;
    }
}
exports.FrameDiffDetector = FrameDiffDetector;
//# sourceMappingURL=frame-diff.js.map