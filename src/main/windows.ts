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

export function createHudWindow(excludeFromCapture: boolean): BrowserWindow {
  const primary = screen.getPrimaryDisplay().workArea;
  const width = 480;
  const height = 64;

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1,
    minHeight: 1,
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: primary.y + 12,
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
  if (win.isDestroyed()) return;
  const clampedH = Math.max(56, Math.min(520, Math.round(heightPx)));
  const b = win.getBounds();
  if (Math.abs(b.height - clampedH) <= 1) return;
  // On Windows/Electron, non-resizable transparent windows can keep stale hit-test
  // bounds when using setSize(); setBounds with explicit minHeight=1 + temporary
  // resizable toggle guarantees the OS hit-test region shrinks back cleanly.
  win.setMinimumSize(1, 1);
  win.setResizable(true);
  win.setBounds({ x: b.x, y: b.y, width: b.width, height: clampedH }, false);
  win.setResizable(false);
}
