import type { MascotConfig, MascotPaletteId, SessionState } from '@shared/types';
import { useEffect, useRef } from 'react';
import './mascot.css';

type RGB = [number, number, number];

export interface MascotPalette {
  id: MascotPaletteId;
  name: string;
  hue: number;
  bgCenter: RGB;
  bgMid: RGB;
  bgEdge: RGB;
  smoke: RGB;
  midFlame: RGB;
  brightFlame: RGB;
  core: RGB;
  bloom: RGB;
  emberHot: RGB;
  emberMid: RGB;
  emberDark: RGB;
  eyeFill: RGB;
  eyeEdge: RGB;
  cavityCenter: RGB;
  cavityEdge: RGB;
  spikeyGlow: RGB;
}

export interface MascotSwatch {
  id: Exclude<MascotPaletteId, 'custom'>;
  name: string;
  hue: number;
  cssGradient: string;
  accentHex: string;
}

export const MASCOT_SWATCHES: MascotSwatch[] = [
  {
    id: 'crimson',
    name: 'Crimson',
    hue: 352,
    cssGradient: 'radial-gradient(circle at 35% 35%, #ff8594, #d91c36 58%, #4d0512)',
    accentHex: '#f43f5e',
  },
  {
    id: 'mono',
    name: 'Monochrome',
    hue: 0,
    cssGradient: 'radial-gradient(circle at 35% 35%, #ffffff, #a1a1aa 58%, #18181b)',
    accentHex: '#e4e4e7',
  },
  {
    id: 'blue',
    name: 'Cerulean',
    hue: 212,
    cssGradient: 'radial-gradient(circle at 35% 35%, #9deaff, #1d6ef5 58%, #07194a)',
    accentHex: '#3b82f6',
  },
  {
    id: 'violet',
    name: 'Violet',
    hue: 276,
    cssGradient: 'radial-gradient(circle at 35% 35%, #f0a8ff, #8b2df0 58%, #220742)',
    accentHex: '#a855f7',
  },
  {
    id: 'emerald',
    name: 'Soul Green',
    hue: 152,
    cssGradient: 'radial-gradient(circle at 35% 35%, #a8ffd1, #14b86a 58%, #042e1b)',
    accentHex: '#10b981',
  },
  {
    id: 'solar',
    name: 'Solar Gold',
    hue: 28,
    cssGradient: 'radial-gradient(circle at 35% 35%, #fff29c, #f97316 58%, #4a1503)',
    accentHex: '#f97316',
  },
];

