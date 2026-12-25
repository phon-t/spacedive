/**
 * Pure cross-runtime detector for double-Escape pressed within a configurable
 * window (default 1000ms) — SpaceDive's instant emergency stop gesture.
 */
export class DoubleEscapeDetector {
  private lastPressAt = 0;

  constructor(private readonly windowMs = 1000) {}

  recordPress(now = Date.now()): boolean {
    if (now - this.lastPressAt <= this.windowMs && this.lastPressAt > 0) {
      this.lastPressAt = 0;
      return true;
    }
    this.lastPressAt = now;
    return false;
  }

  reset(): void {
    this.lastPressAt = 0;
  }
}
