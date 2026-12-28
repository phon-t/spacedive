import type { OverlayPoint } from '@shared/types';

export interface PixelPoint {
  x: number;
  y: number;
}

/**
 * Converts normalized 0..1 points into a silky-smooth Catmull-Rom -> Cubic Bezier SVG path
 * in exact 1:1 pixel space so ink strokes feel calligraphic instead of jagged polygons.
 */
export function pointsToSmoothSvgPath(
  points: OverlayPoint[],
  vw: number,
  vh: number,
  options: { smooth?: boolean; closed?: boolean } = {},
): string {
  if (points.length === 0) return '';
  const px: PixelPoint[] = points.map((p) => ({
    x: Number((p.x * vw).toFixed(1)),
    y: Number((p.y * vh).toFixed(1)),
  }));

  if (px.length === 1) {
    return `M ${px[0].x} ${px[0].y} L ${px[0].x + 0.5} ${px[0].y + 0.5}`;
  }

  const smooth = options.smooth !== false;
  const closed = Boolean(options.closed);

  if (!smooth || px.length === 2) {
    const segs = px.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`);
    if (closed) segs.push('Z');
    return segs.join(' ');
  }

  // Catmull-Rom spline converted to cubic Bezier segments (tension = 0.5).
  const n = px.length;
  const parts: string[] = [`M ${px[0].x} ${px[0].y}`];
  const lastIdx = closed ? n : n - 1;

  for (let i = 0; i < lastIdx; i++) {
    const p0 = px[(i - 1 + n) % n];
    const p1 = px[i % n];
    const p2 = px[(i + 1) % n];
    const p3 = px[(i + 2) % n];

    const prev = !closed && i === 0 ? p1 : p0;
    const next = !closed && i === n - 2 ? p2 : p3;

    const cp1x = p1.x + (p2.x - prev.x) / 6;
    const cp1y = p1.y + (p2.y - prev.y) / 6;
    const cp2x = p2.x - (next.x - p1.x) / 6;
    const cp2y = p2.y - (next.y - p1.y) / 6;

    parts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x} ${p2.y}`,
    );
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

/**
 * Computes a crisp 1:1 pixel-space straight or gracefully curved arrow with
 * proportional tangent-aligned arrowhead coordinates (never stretched by aspect ratio).
 */
export function buildArrowGeometry(
  x1Norm: number,
  y1Norm: number,
  x2Norm: number,
  y2Norm: number,
  vw: number,
  vh: number,
  strokeWidth = 2.5,
  curved = true,
): { shaftD: string; headPoints: string; midX: number; midY: number } {
  const x1 = x1Norm * vw;
  const y1 = y1Norm * vh;
  const x2 = x2Norm * vw;
  const y2 = y2Norm * vh;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;

  const headLen = Math.max(10, Math.min(24, strokeWidth * 4.2));
  const headHalfW = headLen * 0.52;

  // Gentle organic arc proportional to length (only when arrow is long enough).
  const useCurve = curved && len > 48;
  const bend = useCurve ? Math.min(44, len * 0.14) : 0;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = (x1 + x2) / 2 + nx * bend;
  const cy = (y1 + y2) / 2 + ny * bend;

  // Tangent at end point (x2, y2): for quadratic Bezier Q(c, p2), tangent is (p2 - c).
  const tx = useCurve ? x2 - cx : dx;
  const ty = useCurve ? y2 - cy : dy;
  const tLen = Math.hypot(tx, ty) || 1;
  const ux = tx / tLen;
  const uy = ty / tLen;

  // Shorten shaft slightly so stroke cap doesn't poke past the crisp tip.
  const tipBack = Math.min(len * 0.25, headLen * 0.65);
  const sx2 = x2 - ux * tipBack;
  const sy2 = y2 - uy * tipBack;

  const shaftD = useCurve
    ? `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${sx2.toFixed(1)} ${sy2.toFixed(1)}`
    : `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${sx2.toFixed(1)} ${sy2.toFixed(1)}`;

  const baseX = x2 - ux * headLen;
  const baseY = y2 - uy * headLen;
  const leftX = baseX - uy * headHalfW;
  const leftY = baseY + ux * headHalfW;
  const rightX = baseX + uy * headHalfW;
  const rightY = baseY - ux * headHalfW;

  const headPoints = `${x2.toFixed(1)},${y2.toFixed(1)} ${leftX.toFixed(1)},${leftY.toFixed(1)} ${rightX.toFixed(1)},${rightY.toFixed(1)}`;
  const midX = useCurve ? 0.25 * x1 + 0.5 * cx + 0.25 * x2 : (x1 + x2) / 2;
  const midY = useCurve ? 0.25 * y1 + 0.5 * cy + 0.25 * y2 : (y1 + y2) / 2;

  return { shaftD, headPoints, midX, midY };
}

/**
 * Scales an SVG path `d` authored in normalized 0..1000 space into exact 1:1 viewport pixels.
 * Supports M, L, H, V, C, S, Q, T, Z (absolute & relative).
 */
export function scaleNormalizedSvgPath(d: string, vw: number, vh: number): string {
  const sx = vw / 1000;
  const sy = vh / 1000;
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return '';

  const out: string[] = [];
  let cmd = '';
  let i = 0;

  const readNum = () => {
    const v = Number(tokens[i++]);
    return Number.isFinite(v) ? v : 0;
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        out.push(cmd);
        continue;
      }
      out.push(cmd);
    } else if (!cmd) {
      i++;
      continue;
    }

    const upper = cmd.toUpperCase();
    if (upper === 'H') {
      out.push((readNum() * sx).toFixed(1));
    } else if (upper === 'V') {
      out.push((readNum() * sy).toFixed(1));
    } else if (upper === 'M' || upper === 'L' || upper === 'T') {
      const x = readNum() * sx;
      const y = readNum() * sy;
      out.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
      if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
    } else if (upper === 'Q' || upper === 'S') {
      const x1 = readNum() * sx;
      const y1 = readNum() * sy;
      const x2 = readNum() * sx;
      const y2 = readNum() * sy;
      out.push(`${x1.toFixed(1)} ${y1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
    } else if (upper === 'C') {
      const x1 = readNum() * sx;
      const y1 = readNum() * sy;
      const x2 = readNum() * sx;
      const y2 = readNum() * sy;
      const x3 = readNum() * sx;
      const y3 = readNum() * sy;
      out.push(`${x1.toFixed(1)} ${y1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} ${x3.toFixed(1)} ${y3.toFixed(1)}`);
    } else if (upper === 'A') {
      const rx = readNum() * sx;
      const ry = readNum() * sy;
      const rot = readNum();
      const laf = readNum();
      const sf = readNum();
      const x = readNum() * sx;
      const y = readNum() * sy;
      out.push(`${rx.toFixed(1)} ${ry.toFixed(1)} ${rot} ${laf} ${sf} ${x.toFixed(1)} ${y.toFixed(1)}`);
    } else {
      break;
    }
  }
  return out.join(' ');
}

export interface VectorIconSpec {
  viewBox: string;
  paths: string[];
  fillPaths?: string[];
}

/**
 * Crisp built-in vector glyphs for expressive on-screen drawing & live games
 * (including Rock / Paper / Scissors from OpenAI Skydive's Photo Booth demo).
 */
export const BUILTIN_VECTOR_ICONS: Record<string, VectorIconSpec> = {
  rock: {
    viewBox: '0 0 64 64',
    paths: [
      'M19 36V23a4 4 0 0 1 8 0v8',
      'M27 31V20a4 4 0 0 1 8 0v11',
      'M35 31V21a4 4 0 0 1 8 0v10',
      'M43 31v-6a4 4 0 0 1 7 2.5V41c0 9-6.5 15-16 15H29c-9 0-15-6-15-15v-9a4 4 0 0 1 5-3.8',
      'M19 36c3-3.5 9-3.5 13 0',
    ],
  },
  paper: {
    viewBox: '0 0 64 64',
    paths: [
      'M21 34V14a3.5 3.5 0 0 1 7 0v16',
      'M28 30V10a3.5 3.5 0 0 1 7 0v20',
      'M35 30V13a3.5 3.5 0 0 1 7 0v18',
      'M42 31V19a3.5 3.5 0 0 1 7 0v22c0 9-6.5 15-15.5 15H30c-7.5 0-13.5-4.5-16-11.5L10.5 35a3.5 3.5 0 0 1 6-3.2L21 36',
    ],
  },
  scissors: {
    viewBox: '0 0 64 64',
    paths: [
      'M25 33L18 11a3.5 3.5 0 0 1 6.7-2L31 29',
      'M33 29l5.5-19a3.5 3.5 0 0 1 6.7 2L39 34',
      'M39 34a4 4 0 0 1 7.5 2v7c0 8.5-6 14-14.5 14h-4c-8.5 0-14.5-6-14.5-14v-6a4 4 0 0 1 7.5-1.5',
      'M25 36c3.5-2.5 8.5-2 11.5 1',
    ],
  },
  check: {
    viewBox: '0 0 64 64',
    paths: ['M14 34L27 47L51 18'],
  },
  cross: {
    viewBox: '0 0 64 64',
    paths: ['M17 17L47 47', 'M47 17L17 47'],
  },
  star: {
    viewBox: '0 0 64 64',
    paths: ['M32 9l6.8 14.2L54 25.4l-11 10.7 2.6 15.2L32 44.1l-13.6 7.2 2.6-15.2-11-10.7 15.2-2.2z'],
  },
  heart: {
    viewBox: '0 0 64 64',
    paths: ['M32 53S11 39.5 11 24.5C11 17 16.8 12 23.5 12c4 0 7.2 2.1 8.5 5 1.3-2.9 4.5-5 8.5-5 6.7 0 12.5 5 12.5 12.5C53 39.5 32 53 32 53z'],
  },
  trophy: {
    viewBox: '0 0 64 64',
    paths: [
      'M20 12h24v15c0 7.2-5.4 13-12 13s-12-5.8-12-13V12z',
      'M20 17h-7v5c0 4.5 3 8 7 8',
      'M44 17h7v5c0 4.5-3 8-7 8',
      'M32 40v11',
      'M21 51h22',
    ],
  },
  camera: {
    viewBox: '0 0 64 64',
    paths: [
      'M10 22a5 5 0 0 1 5-5h7l4-5h12l4 5h7a5 5 0 0 1 5 5v24a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5V22z',
      'M32 43a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    ],
  },
  spark: {
    viewBox: '0 0 64 64',
    paths: ['M32 8c2 14 10 22 24 24-14 2-22 10-24 24-2-14-10-22-24-24 14-2 22-10 24-24z'],
  },
  crown: {
    viewBox: '0 0 64 64',
    paths: ['M10 46L15 20l11 11 6-15 6 15 11-11 5 26H10z', 'M12 52h40'],
  },
  warning: {
    viewBox: '0 0 64 64',
    paths: ['M32 10L55 51H9L32 10z', 'M32 26v13', 'M32 44.5v1.5'],
  },
};
