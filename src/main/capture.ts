import { desktopCapturer, nativeImage, screen } from 'electron';
import { MODEL_SPEED_PROFILES } from '../shared/defaults';
import type { CaptureFrame, DisplayInfo, ModelSpeed } from '../shared/types';
import {
  overlayClickMarkerBGRA,
  overlayCoordinateGridBGRA,
  overlayDragMarkerBGRA,
  type ZoomRegion1000,
} from './agent/grounding';
import { computeBitmapDelta, type RawBitmapFrame } from './agent/visual-proof';

const lastBitmapByDisplay = new Map<string, RawBitmapFrame>();

function resolvePhysicalBounds(d: Electron.Display): { x: number; y: number; width: number; height: number } {
  const scale = d.scaleFactor || 1;
  try {
    if (process.platform === 'win32' && typeof screen.dipToScreenRect === 'function') {
      const rect = screen.dipToScreenRect(null, d.bounds);
      if (rect && rect.width > 0 && rect.height > 0) {
        return {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }
    }
  } catch {
    // Fall back to scaleFactor calculation below
  }
  return {
    x: Math.round(d.bounds.x * scale),
    y: Math.round(d.bounds.y * scale),
    width: Math.round(d.bounds.width * scale),
    height: Math.round(d.bounds.height * scale),
  };
}

export function listDisplays(): DisplayInfo[] {
  const primaryId = String(screen.getPrimaryDisplay().id);
  return screen.getAllDisplays().map((d, idx) => ({
    id: String(d.id),
    label: d.label || `Display ${idx + 1}${String(d.id) === primaryId ? ' (Primary)' : ''}`,
    width: d.bounds.width,
    height: d.bounds.height,
    scaleFactor: d.scaleFactor || 1,
    isPrimary: String(d.id) === primaryId,
    bounds: { ...d.bounds },
    physicalBounds: resolvePhysicalBounds(d),
  }));
}

export function resolveDisplay(preferredDisplayId?: string): DisplayInfo {
  const all = listDisplays();
  if (preferredDisplayId) {
    const found = all.find((d) => d.id === preferredDisplayId);
    if (found) return found;
  }
  return all.find((d) => d.isPrimary) ?? all[0];
}

async function captureDisplaySource(
  display: DisplayInfo,
  preferredDisplayId: string | undefined,
  targetWidth: number,
  targetHeight: number,
): Promise<Electron.DesktopCapturerSource> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: targetWidth, height: targetHeight },
    fetchWindowIcons: false,
  });

  if (sources.length === 0) {
    throw new Error('No screen capture source available. Check Screen Recording permissions.');
  }

  let source = sources.find((s) => s.display_id === display.id);
  if (!source) {
    if (sources.length === 1 && !preferredDisplayId) {
      source = sources[0];
    } else {
      throw new Error(
        `Could not match capture source for display "${display.label}". Re-select your target display in Settings → System & Privacy.`,
      );
    }
  }
  return source;
}

/**
 * Captures the target display strictly in memory (never written to disk).
 * Fails fast instead of silently capturing a different monitor (prevents wrong-screen clicks!)
 * and checks for empty 0×0 frames caused by denied Screen Recording permissions.
 */
