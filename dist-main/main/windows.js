"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createHudWindow = createHudWindow;
exports.createOverlayWindow = createOverlayWindow;
exports.getTargetBounds = getTargetBounds;
exports.syncOverlayBounds = syncOverlayBounds;
exports.createSettingsWindow = createSettingsWindow;
exports.resizeHudHeight = resizeHudHeight;
const electron_1 = require("electron");
const node_path_1 = require("node:path");
function getPreloadPath() {
    return (0, node_path_1.join)(__dirname, 'preload.js');
}
function getRendererEntry(file) {
    return (0, node_path_1.join)(__dirname, '../../dist-renderer', file);
}
function createHudWindow(excludeFromCapture) {
    const primary = electron_1.screen.getPrimaryDisplay().workArea;
    const width = 472;
    const height = 74;
    const win = new electron_1.BrowserWindow({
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
function createOverlayWindow(excludeFromCapture, preferredDisplayId) {
    const target = getTargetBounds(preferredDisplayId);
    const win = new electron_1.BrowserWindow({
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
function getTargetBounds(preferredDisplayId) {
    const all = electron_1.screen.getAllDisplays();
    const target = (preferredDisplayId ? all.find((d) => String(d.id) === preferredDisplayId) : undefined) ??
        electron_1.screen.getPrimaryDisplay();
    return target.bounds;
}
function syncOverlayBounds(win, preferredDisplayId) {
    if (!win || win.isDestroyed())
        return;
    const b = getTargetBounds(preferredDisplayId);
    win.setBounds(b, false);
}
function createSettingsWindow() {
    const win = new electron_1.BrowserWindow({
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
function resizeHudHeight(win, heightPx) {
    if (win.isDestroyed())
        return;
    const [currentW] = win.getSize();
    const clampedH = Math.max(66, Math.min(620, Math.round(heightPx)));
    const [, currentH] = win.getSize();
    if (Math.abs(currentH - clampedH) > 2) {
        win.setSize(currentW, clampedH, false);
    }
}
//# sourceMappingURL=windows.js.map