/**
 * Pure TypeScript visual grounding helpers (zero native dependencies):
 * - Validates and normalizes zoom_region boxes in 0..1000 space
 * - Maps zoomed-crop coordinates cleanly back to full-screen 0..1000 space
 * - Renders subtle full-screen coordinate grid ticks + labels onto BGRA bitmaps
 * - Renders a dual-contrast post-click verification crosshair onto BGRA bitmaps
 */

export interface ZoomRegion1000 {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const MIN_SPAN = 40;

export function normalizeZoomRegion(args: {
  x1?: unknown;
  y1?: unknown;
  x2?: unknown;
  y2?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
}): ZoomRegion1000 {
  const num = (v: unknown, fb: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fb;

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;

  if (args.x1 !== undefined || args.x2 !== undefined || args.y1 !== undefined || args.y2 !== undefined) {
    x1 = num(args.x1, 0);
    y1 = num(args.y1, 0);
    x2 = num(args.x2, 1000);
    y2 = num(args.y2, 1000);
  } else {
    const cx = num(args.x, 500);
    const cy = num(args.y, 500);
    const w = Math.max(MIN_SPAN, Math.min(1000, num(args.width, 280)));
    const h = Math.max(MIN_SPAN, Math.min(1000, num(args.height, 280)));
    x1 = cx - w / 2;
    y1 = cy - h / 2;
    x2 = cx + w / 2;
    y2 = cy + h / 2;
  }

  if (x1 > x2) [x1, x2] = [x2, x1];
  if (y1 > y2) [y1, y2] = [y2, y1];

  x1 = Math.max(0, Math.min(1000, x1));
  y1 = Math.max(0, Math.min(1000, y1));
  x2 = Math.max(0, Math.min(1000, x2));
  y2 = Math.max(0, Math.min(1000, y2));

  if (x2 - x1 < MIN_SPAN) {
    const mid = (x1 + x2) / 2;
    x1 = Math.max(0, Math.min(1000 - MIN_SPAN, mid - MIN_SPAN / 2));
    x2 = x1 + MIN_SPAN;
  }
  if (y2 - y1 < MIN_SPAN) {
    const mid = (y1 + y2) / 2;
    y1 = Math.max(0, Math.min(1000 - MIN_SPAN, mid - MIN_SPAN / 2));
    y2 = y1 + MIN_SPAN;
  }

  return {
    x1: Math.round(x1),
    y1: Math.round(y1),
    x2: Math.round(x2),
    y2: Math.round(y2),
  };
}

export function mapCropCoordToFull(
  cropX1000: number,
  cropY1000: number,
  region: ZoomRegion1000,
): { x: number; y: number } {
  const rx = Math.max(0, Math.min(1000, cropX1000)) / 1000;
  const ry = Math.max(0, Math.min(1000, cropY1000)) / 1000;
  return {
    x: Math.round(region.x1 + rx * (region.x2 - region.x1)),
    y: Math.round(region.y1 + ry * (region.y2 - region.y1)),
  };
}

export function pickGridStep(span: number): number {
  if (span <= 140) return 20;
  if (span <= 280) return 25;
  if (span <= 520) return 50;
  return 100;
}

// Compact 3x5 pixel glyphs for crisp coordinate tick labels without any native font deps.
const GLYPHS_3X5: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
};

function blendPixelBGRA(
  buf: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
  const idx = (iy * width + ix) * 4;
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + b * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + r * alpha);
  buf[idx + 3] = 255;
}

function drawLabelBGRA(
  buf: Uint8Array,
  width: number,
  height: number,
  text: string,
  ox: number,
  oy: number,
  scale = 2,
): void {
  const textW = text.length * 4 * scale - scale;
  const textH = 5 * scale;
  const pad = 2;
  const bx0 = Math.max(0, Math.min(width - textW - pad * 2, ox));
  const by0 = Math.max(0, Math.min(height - textH - pad * 2, oy));

  // Dark backing pill for effortless contrast over both white and dark UIs.
  for (let y = by0; y < by0 + textH + pad * 2; y++) {
    for (let x = bx0; x < bx0 + textW + pad * 2; x++) {
      blendPixelBGRA(buf, width, height, x, y, 12, 16, 24, 0.78);
    }
  }

  let cursorX = bx0 + pad;
  const cursorY = by0 + pad;
  for (const ch of text) {
    const glyph = GLYPHS_3X5[ch];
    if (!glyph) {
      cursorX += 4 * scale;
      continue;
    }
    for (let gy = 0; gy < 5; gy++) {
      for (let gx = 0; gx < 3; gx++) {
        if (glyph[gy][gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            blendPixelBGRA(buf, width, height, cursorX + gx * scale + sx, cursorY + gy * scale + sy, 255, 255, 255, 0.96);
          }
        }
      }
    }
    cursorX += 4 * scale;
  }
}

/**
 * Draws subtle full-screen 0..1000 coordinate grid lines & crisp pill labels onto a BGRA crop.
 */
