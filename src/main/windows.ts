import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { createAppIcon } from './tray-icon';

function getPreloadPath(): string {
  return join(__dirname, 'preload.js');
}

function getRendererEntry(file: string): string {
  return join(__dirname, '../../dist-renderer', file);
}

export function supportsPointerForwarding(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

export function clampHudPosition(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const displays = screen.getAllDisplays();
  if (displays.length === 0) return { x: Math.round(x), y: Math.round(y) };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of displays) {
    const wa = d.workArea;
    if (wa.x < minX) minX = wa.x;
    if (wa.y < minY) minY = wa.y;
    if (wa.x + wa.width > maxX) maxX = wa.x + wa.width;
    if (wa.y + wa.height > maxY) maxY = wa.y + wa.height;
  }
  const safeX = Math.max(minX - Math.round(width * 0.35), Math.min(maxX - Math.round(width * 0.65), Math.round(x)));
  const safeY = Math.max(minY, Math.min(maxY - Math.min(height, 64), Math.round(y)));
  return { x: safeX, y: safeY };
}

export function getDefaultHudPosition(width: number): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: primary.y + 12,
  };
}

export function computeAnchoredHudPosition(
  cursor: { x: number; y: number },
  grabOffset: { x: number; y: number },
  size: { width: number; height: number },
): { x: number; y: number } {
  return clampHudPosition(
    cursor.x - grabOffset.x,
    cursor.y - grabOffset.y,
    size.width,
    size.height,
  );
}

/**
 * Native-grade cursor-anchored HUD drag tracker.
 * Reads Electron's DIP cursor position directly at ~120Hz (8ms) and calls win.setPosition()
 * instead of incremental renderer dx/dy + async invoke + setBounds(). Eliminates:
 * - IPC queue lag & rubber-banding on high-polling mice
 * - Windows fractional-DPI setBounds() 1px size-creep
 * - Pointer-escape stalls when moving fast outside the narrow 40px HUD window
 */
export class HudDragTracker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private grabOffset: { x: number; y: number } | null = null;
  private size: { width: number; height: number } = { width: 480, height: 64 };
  private lastPos: { x: number; y: number } | null = null;
  private activeWin: BrowserWindow | null = null;

  get isDragging(): boolean {
    return this.timer !== null;
  }

  start(win: BrowserWindow, grabOffsetX?: number, grabOffsetY?: number): void {
    this.stop(false);
    if (!win || win.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const b = win.getBounds();
    this.activeWin = win;
    this.size = { width: b.width, height: b.height };
    const useExactClientOffset =
      typeof grabOffsetX === 'number' &&
      typeof grabOffsetY === 'number' &&
      Number.isFinite(grabOffsetX) &&
      Number.isFinite(grabOffsetY) &&
      grabOffsetX >= 0 &&
      grabOffsetX <= b.width &&
      grabOffsetY >= 0 &&
      grabOffsetY <= b.height;
    this.grabOffset = useExactClientOffset
      ? { x: Math.round(grabOffsetX), y: Math.round(grabOffsetY) }
      : { x: cursor.x - b.x, y: cursor.y - b.y };
    this.lastPos = { x: b.x, y: b.y };
    // Never allow click-through forwarding to steal focus mid-drag.
    win.setIgnoreMouseEvents(false);
    // Snap immediately on frame 0 so the HUD never slips behind the grab point.
    this.tick();

    this.timer = setInterval(() => {
      this.tick();
    }, 8);
  }

  private tick(): void {
    const win = this.activeWin;
    if (!win || win.isDestroyed() || !this.grabOffset) {
      this.stop(false);
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const next = computeAnchoredHudPosition(cursor, this.grabOffset, this.size);
    if (this.lastPos && next.x === this.lastPos.x && next.y === this.lastPos.y) {
      return;
    }
    this.lastPos = next;
    // setPosition moves (x, y) only — never mutates width/height or triggers Windows DPI setBounds drift.
    win.setPosition(next.x, next.y, false);
  }

  stop(syncFinal = true): { x: number; y: number } | null {
    if (syncFinal && this.timer) {
      this.tick();
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const finalPos = this.lastPos ? { ...this.lastPos } : null;
    this.grabOffset = null;
    this.activeWin = null;
    return finalPos;
  }
}

export function moveHudWindowBy(win: BrowserWindow, dx: number, dy: number): { x: number; y: number } {
  const b = win.getBounds();
  const next = clampHudPosition(b.x + dx, b.y + dy, b.width, b.height);
  win.setPosition(next.x, next.y, false);
  return next;
}

export function resetHudWindowPosition(win: BrowserWindow): { x: number; y: number } {
  const b = win.getBounds();
  const def = getDefaultHudPosition(b.width);
  win.setPosition(def.x, def.y, false);
  return def;
}

export function createHudWindow(
  excludeFromCapture: boolean,
  savedPos?: { x: number; y: number },
): BrowserWindow {
  const width = 480;
  // Fit full Fire Mascot (84px) + whisper pill & expand chevron (~36px) + safe padding from frame 0
  // so OS mouse clicks on the mascot or chevron are NEVER clipped by a 64px initial window!
  const height = 148;
  const def = getDefaultHudPosition(width);
  const pos =
    savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)
      ? clampHudPosition(savedPos.x, savedPos.y, width, height)
      : def;

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1,
    minHeight: 1,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    hasShadow: false,
    title: 'SpaceDive',
    icon: createAppIcon(),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (excludeFromCapture) {
    win.setContentProtection(true);
  }
  // HUD MUST always sit above the fullscreen overlay window ('floating').
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void win.loadFile(getRendererEntry('index.html'));
  return win;
}

export function createOverlayWindow(excludeFromCapture: boolean, preferredDisplayId?: string): BrowserWindow {
  const target = getTargetBounds(preferredDisplayId);

  const win = new BrowserWindow({
    x: target.x,
    y: target.y,
    width: target.width,
    height: target.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (excludeFromCapture) {
    win.setContentProtection(true);
  }
  // Click-through overlay sitting BELOW hudWin ('screen-saver').
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void win.loadFile(getRendererEntry('overlay.html'));
  return win;
}

export function getTargetBounds(preferredDisplayId?: string) {
  const all = screen.getAllDisplays();
  const target =
    (preferredDisplayId ? all.find((d) => String(d.id) === preferredDisplayId) : undefined) ??
    screen.getPrimaryDisplay();
  return target.bounds;
}

export function syncOverlayBounds(win: BrowserWindow | null, preferredDisplayId?: string): void {
  if (!win || win.isDestroyed()) return;
  const b = getTargetBounds(preferredDisplayId);
  win.setBounds(b, false);
}

export function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 760,
    minHeight: 540,
    title: 'SpaceDive Settings',
    icon: createAppIcon(),
    autoHideMenuBar: true,
    backgroundColor: '#141415',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void win.loadFile(getRendererEntry('settings.html'));
  return win;
}

export function resizeHudHeight(win: BrowserWindow, heightPx: number): void {
  if (!win || win.isDestroyed()) return;
  const clampedH = Math.max(108, Math.min(560, Math.round(heightPx)));
  const b = win.getBounds();
  // Ignore small layout oscillations so status text updates never trigger DWM window repaints.
  if (Math.abs(b.height - clampedH) <= 6) return;
  // Never toggle setResizable(true/false) on Windows — mutating WS_THICKFRAME forces a full
  // non-client area DWM redraw and visible HUD blinking. setBounds() works cleanly on its own.
  win.setBounds({ x: b.x, y: b.y, width: b.width, height: clampedH }, false);
}
