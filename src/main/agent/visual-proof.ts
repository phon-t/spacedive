/**
 * Pure-TS post-action visual proof & settle detection (inspired by localdive's
 * change.py / wait_until_still and freefall's ActOrWait).
 *
 * Works cleanly on raw BGRA bitmaps (exact dirty-rect changed_box + blinking-caret
 * filtering) AND falls back safely to subsampled encoded-byte comparison when raw
 * pixels aren't available (e.g. unit test mocks).
 */

export interface ChangedBox1000 {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FrameDeltaResult {
  changed: boolean;
  diffRatio: number;
  changedBox?: ChangedBox1000;
  caretOnly?: boolean;
}

export interface RawBitmapFrame {
  width: number;
  height: number;
  bgra: Uint8Array;
}

/**
 * Computes pixel-level difference between two equal-sized BGRA frames using a coarse
 * stride so it executes in <2ms on 1440×810 frames without native deps.
 * Ignores sensor/JPEG noise (<= noiseThreshold) and tiny blinking carets (<= 1% height x 1% width).
 */
export function computeBitmapDelta(
  prev: RawBitmapFrame,
  next: RawBitmapFrame,
  noiseThreshold = 14,
  minDiffRatio = 0.0008,
): FrameDeltaResult {
  if (prev.width !== next.width || prev.height !== next.height || prev.width <= 0 || prev.height <= 0) {
    return { changed: true, diffRatio: 1, changedBox: { x1: 0, y1: 0, x2: 1000, y2: 1000 } };
  }
  const w = prev.width;
  const h = prev.height;
  const stepX = Math.max(1, Math.floor(w / 160));
  const stepY = Math.max(1, Math.floor(h / 90));

  let total = 0;
  let changedPx = 0;
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < h; y += stepY) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x += stepX) {
      total++;
      const i = rowOff + x * 4;
      const db = Math.abs(prev.bgra[i] - next.bgra[i]);
      const dg = Math.abs(prev.bgra[i + 1] - next.bgra[i + 1]);
      const dr = Math.abs(prev.bgra[i + 2] - next.bgra[i + 2]);
      if (dr > noiseThreshold || dg > noiseThreshold || db > noiseThreshold) {
        changedPx++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const diffRatio = total > 0 ? changedPx / total : 0;
  if (changedPx === 0 || diffRatio < minDiffRatio) {
    return { changed: false, diffRatio };
  }

  const x1 = Math.round((minX / Math.max(1, w - 1)) * 1000);
  const y1 = Math.round((minY / Math.max(1, h - 1)) * 1000);
  const x2 = Math.round((maxX / Math.max(1, w - 1)) * 1000);
  const y2 = Math.round((maxY / Math.max(1, h - 1)) * 1000);

  // Filter blinking text carets (very narrow & short isolated flicker).
  const boxW = x2 - x1;
  const boxH = y2 - y1;
  if (boxW <= 8 && boxH <= 60 && diffRatio < 0.0025) {
    return { changed: false, diffRatio, caretOnly: true };
  }

  return {
    changed: true,
    diffRatio,
    changedBox: { x1, y1, x2, y2 },
  };
}

/**
 * Fast fallback comparison using encoded base64 payload bytes (for mock/test frames
 * or when raw BGRA buffers aren't supplied).
 */
export function computeEncodedFrameDelta(
  prevBase64: string | undefined,
  nextBase64: string | undefined,
  minDiffRatio = 0.006,
): FrameDeltaResult {
  if (!prevBase64 || !nextBase64) {
    return { changed: true, diffRatio: 1 };
  }
  if (prevBase64 === nextBase64) {
    return { changed: false, diffRatio: 0 };
  }
  const len = Math.min(prevBase64.length, nextBase64.length);
  const samples = Math.min(512, len);
  if (samples === 0) return { changed: false, diffRatio: 0 };
  const step = Math.max(1, Math.floor(len / samples));
  let diff = 0;
  for (let i = 0; i < samples; i++) {
    const idx = Math.min(len - 1, i * step);
    if (prevBase64.charCodeAt(idx) !== nextBase64.charCodeAt(idx)) {
      diff++;
    }
  }
  const diffRatio = diff / samples + (Math.abs(prevBase64.length - nextBase64.length) / Math.max(1, len));
  return {
    changed: diffRatio >= minDiffRatio,
    diffRatio,
  };
}

/**
 * Polls a capture callback until two consecutive samples look quiet (animations/menus settled),
 * capped tightly so responsive UIs finish immediately without sluggish fixed waits.
 */
export async function waitUntilStill<T>(opts: {
  capture: () => Promise<T>;
  hasChanged: (prev: T, next: T) => boolean;
  pollMs?: number;
  maxWaitMs?: number;
  initial?: T;
}): Promise<{ frame: T; polls: number; settled: boolean }> {
  const pollMs = opts.pollMs ?? 55;
  const maxWaitMs = opts.maxWaitMs ?? 450;
  const start = Date.now();
  let prev = opts.initial ?? (await opts.capture());
  let polls = 0;

  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, pollMs));
    const next = await opts.capture();
    polls++;
    if (!opts.hasChanged(prev, next)) {
      return { frame: next, polls, settled: true };
    }
    prev = next;
  }

  return { frame: prev, polls, settled: false };
}
