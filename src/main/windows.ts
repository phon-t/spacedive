import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';

export interface WindowBundle {
  hud: BrowserWindow;
  overlay: BrowserWindow;
  settings: BrowserWindow | null;
}

function getPreloadPath(): string {
  return join(__dirname, 'preload.js');
}

function getRendererEntry(file: string): string {
  return join(__dirname, '../../dist-renderer', file);
}

export function createHudWindow(excludeFromCapture: boolean): BrowserWindow {
  const primary = screen.getPrimaryDisplay().workArea;
  const width = 460;
  const height = 76;

  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: primary.y + 18,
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
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void win.loadFile(getRendererEntry('index.html'));
  return win;
}

export function createOverlayWindow(excludeFromCapture: boolean): BrowserWindow {
  const primary = screen.getPrimaryDisplay().bounds;

  const win = new BrowserWindow({
    x: primary.x,
    y: primary.y,
    width: primary.width,
    height: primary.height,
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
  // Click-through overlay by default; toggled interactive only while hovering a note's X button.
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void win.loadFile(getRendererEntry('overlay.html'));
  return win;
}

export function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 920,
    height: 660,
    minWidth: 740,
    minHeight: 520,
    title: 'SpaceDive Settings',
    autoHideMenuBar: true,
    backgroundColor: '#0d1015',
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

export function resizeHudWindow(win: BrowserWindow, expanded: boolean): void {
  const [currentW] = win.getSize();
  const targetH = expanded ? 430 : 76;
  win.setSize(currentW, targetH, true);
}