export function overlayCoordinateGridBGRA(
  buf: Uint8Array,
  width: number,
  height: number,
  region: ZoomRegion1000,
): void {
  const spanX = Math.max(1, region.x2 - region.x1);
  const spanY = Math.max(1, region.y2 - region.y1);
  const stepX = pickGridStep(spanX);
  const stepY = pickGridStep(spanY);
  const labelScale = width >= 640 ? 2 : 1;

  const firstX = Math.ceil(region.x1 / stepX) * stepX;
  for (let gx = firstX; gx <= region.x2; gx += stepX) {
    const px = Math.round(((gx - region.x1) / spanX) * (width - 1));
    const major = gx % (stepX * 2) === 0;
    for (let y = 0; y < height; y++) {
      if (!major && (y & 3) >= 2) continue; // dashed minor lines
      blendPixelBGRA(buf, width, height, px, y, 255, 255, 255, major ? 0.34 : 0.22);
      blendPixelBGRA(buf, width, height, px + 1, y, 0, 180, 255, major ? 0.36 : 0.2);
    }
    if (px > 18 && px < width - 26) {
      drawLabelBGRA(buf, width, height, String(gx), px + 3, 3, labelScale);
    }
  }

  const firstY = Math.ceil(region.y1 / stepY) * stepY;
  for (let gy = firstY; gy <= region.y2; gy += stepY) {
    const py = Math.round(((gy - region.y1) / spanY) * (height - 1));
    const major = gy % (stepY * 2) === 0;
    for (let x = 0; x < width; x++) {
      if (!major && (x & 3) >= 2) continue;
      blendPixelBGRA(buf, width, height, x, py, 255, 255, 255, major ? 0.34 : 0.22);
      blendPixelBGRA(buf, width, height, x, py + 1, 0, 180, 255, major ? 0.36 : 0.2);
    }
    if (py > 14 && py < height - 18) {
      drawLabelBGRA(buf, width, height, String(gy), 3, py + 3, labelScale);
    }
  }
}

/**
 * Draws a crisp dual-contrast crosshair + ring marker onto an in-memory BGRA frame
 * so the model can immediately verify whether its previous click hit the intended target.
 */
export function overlayClickMarkerBGRA(
  buf: Uint8Array,
  width: number,
  height: number,
  xNorm: number,
  yNorm: number,
): void {
  const cx = Math.round(Math.max(0, Math.min(1, xNorm)) * (width - 1));
  const cy = Math.round(Math.max(0, Math.min(1, yNorm)) * (height - 1));
  const radius = Math.max(10, Math.min(18, Math.round(Math.min(width, height) * 0.016)));
  const arm = radius + 8;

  // Crosshair arms (dark outer halo + bright magenta inner stroke)
  for (let d = -arm; d <= arm; d++) {
    if (Math.abs(d) <= 2) continue;
    blendPixelBGRA(buf, width, height, cx + d, cy - 1, 0, 0, 0, 0.72);
    blendPixelBGRA(buf, width, height, cx + d, cy + 1, 0, 0, 0, 0.72);
    blendPixelBGRA(buf, width, height, cx + d, cy, 255, 45, 110, 0.96);

    blendPixelBGRA(buf, width, height, cx - 1, cy + d, 0, 0, 0, 0.72);
    blendPixelBGRA(buf, width, height, cx + 1, cy + d, 0, 0, 0, 0.72);
    blendPixelBGRA(buf, width, height, cx, cy + d, 255, 45, 110, 0.96);
  }

  // Crisp ring
  const steps = Math.max(48, radius * 6);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const rx = Math.round(cx + Math.cos(a) * radius);
    const ry = Math.round(cy + Math.sin(a) * radius);
    blendPixelBGRA(buf, width, height, rx, ry, 255, 45, 110, 0.95);
    const ox = Math.round(cx + Math.cos(a) * (radius + 1.5));
    const oy = Math.round(cy + Math.sin(a) * (radius + 1.5));
    blendPixelBGRA(buf, width, height, ox, oy, 255, 255, 255, 0.85);
  }
}

/**
 * Draws a start dot (emerald), connecting line, and end crosshair (magenta) onto
 * an in-memory BGRA frame so the model can verify drag endpoints immediately.
 */
export function overlayDragMarkerBGRA(
  buf: Uint8Array,
  width: number,
  height: number,
  x1Norm: number,
  y1Norm: number,
  x2Norm: number,
  y2Norm: number,
): void {
  const x1 = Math.round(Math.max(0, Math.min(1, x1Norm)) * (width - 1));
  const y1 = Math.round(Math.max(0, Math.min(1, y1Norm)) * (height - 1));
  const x2 = Math.round(Math.max(0, Math.min(1, x2Norm)) * (width - 1));
  const y2 = Math.round(Math.max(0, Math.min(1, y2Norm)) * (height - 1));

  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.ceil(dist));
  for (let i = 0; i <= steps; i++) {
    if ((i & 7) >= 5) continue; // dashed line
    const lx = Math.round(x1 + ((x2 - x1) * i) / steps);
    const ly = Math.round(y1 + ((y2 - y1) * i) / steps);
    blendPixelBGRA(buf, width, height, lx, ly, 16, 185, 129, 0.88);
    blendPixelBGRA(buf, width, height, lx, ly + 1, 0, 0, 0, 0.45);
  }
  // Start dot (emerald)
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      if (dx * dx + dy * dy <= 25) {
        blendPixelBGRA(buf, width, height, x1 + dx, y1 + dy, 16, 185, 129, 0.95);
      }
    }
  }
  // End crosshair (magenta)
  overlayClickMarkerBGRA(buf, width, height, x2Norm, y2Norm);
}
