import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';

function getPreloadPath(): string {
  return join(__dirname, 'preload.js');
}

function getRendererEntry(file: string): string {
  return join(__dirname, '../../dist-renderer', file);
}

export function createHudWindow(excludeFromCapture: boolean): BrowserWindow {
  const primary = screen.getPrimaryDisplay().workArea;
  const width = 472;
  const height = 62;

  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: primary.y + 14,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: false,
    hasShadow: false,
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
    autoHideMenuBar: true,
    backgroundColor: '#07090d',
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
  if (win.isDestroyed()) return;
  const [currentW] = win.getSize();
  const clampedH = Math.max(64, Math.min(480, Math.round(heightPx)));
  const [, currentH] = win.getSize();
  if (Math.abs(currentH - clampedH) > 2) {
    win.setSize(currentW, clampedH, false);
  }
}