export async function captureScreenFrame(opts: {
  displayId?: string;
  modelSpeed: ModelSpeed;
  markPoint?: { x: number; y: number };
  dragLine?: { x1: number; y1: number; x2: number; y2: number };
  withHidden?: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<CaptureFrame> {
  const display = resolveDisplay(opts.displayId);
  const profile = MODEL_SPEED_PROFILES[opts.modelSpeed];

  const aspect = display.height > 0 ? display.width / display.height : 16 / 9;
  const targetWidth = Math.round(Math.min(display.width * display.scaleFactor, profile.maxCaptureWidth));
  const targetHeight = Math.round(targetWidth / aspect);

  const runCap = () => captureDisplaySource(display, opts.displayId, targetWidth, targetHeight);
  const source = opts.withHidden ? await opts.withHidden(runCap) : await runCap();
  const size = source.thumbnail.getSize();
  if (size.width === 0 || size.height === 0) {
    throw new Error(
      'Screen capture returned an empty image (0×0). Grant Screen Recording permission in System Settings.',
    );
  }

  let img = source.thumbnail;
  const raw = Buffer.from(img.toBitmap());
  const curBitmap: RawBitmapFrame = { width: size.width, height: size.height, bgra: raw };
  const prevBitmap = lastBitmapByDisplay.get(display.id);
  const delta = prevBitmap ? computeBitmapDelta(prevBitmap, curBitmap) : undefined;
  lastBitmapByDisplay.set(display.id, {
    width: size.width,
    height: size.height,
    bgra: Uint8Array.from(raw),
  });

  if (opts.dragLine) {
    overlayDragMarkerBGRA(
      raw,
      size.width,
      size.height,
      opts.dragLine.x1,
      opts.dragLine.y1,
      opts.dragLine.x2,
      opts.dragLine.y2,
    );
    img = nativeImage.createFromBitmap(raw, { width: size.width, height: size.height });
  } else if (opts.markPoint) {
    overlayClickMarkerBGRA(raw, size.width, size.height, opts.markPoint.x, opts.markPoint.y);
    img = nativeImage.createFromBitmap(raw, { width: size.width, height: size.height });
  }

  const jpeg = img.toJPEG(profile.jpegQuality);

  return {
    base64: jpeg.toString('base64'),
    mimeType: 'image/jpeg',
    width: size.width,
    height: size.height,
    displayId: display.id,
    capturedAt: Date.now(),
    delta,
  };
}

/**
 * Captures a high-resolution zoomed crop of the given 0..1000 screen region,
 * upscales it crisply, and overlays labeled FULL-SCREEN 0..1000 coordinate ticks
 * so vision models can pinpoint small icons, checkboxes, and menu items accurately.
 */
export async function captureZoomRegion(opts: {
  displayId?: string;
  region: ZoomRegion1000;
  withHidden?: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<CaptureFrame> {
  const display = resolveDisplay(opts.displayId);
  const physW = Math.round(display.physicalBounds?.width ?? display.width * display.scaleFactor);
  const physH = Math.round(display.physicalBounds?.height ?? display.height * display.scaleFactor);
  const capW = Math.max(640, Math.min(2560, physW));
  const capH = Math.max(360, Math.round((capW * physH) / Math.max(1, physW)));

  const runCap = () => captureDisplaySource(display, opts.displayId, capW, capH);
  const source = opts.withHidden ? await opts.withHidden(runCap) : await runCap();
  const size = source.thumbnail.getSize();
  if (size.width === 0 || size.height === 0) {
    throw new Error('Screen capture returned an empty image (0×0).');
  }

  const x = Math.max(0, Math.min(size.width - 2, Math.floor((opts.region.x1 / 1000) * size.width)));
  const y = Math.max(0, Math.min(size.height - 2, Math.floor((opts.region.y1 / 1000) * size.height)));
  const w = Math.max(2, Math.min(size.width - x, Math.ceil(((opts.region.x2 - opts.region.x1) / 1000) * size.width)));
  const h = Math.max(2, Math.min(size.height - y, Math.ceil(((opts.region.y2 - opts.region.y1) / 1000) * size.height)));

  let cropped = source.thumbnail.crop({ x, y, width: w, height: h });
  const maxDim = Math.max(w, h);
  if (maxDim < 760) {
    const zoomScale = Math.min(3, 960 / maxDim);
    cropped = cropped.resize({
      width: Math.round(w * zoomScale),
      height: Math.round(h * zoomScale),
      quality: 'good',
    });
  }

  const cSize = cropped.getSize();
  const raw = Buffer.from(cropped.toBitmap());
  overlayCoordinateGridBGRA(raw, cSize.width, cSize.height, opts.region);
  const annotated = nativeImage.createFromBitmap(raw, { width: cSize.width, height: cSize.height });
  const jpeg = annotated.toJPEG(92);

  return {
    base64: jpeg.toString('base64'),
    mimeType: 'image/jpeg',
    width: cSize.width,
    height: cSize.height,
    displayId: display.id,
    capturedAt: Date.now(),
  };
}
