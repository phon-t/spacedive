import { desktopCapturer, screen } from 'electron';
import { MODEL_SPEED_PROFILES } from '../shared/defaults';
import type { CaptureFrame, DisplayInfo, ModelSpeed } from '../shared/types';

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

/**
 * Captures the active display strictly in memory (never written to disk).
 * Automatically scales capture width & JPEG quality according to ModelSpeed.
 */
export async function captureScreenFrame(opts: {
  displayId?: string;
  modelSpeed: ModelSpeed;
}): Promise<CaptureFrame> {
  const display = resolveDisplay(opts.displayId);
  const profile = MODEL_SPEED_PROFILES[opts.modelSpeed];

  const aspect = display.height > 0 ? display.width / display.height : 16 / 9;
  const targetWidth = Math.min(display.width * display.scaleFactor, profile.maxCaptureWidth);
  const targetHeight = Math.round(targetWidth / aspect);

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: targetWidth, height: targetHeight },
    fetchWindowIcons: false,
  });

  const source =
    sources.find((s) => s.display_id === display.id) ??
    sources[0];

  if (!source) {
    throw new Error('No screen capture source available. Check Screen Recording permissions.');
  }

  const jpeg = source.thumbnail.toJPEG(profile.jpegQuality);
  const size = source.thumbnail.getSize();

  return {
    base64: jpeg.toString('base64'),
    mimeType: 'image/jpeg',
    width: size.width,
    height: size.height,
    displayId: display.id,
    capturedAt: Date.now(),
  };
}