function hslToRgb(h: number, s: number, l: number): RGB {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function makePaletteFromHue(hue: number, name = `Custom ${Math.round(hue)}°`): MascotPalette {
  const hDark = hue - 5;
  const hMid = hue;
  const hBright = hue + 5;
  return {
    id: 'custom',
    name,
    hue,
    bgCenter: hslToRgb(hDark, 0.78, 0.21),
    bgMid: hslToRgb(hDark, 0.8, 0.1),
    bgEdge: hslToRgb(hDark, 0.84, 0.03),
    smoke: hslToRgb(hDark, 0.74, 0.1),
    midFlame: hslToRgb(hMid, 0.84, 0.44),
    brightFlame: hslToRgb(hBright, 0.92, 0.65),
    core: [255, 255, 255],
    bloom: hslToRgb(hBright, 0.92, 0.6),
    emberHot: hslToRgb(hBright, 0.9, 0.92),
    emberMid: hslToRgb(hMid, 0.9, 0.62),
    emberDark: hslToRgb(hDark, 0.8, 0.4),
    eyeFill: hslToRgb(hue - 4, 0.28, 0.38),
    eyeEdge: hslToRgb(hue, 0.24, 0.66),
    cavityCenter: [44, 44, 50],
    cavityEdge: [20, 20, 25],
    spikeyGlow: hslToRgb(hBright, 0.88, 0.76),
  };
}

export const MASCOT_PALETTES: Record<Exclude<MascotPaletteId, 'custom'>, MascotPalette> = {
  crimson: {
    id: 'crimson',
    name: 'Crimson',
    hue: 352,
    bgCenter: [112, 12, 26],
    bgMid: [56, 6, 14],
    bgEdge: [8, 1, 3],
    smoke: [48, 6, 13],
    midFlame: [208, 30, 48],
    brightFlame: [248, 92, 104],
    core: [255, 255, 255],
    bloom: [255, 82, 96],
    emberHot: [255, 240, 236],
    emberMid: [248, 86, 100],
    emberDark: [192, 24, 44],
    eyeFill: [122, 66, 74],
    eyeEdge: [196, 138, 146],
    cavityCenter: [48, 42, 46],
    cavityEdge: [20, 17, 21],
    spikeyGlow: [255, 124, 136],
  },
  mono: {
    id: 'mono',
    name: 'Monochrome',
    hue: 0,
    bgCenter: [54, 54, 60],
    bgMid: [22, 22, 26],
    bgEdge: [3, 3, 4],
    smoke: [24, 24, 28],
    midFlame: [122, 122, 132],
    brightFlame: [204, 204, 214],
    core: [255, 255, 255],
    bloom: [238, 238, 246],
    emberHot: [255, 255, 255],
    emberMid: [188, 188, 198],
    emberDark: [94, 94, 104],
    eyeFill: [62, 62, 68],
    eyeEdge: [148, 148, 156],
    cavityCenter: [42, 42, 46],
    cavityEdge: [17, 17, 20],
    spikeyGlow: [255, 255, 255],
  },
  blue: {
    ...makePaletteFromHue(212, 'Cerulean'),
    id: 'blue',
    name: 'Cerulean',
    hue: 212,
    bgCenter: [10, 44, 112],
    bgMid: [6, 20, 56],
    bgEdge: [2, 4, 12],
    smoke: [8, 18, 48],
    midFlame: [26, 112, 238],
    brightFlame: [104, 208, 255],
    bloom: [58, 178, 255],
    eyeFill: [42, 74, 114],
    eyeEdge: [128, 174, 218],
    cavityCenter: [28, 34, 46],
    cavityEdge: [11, 14, 22],
    spikeyGlow: [124, 226, 255],
  },
  violet: {
    ...makePaletteFromHue(276, 'Violet'),
    id: 'violet',
    name: 'Violet',
    hue: 276,
    bgCenter: [62, 14, 108],
    bgMid: [28, 6, 52],
    bgEdge: [6, 2, 12],
    smoke: [28, 7, 48],
    midFlame: [144, 44, 232],
    brightFlame: [218, 122, 255],
    bloom: [192, 92, 255],
    eyeFill: [84, 52, 112],
    eyeEdge: [168, 132, 204],
    cavityCenter: [36, 30, 44],
    cavityEdge: [16, 12, 22],
    spikeyGlow: [228, 152, 255],
  },
  emerald: {
    ...makePaletteFromHue(152, 'Soul Green'),
    id: 'emerald',
    name: 'Soul Green',
    hue: 152,
    bgCenter: [8, 70, 44],
    bgMid: [4, 32, 21],
    bgEdge: [1, 8, 5],
    smoke: [6, 30, 20],
    midFlame: [20, 174, 102],
    brightFlame: [108, 246, 176],
    bloom: [58, 232, 148],
    eyeFill: [40, 90, 68],
    eyeEdge: [124, 194, 158],
    cavityCenter: [28, 40, 35],
    cavityEdge: [10, 18, 15],
    spikeyGlow: [128, 255, 192],
  },
  solar: {
    ...makePaletteFromHue(28, 'Solar Gold'),
    id: 'solar',
    name: 'Solar Gold',
    hue: 28,
    bgCenter: [104, 40, 8],
    bgMid: [46, 18, 4],
    bgEdge: [9, 3, 1],
    smoke: [40, 14, 4],
    midFlame: [236, 104, 16],
    brightFlame: [255, 206, 78],
    bloom: [255, 152, 42],
    eyeFill: [112, 74, 40],
    eyeEdge: [204, 156, 102],
    cavityCenter: [48, 40, 34],
    cavityEdge: [20, 15, 12],
    spikeyGlow: [255, 214, 108],
  },
};

export function resolveMascotPalette(config: MascotConfig): MascotPalette {
  if (config.palette === 'custom') {
    return makePaletteFromHue(config.hue ?? 352);
  }
  return MASCOT_PALETTES[config.palette] ?? MASCOT_PALETTES.crimson;
}

// Deterministic 2D value noise + 3-octave domain-warped FBM
const PERM = new Uint8Array(512);
const VALS = new Float32Array(256);
{
  let seed = 0x9e3779b9;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    VALS[i] = rand();
  }
  for (let i = 255; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}

function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const X = ix & 255;
  const Y = iy & 255;
  const a = VALS[PERM[PERM[X] + Y]];
  const b = VALS[PERM[PERM[X + 1] + Y]];
  const c = VALS[PERM[PERM[X] + Y + 1]];
  const d = VALS[PERM[PERM[X + 1] + Y + 1]];
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  let v = 0;
  let amp = 0.52;
  for (let i = 0; i < 3; i++) {
    v += amp * noise2(x, y);
    const nx = x * 1.58 - y * 1.26 + 11.4;
    const ny = x * 1.26 + y * 1.58 + 6.7;
    x = nx;
    y = ny;
    amp *= 0.49;
  }
  return v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function rgbStr(c: RGB, a?: number): string {
  const r = Math.round(Math.max(0, Math.min(255, c[0])));
  const g = Math.round(Math.max(0, Math.min(255, c[1])));
  const b = Math.round(Math.max(0, Math.min(255, c[2])));
  return a === undefined ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}
function clonePal(p: MascotPalette): MascotPalette {
  return {
    ...p,
    bgCenter: [...p.bgCenter],
    bgMid: [...p.bgMid],
    bgEdge: [...p.bgEdge],
    smoke: [...p.smoke],
    midFlame: [...p.midFlame],
    brightFlame: [...p.brightFlame],
    core: [...p.core],
    bloom: [...p.bloom],
    emberHot: [...p.emberHot],
    emberMid: [...p.emberMid],
    emberDark: [...p.emberDark],
    eyeFill: [...p.eyeFill],
    eyeEdge: [...p.eyeEdge],
    cavityCenter: [...p.cavityCenter],
    cavityEdge: [...p.cavityEdge],
    spikeyGlow: [...p.spikeyGlow],
  };
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  stretch: number;
  life: number;
  maxLife: number;
  tier: number;
  bg: boolean;
}

interface Shard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  aspect: number;
  life: number;
  maxLife: number;
}

export interface FlameSkullCanvasProps {
  config: MascotConfig;
  variant?: 'stage' | 'badge' | 'avatar';
  interactive?: boolean;
  flareNonce?: number;
  activeState?: SessionState;
  className?: string;
}

