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

export function moveHudWindowBy(win: BrowserWindow, dx: number, dy: number): { x: number; y: number } {
  const b = win.getBounds();
  const next = clampHudPosition(b.x + dx, b.y + dy, b.width, b.height);
  win.setBounds({ x: next.x, y: next.y, width: b.width, height: b.height }, false);
  return next;
}

export function resetHudWindowPosition(win: BrowserWindow): { x: number; y: number } {
  const b = win.getBounds();
  const def = getDefaultHudPosition(b.width);
  win.setBounds({ x: def.x, y: def.y, width: b.width, height: b.height }, false);
  return def;
}

export function createHudWindow(
  excludeFromCapture: boolean,
  savedPos?: { x: number; y: number },
): BrowserWindow {
  const width = 480;
  const height = 64;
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
  const clampedH = Math.max(56, Math.min(520, Math.round(heightPx)));
  const b = win.getBounds();
  // Ignore tiny 1–3px layout oscillations that cause visible HUD jitter.
  if (Math.abs(b.height - clampedH) <= 3) return;
  if (process.platform === 'linux') {
    // On X11/XFCE software-rendered desktops, toggling setResizable on every ResizeObserver
    // tick causes frame flicker and occasional compositor instability.
    win.setMinimumSize(1, 1);
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: clampedH }, false);
    return;
  }
  // On Windows/macOS, non-resizable transparent windows can keep stale hit-test
  // bounds when using setSize(); setBounds with temporary resizable toggle shrinks cleanly.
  win.setMinimumSize(1, 1);
  win.setResizable(true);
  win.setBounds({ x: b.x, y: b.y, width: b.width, height: clampedH }, false);
  win.setResizable(false);
}
