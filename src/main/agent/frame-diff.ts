import { createHash } from 'node:crypto';
import type { CaptureFrame } from '../../shared/types';

/**
 * Lightweight frame-change detector that fingerprints incoming screen frames
 * strictly in memory so SpaceDive can skip redundant vision API calls when
 * the desktop hasn't visually changed (cutting latency & API cost).
 */
export class FrameDiffDetector {
  private lastHash: string | null = null;
  private lastSample: Uint8Array | null = null;
  skippedCount = 0;

  /**
   * Returns true if the new frame differs meaningfully from the previous frame.
   */
  hasChanged(frame: CaptureFrame, thresholdRatio = 0.015): boolean {
    const buf = Buffer.from(frame.base64, 'base64');
    const hash = createHash('sha1').update(buf).digest('hex');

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

  reset(): void {
    this.lastHash = null;
    this.lastSample = null;
    this.skippedCount = 0;
  }
}