export function FlameSkullCanvas({
  config,
  variant = 'stage',
  interactive = false,
  flareNonce = 0,
  activeState = 'idle',
  className = '',
}: FlameSkullCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef<MascotConfig>(config);
  const stateRef = useRef<SessionState>(activeState);
  const triggerFlareRef = useRef<(() => void) | null>(null);
  const lastFlareNonceRef = useRef(flareNonce);

  configRef.current = config;
  stateRef.current = activeState;

  useEffect(() => {
    if (flareNonce !== lastFlareNonceRef.current) {
      lastFlareNonceRef.current = flareNonce;
      triggerFlareRef.current?.();
    }
  }, [flareNonce]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isStage = variant === 'stage';
    const isAvatar = variant === 'avatar';
    const FIELD_W = isStage ? 224 : isAvatar ? 112 : 160;
    const FIELD_H = isStage ? 256 : isAvatar ? 128 : 182;

    const fireCanvas = document.createElement('canvas');
    fireCanvas.width = FIELD_W;
    fireCanvas.height = FIELD_H;
    const fireCtx = fireCanvas.getContext('2d');
    if (!fireCtx) return;
    const fireImg = fireCtx.createImageData(FIELD_W, FIELD_H);
    const fireData = fireImg.data;

    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = isStage ? 160 : isAvatar ? 80 : 112;
    glowCanvas.height = isStage ? 182 : isAvatar ? 92 : 128;
    const glowCtx = glowCanvas.getContext('2d');

    const curPal = clonePal(resolveMascotPalette(configRef.current));
    const pointer = { x: 0, y: 0, active: false, lastMove: -10 };

    const rig = {
      hx: 0,
      hy: 0,
      vx: 0,
      vy: 0,
      lookX: 0,
      lookY: 0,
      tilt: 0,
      vTilt: 0,
      flare: 0,
      vFlare: 0,
      blinkTimer: 2.4,
      blinkPhase: -1,
      blinkDouble: false,
      energy: 1.0,
      eyeBlend: configRef.current.eyeStyle === 'spikey' ? 1 : 0,
      smoothIntensity: configRef.current.flameOff ? 0.36 : configRef.current.intensity,
      flameOffBlend: configRef.current.flameOff ? 1 : 0,
    };

    const spawnEmber = (randomAge: boolean, isBg: boolean): Ember => {
      const side = (Math.random() - 0.5) * 1.45;
      return {
        x: isBg ? (Math.random() - 0.5) * 4.2 : side * 0.92,
        y: isBg ? lerp(1.3, -2.0, Math.random()) : -0.15 - Math.random() * 0.95,
        vx: (Math.random() - 0.5) * (isBg ? 0.08 : 0.28),
        vy: -(isBg ? 0.12 + Math.random() * 0.16 : 0.42 + Math.random() * 0.65),
        size: isBg ? 0.008 + Math.random() * 0.011 : 0.012 + Math.random() * 0.02,
        stretch: 1.15 + Math.random() * 0.85,
        life: randomAge ? Math.random() : 0,
        maxLife: isBg ? 3.5 + Math.random() * 4.0 : 0.95 + Math.random() * 1.35,
        tier: Math.random(),
        bg: isBg,
      };
    };

    const embers: Ember[] = [];
    if (isStage) {
      for (let i = 0; i < 24; i++) embers.push(spawnEmber(true, false));
      for (let i = 0; i < 16; i++) embers.push(spawnEmber(true, true));
    } else if (!isAvatar) {
      for (let i = 0; i < 10; i++) embers.push(spawnEmber(true, false));
    }

    const shards: Shard[] = [];
    const shardCount = isStage ? 9 : 6;
    for (let i = 0; i < shardCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = 1.02 + Math.random() * 0.52;
      shards.push({
        x: Math.cos(a) * dist,
        y: Math.sin(a) * dist * 0.78 - 0.18,
        vx: (Math.random() - 0.5) * 0.09,
        vy: -(0.12 + Math.random() * 0.2),
        size: 0.028 + Math.random() * 0.04,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 1.3,
        aspect: 0.55 + Math.random() * 0.55,
        life: Math.random(),
        maxLife: 2.0 + Math.random() * 2.2,
      });
    }

    triggerFlareRef.current = () => {
      rig.vFlare += 9.8;
      rig.flare = Math.min(1.4, rig.flare + 0.16);
      if (isStage && !configRef.current.flameOff) {
        for (let i = 0; i < 16; i++) {
          const e = spawnEmber(false, false);
          const a = Math.random() * Math.PI * 2;
          const spd = 0.45 + Math.random() * 0.9;
          e.x = Math.cos(a) * 0.52;
          e.y = Math.sin(a) * 0.36 - 0.22;
          e.vx = Math.cos(a) * spd;
          e.vy = Math.sin(a) * spd - 0.55;
          e.size *= 1.25;
          e.maxLife = 0.8 + Math.random() * 0.65;
          embers.push(e);
        }
        if (embers.length > 64) embers.splice(0, embers.length - 64);
      }
    };

    let viewW = 100;
    let viewH = 100;
    const host = canvas.parentElement ?? canvas;
    const resize = () => {
      const rect = host.getBoundingClientRect();
      const nextW = Math.max(18, Math.min(2048, Math.round(rect.width || host.clientWidth || 100)));
      const nextH = Math.max(18, Math.min(2048, Math.round(rect.height || host.clientHeight || 100)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(nextW * dpr);
      const targetH = Math.round(nextH * dpr);
      viewW = nextW;
      viewH = nextH;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const onMove = (e: PointerEvent) => {
      if (!interactive) return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      pointer.y = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      pointer.active = true;
      pointer.lastMove = t;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    const onClick = (e: MouseEvent) => {
      if (!interactive) return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      pointer.y = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      triggerFlareRef.current?.();
    };
    if (interactive) {
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerleave', onLeave);
      canvas.addEventListener('click', onClick);
    }

    const lerpPalette = (dt: number) => {
      const target = resolveMascotPalette(configRef.current);
      const k = 1 - Math.exp(-8.5 * dt);
      const keys: Array<keyof MascotPalette> = [
        'bgCenter', 'bgMid', 'bgEdge', 'smoke', 'midFlame', 'brightFlame', 'core',
        'bloom', 'emberHot', 'emberMid', 'emberDark', 'eyeFill', 'eyeEdge',
        'cavityCenter', 'cavityEdge', 'spikeyGlow',
      ];
      for (const key of keys) {
        const cur = curPal[key] as RGB;
        const tgt = target[key] as RGB;
        cur[0] += (tgt[0] - cur[0]) * k;
        cur[1] += (tgt[1] - cur[1]) * k;
        cur[2] += (tgt[2] - cur[2]) * k;
      }
    };

    const getBlinkOpenness = () => {
      if (rig.blinkPhase < 0) return 1;
      const p = rig.blinkPhase;
      return p < 0.35 ? 1 - smoothstep(0, 0.35, p) : smoothstep(0.35, 1, p);
    };

    const renderFireField = (time: number) => {
      const w = FIELD_W;
      const h = FIELD_H;
      const offB = rig.flameOffBlend; // 0 = full flame, 1 = small white core only
      const baseInten = lerp(clamp(rig.smoothIntensity, 0.4, 1.65), 0.36, offB);
      const inten = baseInten + rig.flare * (offB > 0.5 ? 0.14 : 0.32);
      const reach = lerp(0.76, 1.24, clamp((inten - 0.4) / 1.25, 0, 1.2));

      const shearX = -rig.vx * (0.45 * (1 - offB * 0.6)) - Math.sin(time * 1.1) * 0.038;
      const tRise = time * (1.28 + inten * 0.72);

      const smk = curPal.smoke;
      const md = curPal.midFlame;
      const br = curPal.brightFlame;
      const cr = curPal.core;

      const xMin = -1.78;
      const xSpan = 3.56;
      const yMin = -2.28;
      const ySpan = 3.52;

      for (let py = 0; py < h; py++) {
        const y = yMin + (py / (h - 1)) * ySpan;
        const up = clamp((0.55 - y) / 2.35, 0, 1.25);
        const upPow = up * up;

        const upPinch = clamp((-y - 0.15) / (2.05 * reach), 0, 1.35);
        const dnPinch = clamp((y - 0.18) / 1.15, 0, 1.0);
        const crownPinch = 1.0 + upPinch * upPinch * lerp(0.9, 1.15, offB) + dnPinch * dnPinch * 0.58;

        const chinGuard = smoothstep(1.38, 0.38, y);
        const noiseAmp = (0.24 + up * 0.52) * (0.7 + 0.36 * inten) * chinGuard * lerp(1, 0.38, offB);

        const waveX =
          Math.sin(y * 2.0 + time * (2.3 + inten * 0.75)) * (0.07 + 0.035 * inten) * upPow * lerp(1, 0.35, offB) +
          shearX * upPow * 1.25;
        const nyBase = y * 1.52 + tRise;
        const dyCore = (y + 0.02) * 0.98;

        for (let px = 0; px < w; px++) {
          const xRaw = xMin + (px / (w - 1)) * xSpan;
          const x = xRaw + waveX;

          const sx = x * crownPinch;
          const r = Math.sqrt(sx * sx + dyCore * dyCore);
          let env = 1.1 - r * 0.89;

          // Asymmetric roaring crest + wings shrink smoothly when flameOffBlend -> 1
          const wingScale = 1 - offB * 0.9;
          const crestScale = lerp(1, 0.32, offB);
          const crestDx = xRaw + 0.06 + shearX * 1.05 - Math.sin(time * 2.65) * 0.08;
          const crestDy = (y + 0.94 * reach) * (0.56 / reach);
          const crest = Math.max(0, 1 - Math.sqrt(crestDx * crestDx * 1.65 + crestDy * crestDy)) * (0.58 * reach * crestScale);

          const rwDx = xRaw - 0.72 + shearX * 0.72 + Math.sin(time * 2.25 + 1.1) * 0.07;
          const rwDy = (y + 0.44 * reach) * (0.72 / reach);
          const rw = Math.max(0, 1 - Math.sqrt(rwDx * rwDx * 2.05 + rwDy * rwDy)) * (0.48 * reach * wingScale);

          const lwDx = xRaw + 0.72 + shearX * 0.72 + Math.sin(time * 2.05 + 2.4) * 0.07;
          const lwDy = (y + 0.28 * reach) * (0.78 / reach);
          const lw = Math.max(0, 1 - Math.sqrt(lwDx * lwDx * 2.1 + lwDy * lwDy)) * (0.44 * reach * wingScale);

          env = Math.max(env, crest + env * 0.28, rw + env * 0.16, lw + env * 0.16);

          if (y > 0.76) {
            const dy = y - 0.76;
            env -= dy * dy * 2.1;
          }

          const idx = (py * w + px) * 4;
          if (env < -0.58) {
            fireData[idx + 3] = 0;
            continue;
          }

          const nx = x * 1.54;
          const warpX = fbm(nx + 3.1, nyBase * 0.9) - 0.48;
          const warpY = fbm(nx - 4.7, nyBase * 0.84 + 9.2) - 0.48;

          const n1 = fbm(nx + warpX * 1.22, nyBase + warpY * 0.88);
          const n2 = fbm(nx * 2.38 - warpY * 0.94 + 7.4, nyBase * 1.94 + time * (1.1 + inten * 0.45));

          const faceDist = Math.sqrt(xRaw * xRaw * 1.06 + (y - 0.12) * (y - 0.12) * 1.48);
          const faceShield = smoothstep(0.32, 0.78, faceDist);

          const field = env + ((n1 - 0.46) * 1.18 + (n2 - 0.48) * 0.68) * noiseAmp * (0.28 + 0.72 * faceShield);

          // Core-only mode raises threshold so ONLY the crisp small white core flame remains!
          const whiteField = field + (1 - faceShield) * 0.14;
          const bWhite = smoothstep(lerp(0.555, 0.50, offB), lerp(0.6, 0.545, offB), whiteField);

          if (offB >= 0.98) {
            if (bWhite <= 0.01) {
              fireData[idx + 3] = 0;
              continue;
            }
            // Pure small white core with ultra-subtle cool crisp rim
            fireData[idx] = 255;
            fireData[idx + 1] = 255;
            fireData[idx + 2] = 255;
            fireData[idx + 3] = Math.round(bWhite * 255);
            continue;
          }

          if (field < 0.08) {
            fireData[idx + 3] = 0;
            continue;
          }

          const flameVis = 1 - offB;
          const aOuter = smoothstep(0.08, 0.145, field) * flameVis;
          const bMid = smoothstep(0.22, 0.265, field);
          const bBright = smoothstep(0.365, 0.41, field);

          const midR = lerp(md[0] * 0.84, md[0] * 1.08, clamp(1 - up * 0.55, 0, 1));
          const midG = lerp(md[1] * 0.84, md[1] * 1.08, clamp(1 - up * 0.55, 0, 1));
          const midB = lerp(md[2] * 0.84, md[2] * 1.08, clamp(1 - up * 0.55, 0, 1));

          let R = smk[0];
          let G = smk[1];
          let B = smk[2];
          let A = aOuter * 0.86;
          R = lerp(R, midR, bMid);
          G = lerp(G, midG, bMid);
          B = lerp(B, midB, bMid);
          A = lerp(A, flameVis, bMid);
          R = lerp(R, br[0], bBright);
          G = lerp(G, br[1], bBright);
          B = lerp(B, br[2], bBright);
          R = lerp(R, cr[0], bWhite);
          G = lerp(G, cr[1], bWhite);
          B = lerp(B, cr[2], bWhite);
          A = Math.max(A, bWhite);

          fireData[idx] = clamp(R, 0, 255);
          fireData[idx + 1] = clamp(G, 0, 255);
          fireData[idx + 2] = clamp(B, 0, 255);
          fireData[idx + 3] = Math.round(clamp(A, 0, 1) * 255);
        }
      }
      fireCtx.putImageData(fireImg, 0, 0);
    };

    const drawEyes = (s: number, open: number) => {
      const flareSquint = 1 - clamp(rig.flare * 0.25, 0, 0.34);
      const ovalAlpha = 1 - rig.eyeBlend;
      const spikeyAlpha = rig.eyeBlend;
      const offB = rig.flameOffBlend;

      if (ovalAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = ovalAlpha;
        const exOff = rig.lookX * s * 0.088;
        const eyOff = rig.lookY * s * 0.052 + s * 0.14;
        const eyeRx = s * 0.068;
        const eyeRy = Math.max(s * 0.014, s * 0.1 * open * flareSquint);
        const sep = s * 0.188;

        for (let side = -1; side <= 1; side += 2) {
          const persp = 1 + side * rig.lookX * 0.12;
          ctx.save();
          ctx.translate(side * sep + exOff, eyOff);
          ctx.rotate(side * -0.04 * (1 - open));
          ctx.beginPath();
          ctx.ellipse(0, 0, eyeRx * persp, eyeRy, 0, 0, Math.PI * 2);
          const eg = ctx.createRadialGradient(0, -eyeRy * 0.12, eyeRx * 0.08, 0, 0, Math.max(eyeRx, eyeRy) * 1.15);
          const fillCol: RGB = [
            lerp(curPal.eyeFill[0], 34, offB),
            lerp(curPal.eyeFill[1], 34, offB),
            lerp(curPal.eyeFill[2], 38, offB),
          ];
          const edgeCol: RGB = [
            lerp(curPal.eyeEdge[0], 84, offB),
            lerp(curPal.eyeEdge[1], 84, offB),
            lerp(curPal.eyeEdge[2], 92, offB),
          ];
          eg.addColorStop(0, rgbStr(fillCol));
          eg.addColorStop(0.75, rgbStr(fillCol, 0.9));
          eg.addColorStop(1, rgbStr(edgeCol));
          ctx.fillStyle = eg;
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      if (spikeyAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = spikeyAlpha;
        const fx = rig.lookX * s * 0.052;
        const fy = rig.lookY * s * 0.04 + s * 0.1;
        ctx.translate(fx, fy);
        const cavityScale = lerp(1, 0.8, offB);
        ctx.scale(cavityScale, cavityScale);

        ctx.beginPath();
        ctx.moveTo(-s * 0.15, -s * 0.34);
        ctx.quadraticCurveTo(0, -s * 0.38, s * 0.18, -s * 0.31);
        ctx.quadraticCurveTo(s * 0.42, -s * 0.17, s * 0.44, s * 0.08);
        ctx.quadraticCurveTo(s * 0.42, s * 0.28, s * 0.18, s * 0.35);
        ctx.quadraticCurveTo(0, s * 0.38, -s * 0.22, s * 0.34);
        ctx.quadraticCurveTo(-s * 0.44, s * 0.25, -s * 0.44, s * 0.04);
        ctx.quadraticCurveTo(-s * 0.42, -s * 0.22, -s * 0.15, -s * 0.34);
        ctx.closePath();

        const cg = ctx.createRadialGradient(0, 0, s * 0.04, 0, s * 0.03, s * 0.48);
        cg.addColorStop(0, rgbStr(curPal.cavityCenter));
        cg.addColorStop(0.72, rgbStr(curPal.cavityEdge));
        cg.addColorStop(1, rgbStr(curPal.cavityEdge, 0.96));
        ctx.fillStyle = cg;
        ctx.fill();

        if (offB < 0.95) {
          ctx.strokeStyle = rgbStr(curPal.brightFlame, 0.28 * (1 - offB));
          ctx.lineWidth = Math.max(1, s * 0.012);
          ctx.stroke();
        }

        const eyeH = Math.max(s * 0.018, s * 0.165 * open * flareSquint);
        const exS = rig.lookX * s * 0.055;
        const eyS = rig.lookY * s * 0.03 + s * 0.03;

        const eyes = [
          { x: -s * 0.16 + exS, y: eyS, w: s * (0.102 - rig.lookX * 0.022), h: eyeH * (0.96 - rig.lookX * 0.06), rot: -0.04 },
          { x: s * 0.16 + exS, y: eyS, w: s * (0.102 + rig.lookX * 0.022), h: eyeH * (0.96 + rig.lookX * 0.06), rot: 0.04 },
        ];
        for (const e of eyes) {
          ctx.save();
          ctx.translate(e.x, e.y);
          ctx.rotate(e.rot);
          if (offB < 0.92) {
            const eg = ctx.createRadialGradient(0, 0, e.w * 0.2, 0, 0, Math.max(e.w, e.h) * 1.9);
            eg.addColorStop(0, rgbStr(curPal.spikeyGlow, clamp(0.55 * rig.energy * (1 - offB), 0, 0.85)));
            eg.addColorStop(1, rgbStr(curPal.spikeyGlow, 0));
            ctx.fillStyle = eg;
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(e.w, e.h) * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.beginPath();
          ctx.moveTo(-e.w, e.h * 0.54);
          ctx.bezierCurveTo(-e.w * 1.06, -e.h * 0.28, -e.w * 0.56, -e.h * 0.96, 0, -e.h * 0.94);
          ctx.bezierCurveTo(e.w * 0.56, -e.h * 0.96, e.w * 1.06, -e.h * 0.28, e.w, e.h * 0.54);
          ctx.quadraticCurveTo(0, e.h * 0.78, -e.w, e.h * 0.54);
          ctx.closePath();
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
    };

    const drawScene = (time: number) => {
      const cx = viewW * 0.5;
      const offB = rig.flameOffBlend;
      const s = isStage
        ? Math.min(viewW * 0.33, viewH * 0.32)
        : isAvatar
          ? Math.min(viewW, viewH) * 0.315
          : Math.min(viewW, viewH) * 0.315;
      const cy = isStage ? viewH * 0.58 : viewH * 0.67;

      ctx.clearRect(0, 0, viewW, viewH);

      if (isStage) {
        const bgGrad = ctx.createRadialGradient(
          cx + rig.hx * s * 0.65,
          cy - s * 0.14 + rig.hy * s * 0.45,
          s * 0.12,
          cx,
          cy + s * 0.05,
          Math.max(viewW, viewH) * 0.78,
        );
        const boost = clamp(rig.energy * 0.95, 0.7, 1.42);
        const darkCore: RGB = [26, 26, 30];
        const darkMid: RGB = [13, 13, 15];
        const c0: RGB = [
          lerp(curPal.bgCenter[0] * boost, darkCore[0], offB),
          lerp(curPal.bgCenter[1] * boost, darkCore[1], offB),
          lerp(curPal.bgCenter[2] * boost, darkCore[2], offB),
        ];
        const c1: RGB = [
          lerp(curPal.bgMid[0] * boost, darkMid[0], offB),
          lerp(curPal.bgMid[1] * boost, darkMid[1], offB),
          lerp(curPal.bgMid[2] * boost, darkMid[2], offB),
        ];
        const c2: RGB = [
          lerp(curPal.bgEdge[0], 6, offB),
          lerp(curPal.bgEdge[1], 6, offB),
          lerp(curPal.bgEdge[2], 7, offB),
        ];
        bgGrad.addColorStop(0, rgbStr(c0));
        bgGrad.addColorStop(0.45, rgbStr(c1));
        bgGrad.addColorStop(0.86, rgbStr(c2));
        bgGrad.addColorStop(1, '#020203');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, viewW, viewH);

        // Background dust motes fade out when Flame Off
        if (offB < 0.95) {
          for (const e of embers) {
            if (!e.bg) continue;
            const fade = Math.sin(clamp(e.life, 0, 1) * Math.PI) * (1 - offB);
            if (fade <= 0.02) continue;
            ctx.fillStyle = rgbStr(curPal.emberMid, fade * 0.28);
            ctx.beginPath();
            ctx.arc(cx + e.x * s, cy + e.y * s, Math.max(0.8, e.size * s), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Hover floor glow pool
        const hoverPool = clamp(1 - rig.hy * 1.4, 0.65, 1.25);
        ctx.save();
        ctx.translate(cx + rig.hx * s * 0.75, cy + s * 0.92);
        ctx.scale(1, 0.2);
        const poolGrad = ctx.createRadialGradient(0, 0, s * 0.05, 0, 0, s * 0.85 * hoverPool);
        const poolTint: RGB = [
          lerp(curPal.bloom[0], 235, offB),
          lerp(curPal.bloom[1], 235, offB),
          lerp(curPal.bloom[2], 240, offB),
        ];
        poolGrad.addColorStop(0, rgbStr(poolTint, clamp(lerp(0.24, 0.1, offB) * rig.energy, 0.05, 0.42)));
        poolGrad.addColorStop(0.55, rgbStr(curPal.midFlame, clamp(0.08 * rig.energy * (1 - offB), 0, 0.16)));
        poolGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = poolGrad;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.85 * hoverPool, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      renderFireField(time);

      const headX = cx + rig.hx * s * (isStage ? 0.92 : 0.16);
      const headY = cy - s * (isStage ? 0.08 : 0.02) + rig.hy * s * (isStage ? 1.04 : 0.22);

      if (offB < 0.96) {
        const glowRadius = isStage ? s * 1.65 : Math.min(viewW, viewH) * 0.48;
        const glowAlpha = isStage ? 0.44 : isAvatar ? 0.34 : 0.42;
        const wideGlow = ctx.createRadialGradient(
          headX,
          headY - s * 0.1,
          s * 0.08,
          headX,
          headY - s * 0.1,
          glowRadius,
        );
        wideGlow.addColorStop(0, rgbStr(curPal.bloom, clamp(glowAlpha * rig.energy * (1 - offB), 0, 0.7)));
        wideGlow.addColorStop(0.45, rgbStr(curPal.midFlame, clamp(glowAlpha * 0.5 * rig.energy * (1 - offB), 0, 0.4)));
        wideGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = wideGlow;
        ctx.fillRect(0, 0, viewW, viewH);
      }

      if (rig.eyeBlend > 0.02 && offB < 0.92 && !isAvatar) {
        ctx.save();
        ctx.translate(headX, headY);
        ctx.rotate(rig.tilt * 0.65);
        for (const p of shards) {
          const fade = Math.sin(clamp(p.life, 0, 1) * Math.PI) * rig.eyeBlend * (1 - offB);
          if (fade <= 0.02) continue;
          const sz = p.size * s * (0.7 + 0.45 * fade);
          ctx.save();
          ctx.translate(p.x * s, p.y * s);
          ctx.rotate(p.rot);
          ctx.beginPath();
          ctx.moveTo(0, -sz);
          ctx.lineTo(sz * p.aspect, sz * 0.72);
          ctx.lineTo(-sz * 0.85, sz * 0.44);
          ctx.closePath();
          ctx.fillStyle = rgbStr(curPal.emberHot, fade * 0.92);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.translate(headX, headY);
      ctx.rotate(rig.tilt);

      const coreScale = lerp(1, 0.86, offB);
      const drawW = s * 2.4 * coreScale;
      const drawH = drawW * (FIELD_H / FIELD_W);
      const ox = -drawW * 0.5;
      const oy = -drawH * ((0 - -2.28) / 3.52);

      // Foreground organic embers (suppressed when Flame Off)
      if (offB < 0.94 && !isAvatar) {
        for (const e of embers) {
          if (e.bg) continue;
          const fade = Math.sin(clamp(e.life, 0, 1) * Math.PI) * (1 - offB);
          if (fade <= 0.02) continue;
          const pr = e.size * s * (0.55 + 0.6 * fade);
          ctx.save();
          ctx.translate(e.x * s, e.y * s);
          ctx.rotate(Math.atan2(e.vy, e.vx) + Math.PI * 0.5);
          ctx.beginPath();
          ctx.ellipse(0, 0, pr * 0.78, pr * e.stretch, 0, 0, Math.PI * 2);
          if (e.tier < 0.32) ctx.fillStyle = rgbStr(curPal.emberHot, fade * 0.92);
          else if (e.tier < 0.76) ctx.fillStyle = rgbStr(curPal.emberMid, fade * 0.86);
          else ctx.fillStyle = rgbStr(curPal.emberDark, fade * 0.74);
          ctx.fill();
          ctx.restore();
        }
      }

      // Soft optical bloom pass
      if (glowCtx && offB < 0.95) {
        glowCtx.clearRect(0, 0, glowCanvas.width, glowCanvas.height);
        glowCtx.filter = isStage ? 'blur(9px)' : isAvatar ? 'blur(4px)' : 'blur(6px)';
        glowCtx.drawImage(fireCanvas, 0, 0, glowCanvas.width, glowCanvas.height);
        glowCtx.filter = 'none';
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = clamp(0.3 * rig.energy * (1 - offB), 0, 0.52);
        ctx.drawImage(glowCanvas, ox, oy, drawW, drawH);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(fireCanvas, ox, oy, drawW, drawH);

      drawEyes(s * coreScale, getBlinkOpenness());

      ctx.restore();
    };

    const update = (dt: number, time: number) => {
      const cfg = configRef.current;
      const busyBoost = stateRef.current === 'acting' || stateRef.current === 'thinking' ? 0.28 : 0;
      lerpPalette(dt);
      rig.flameOffBlend = lerp(rig.flameOffBlend, cfg.flameOff ? 1 : 0, 1 - Math.exp(-8 * dt));
      const targetInten = cfg.flameOff ? 0.36 : clamp(cfg.intensity + busyBoost, 0.4, 1.6);
      rig.smoothIntensity = lerp(rig.smoothIntensity, targetInten, 1 - Math.exp(-7 * dt));
      const si = rig.smoothIntensity;

      rig.eyeBlend = lerp(rig.eyeBlend, cfg.eyeStyle === 'spikey' ? 1 : 0, 1 - Math.exp(-10 * dt));

      const idleMix = smoothstep(2.0, 4.0, time - pointer.lastMove);
      const autoX = Math.sin(time * 0.45) * 0.32 + Math.sin(time * 1.1) * 0.1;
      const autoY = Math.cos(time * 0.38) * 0.15;

      const tlx = lerp(pointer.x, autoX, pointer.active ? idleMix * 0.8 : 1);
      const tly = lerp(pointer.y, autoY, pointer.active ? idleMix * 0.8 : 1);
      rig.lookX = lerp(rig.lookX, clamp(tlx, -1, 1), 1 - Math.exp(-5.6 * dt));
      rig.lookY = lerp(rig.lookY, clamp(tly, -1, 1), 1 - Math.exp(-5.6 * dt));

      const hoverY = Math.sin(time * 1.8) * 0.048 + Math.sin(time * 3.05) * 0.014;
      const hoverX = Math.sin(time * 0.9) * 0.022;

      const tx = rig.lookX * 0.078 + hoverX;
      const ty = rig.lookY * 0.045 + hoverY;
      rig.vx += ((tx - rig.hx) * 26 - rig.vx * 7.6) * dt;
      rig.vy += ((ty - rig.hy) * 26 - rig.vy * 7.6) * dt;
      rig.hx += rig.vx * dt;
      rig.hy += rig.vy * dt;

      const targetTilt = clamp(rig.lookX * 0.08 - rig.vx * 0.22 + Math.sin(time * 0.75) * 0.022, -0.15, 0.15);
      rig.vTilt += ((targetTilt - rig.tilt) * 28 - rig.vTilt * 8.2) * dt;
      rig.tilt += rig.vTilt * dt;

      rig.vFlare += (-rig.flare * 32 - rig.vFlare * 6.6) * dt;
      rig.flare = clamp(rig.flare + rig.vFlare * dt, 0, 1.4);

      const flicker =
        0.5 +
        0.24 * (noise2(time * (4.4 + si * 1.5), 1.3) * 2 - 1) +
        0.16 * (noise2(time * (9.8 + si * 2.8), 4.7) * 2 - 1) +
        0.1 * Math.sin(time * 3.7);
      rig.energy = clamp(0.78 + si * 0.22 + flicker * 0.2 * si + rig.flare * 0.52, 0.62, 1.9);

      if (rig.blinkPhase < 0) {
        rig.blinkTimer -= dt;
        if (rig.blinkTimer <= 0) {
          rig.blinkPhase = 0;
          rig.blinkDouble = Math.random() < 0.22;
        }
      } else {
        rig.blinkPhase += dt * 3.2;
        if (rig.blinkPhase >= 1) {
          if (rig.blinkDouble) {
            rig.blinkDouble = false;
            rig.blinkPhase = -1;
            rig.blinkTimer = 0.14;
          } else {
            rig.blinkPhase = -1;
            rig.blinkTimer = 2.6 + Math.random() * 3.5;
          }
        }
      }

      if (embers.length > 0) {
        const speedMult = 0.65 + si * 0.45 + rig.flare * 0.4;
        const targetEmbers = isStage ? Math.round(12 + si * 14) : 6;
        const fgCount = embers.filter((e) => !e.bg).length;
        for (let i = embers.length - 1; i >= 0; i--) {
          const e = embers[i];
          e.life += dt / e.maxLife;
          const sway = (noise2(e.x * 2.2 + time * 0.8, e.y * 2.2 - time * 1.15) - 0.5) * (e.bg ? 0.35 : 1.55);
          e.vx += (sway - (e.bg ? 0 : rig.vx * 0.3)) * dt;
          e.vx *= Math.exp(-1.5 * dt);
          if (!e.bg) e.vy -= 0.16 * dt * speedMult;
          e.x += e.vx * dt;
          e.y += e.vy * dt * (e.bg ? 1 : 0.7 + si * 0.32);
          if (e.life >= 1 || e.y < -2.15) {
            if (e.bg) embers[i] = spawnEmber(false, true);
            else if (fgCount <= targetEmbers) embers[i] = spawnEmber(false, false);
            else embers.splice(i, 1);
          }
        }
      }

      for (let i = 0; i < shards.length; i++) {
        const p = shards[i];
        p.life += dt / p.maxLife;
        p.x += (p.vx - rig.vx * 0.18) * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;
        if (p.life >= 1) {
          const a = Math.random() * Math.PI * 2;
          const dist = 1.02 + Math.random() * 0.5;
          p.x = Math.cos(a) * dist;
          p.y = Math.sin(a) * dist * 0.78 - 0.18;
          p.vx = (Math.random() - 0.5) * 0.09;
          p.vy = -(0.12 + Math.random() * 0.2);
          p.life = 0;
          p.maxLife = 2.0 + Math.random() * 2.2;
        }
      }
    };

    let rafId = 0;
    let t = 0;
    let lastTs = performance.now();

    const frame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const cfg = configRef.current;
      if (!cfg.paused) {
        t += dt;
        update(dt, t);
      } else {
        lerpPalette(dt);
        rig.flameOffBlend = lerp(rig.flameOffBlend, cfg.flameOff ? 1 : 0, 1 - Math.exp(-8 * dt));
        rig.smoothIntensity = lerp(rig.smoothIntensity, cfg.flameOff ? 0.36 : cfg.intensity, 1 - Math.exp(-7 * dt));
        rig.eyeBlend = lerp(rig.eyeBlend, cfg.eyeStyle === 'spikey' ? 1 : 0, 1 - Math.exp(-10 * dt));
      }
      drawScene(t);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (interactive) {
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerleave', onLeave);
        canvas.removeEventListener('click', onClick);
      }
    };
  }, [variant, interactive]);

  return (
    <canvas
      ref={canvasRef}
      className={`sd-mascot-canvas ${className}`.trim()}
      aria-label="SpaceDive Flame Skull mascot"
    />
  );
}
