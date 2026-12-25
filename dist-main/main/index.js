"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const loop_1 = require("./agent/loop");
const store_1 = require("./agent/store");
const capture_1 = require("./capture");
const hotkeys_1 = require("./hotkeys");
const executor_1 = require("./input/executor");
const permissions_1 = require("./permissions");
const registry_1 = require("./providers/registry");
const windows_1 = require("./windows");
let hudWin = null;
let overlayWin = null;
let settingsWin = null;
let tray = null;
const hotkeys = new hotkeys_1.HotkeyManager();
const doubleEsc = new hotkeys_1.DoubleEscapeDetector(1000);
function broadcast(channel, ...args) {
    for (const win of [hudWin, overlayWin, settingsWin]) {
        if (win && !win.isDestroyed()) {
            win.webContents.send(channel, ...args);
        }
    }
}
function resetOverlayClickThrough() {
    if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.setIgnoreMouseEvents(true, { forward: true });
    }
}
function createTrayIcon() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="13" fill="#0d1016" stroke="#38bdf8" stroke-width="3"/>
    <circle cx="16" cy="16" r="4.5" fill="#38bdf8"/>
  </svg>`;
    const img = electron_1.nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
    return img.resize({ width: 18, height: 18 });
}
const singleLock = electron_1.app.requestSingleInstanceLock();
if (!singleLock) {
    electron_1.app.quit();
}
else {
    electron_1.app.whenReady().then(() => {
        const store = new store_1.SpaceDiveStore(electron_1.app.getPath('userData'));
        const executor = new executor_1.ActionExecutor({
            onCursorUpdate: (c) => loop.setCursor(c),
            getPhysicalCursor: () => electron_1.screen.getCursorScreenPoint(),
        });
        const loop = new loop_1.AgentLoop({
            getSettings: () => store.getSettings(),
            updateSettings: (patch) => {
                const next = store.updateSettings(patch);
                broadcast('sd:settings', next);
                return next;
            },
            getMemory: () => store.getMemory(),
            addMemory: (text) => store.addMemory(text),
            captureFrame: (displayId, modelSpeed) => (0, capture_1.captureScreenFrame)({ displayId, modelSpeed }),
            resolveDisplay: capture_1.resolveDisplay,
            executor,
            onSnapshot: (snap) => broadcast('sd:snapshot', snap),
            onAudioOutput: (pcm, rate) => broadcast('sd:audio-output', pcm, rate),
            onSpeakText: (text) => broadcast('sd:speak-text', text),
            onStopAudio: () => broadcast('sd:stop-audio'),
            onOverlayResetInteractive: resetOverlayClickThrough,
        });
        const registerHotkeys = () => {
            const s = store.getSettings();
            const { failed } = hotkeys.register(s.hotkeys, {
                onToggleSession: () => {
                    if (!hudWin || hudWin.isDestroyed())
                        return;
                    if (!hudWin.isVisible()) {
                        hudWin.show();
                        hudWin.focus();
                        void loop.startSession();
                    }
                    else {
                        const snap = loop.getSnapshot();
                        if (snap.state === 'acting' || snap.state === 'thinking' || snap.state === 'awaiting_confirm') {
                            loop.interrupt('Stopped by hotkey');
                        }
                        else {
                            hudWin.focus();
                        }
                    }
                },
                onSwitchInputMode: () => {
                    const snap = loop.getSnapshot();
                    void loop.setInputMode(snap.inputMode === 'voice' ? 'text' : 'voice');
                },
                onToggleMute: () => {
                    const snap = loop.getSnapshot();
                    loop.setMuted(!snap.muted);
                },
                onClearOverlay: () => loop.clearAnnotations(),
            });
            loop.setFailedHotkeys(failed);
        };
        const s = store.getSettings();
        overlayWin = (0, windows_1.createOverlayWindow)(s.privacy.excludeOverlayFromCapture, s.preferredDisplayId);
        hudWin = (0, windows_1.createHudWindow)(s.privacy.excludeOverlayFromCapture);
        // Keep overlay synced to display geometry changes & hotplugging.
        const resyncOverlay = () => {
            (0, windows_1.syncOverlayBounds)(overlayWin, store.getSettings().preferredDisplayId);
            executor.resetCursorBaseline();
        };
        electron_1.screen.on('display-metrics-changed', resyncOverlay);
        electron_1.screen.on('display-added', resyncOverlay);
        electron_1.screen.on('display-removed', resyncOverlay);
        // Ignore key auto-repeat so holding Escape never false-triggers Esc x2.
        hudWin.webContents.on('before-input-event', (_event, input) => {
            if (input.type === 'keyDown' && input.key === 'Escape' && !input.isAutoRepeat) {
                if (doubleEsc.recordPress()) {
                    loop.interrupt('Stopped (Esc × 2)');
                    broadcast('sd:trigger-escape');
                }
            }
        });
        const openSettings = () => {
            if (settingsWin && !settingsWin.isDestroyed()) {
                settingsWin.focus();
                return;
            }
            settingsWin = (0, windows_1.createSettingsWindow)();
            settingsWin.on('closed', () => {
                settingsWin = null;
            });
        };
        tray = new electron_1.Tray(createTrayIcon());
        tray.setToolTip('SpaceDive — Open Computer-Use Agent');
        tray.setContextMenu(electron_1.Menu.buildFromTemplate([
            { label: 'Show SpaceDive', click: () => { hudWin?.show(); hudWin?.focus(); } },
            { label: 'Clear Overlay', click: () => loop.clearAnnotations() },
            { label: 'Stop Active Task', click: () => loop.interrupt('Stopped from tray') },
            { type: 'separator' },
            { label: 'Settings…', click: openSettings },
            { type: 'separator' },
            { label: 'Quit SpaceDive', click: () => electron_1.app.quit() },
        ]));
        tray.on('click', () => {
            if (!hudWin)
                return;
            if (hudWin.isVisible())
                hudWin.focus();
            else
                hudWin.show();
        });
        registerHotkeys();
        electron_1.ipcMain.handle('sd:get-snapshot', () => loop.getSnapshot());
        electron_1.ipcMain.handle('sd:get-settings', () => store.getSettings());
        electron_1.ipcMain.handle('sd:update-settings', (_e, patch) => {
            const prev = store.getSettings();
            const next = store.updateSettings(patch);
            if (patch.hotkeys && (prev.hotkeys.toggleSession !== next.hotkeys.toggleSession ||
                prev.hotkeys.switchInputMode !== next.hotkeys.switchInputMode ||
                prev.hotkeys.toggleMute !== next.hotkeys.toggleMute ||
                prev.hotkeys.clearOverlay !== next.hotkeys.clearOverlay)) {
                registerHotkeys();
            }
            if (patch.preferredDisplayId !== undefined && patch.preferredDisplayId !== prev.preferredDisplayId) {
                (0, windows_1.syncOverlayBounds)(overlayWin, next.preferredDisplayId);
                executor.resetCursorBaseline();
            }
            if (patch.privacy?.excludeOverlayFromCapture !== undefined) {
                hudWin?.setContentProtection(next.privacy.excludeOverlayFromCapture);
                overlayWin?.setContentProtection(next.privacy.excludeOverlayFromCapture);
            }
            broadcast('sd:settings', next);
            broadcast('sd:snapshot', loop.getSnapshot());
            return next;
        });
        electron_1.ipcMain.handle('sd:test-provider', (_e, profile) => (0, registry_1.testProviderConnection)(profile));
        electron_1.ipcMain.handle('sd:list-displays', () => (0, capture_1.listDisplays)());
        electron_1.ipcMain.handle('sd:get-permissions', async () => {
            const cur = store.getSettings();
            const backend = await executor.getBackendName(cur.inputDriver, cur.dryRun);
            return (0, permissions_1.checkPermissions)(backend);
        });
        electron_1.ipcMain.handle('sd:open-permission-settings', (_e, target) => (0, permissions_1.openSystemPermissionSettings)(target));
        electron_1.ipcMain.handle('sd:open-external', (_e, url) => {
            if (/^https:\/\//i.test(url))
                return electron_1.shell.openExternal(url);
            return undefined;
        });
        electron_1.ipcMain.handle('sd:start-session', () => loop.startSession());
        electron_1.ipcMain.handle('sd:stop-session', (_e, reason) => loop.stopSession(reason));
        electron_1.ipcMain.handle('sd:send-user-text', (_e, text, source) => loop.sendUserText(text, source));
        electron_1.ipcMain.handle('sd:interrupt', (_e, reason) => loop.interrupt(reason));
        electron_1.ipcMain.handle('sd:set-mode', (_e, mode) => loop.setMode(mode));
        electron_1.ipcMain.handle('sd:set-input-mode', (_e, mode) => loop.setInputMode(mode));
        electron_1.ipcMain.handle('sd:set-reply-mode', (_e, mode) => loop.setReplyMode(mode));
        electron_1.ipcMain.handle('sd:set-muted', (_e, muted) => loop.setMuted(muted));
        electron_1.ipcMain.handle('sd:set-speeds', (_e, patch) => loop.setSpeeds(patch));
        electron_1.ipcMain.handle('sd:resolve-confirm', (_e, id, decision) => loop.resolveConfirmation(id, decision));
        electron_1.ipcMain.handle('sd:dismiss-annotation', (_e, id) => loop.dismissAnnotation(id));
        electron_1.ipcMain.handle('sd:clear-annotations', () => loop.clearAnnotations());
        electron_1.ipcMain.handle('sd:overlay-interactive', (_e, interactive) => {
            overlayWin?.setIgnoreMouseEvents(!interactive, { forward: true });
        });
        electron_1.ipcMain.handle('sd:send-audio-chunk', (_e, pcm) => loop.sendAudioChunk(pcm));
        electron_1.ipcMain.handle('sd:commit-audio', () => loop.commitAudio());
        electron_1.ipcMain.handle('sd:add-memory', (_e, text) => {
            const m = store.addMemory(text);
            broadcast('sd:snapshot', loop.getSnapshot());
            return m;
        });
        electron_1.ipcMain.handle('sd:delete-memory', (_e, id) => {
            const m = store.deleteMemory(id);
            broadcast('sd:snapshot', loop.getSnapshot());
            return m;
        });
        electron_1.ipcMain.handle('sd:reset-memory', () => {
            const m = store.resetMemory();
            broadcast('sd:snapshot', loop.getSnapshot());
            return m;
        });
        electron_1.ipcMain.handle('sd:open-settings', openSettings);
        electron_1.ipcMain.handle('sd:hide-hud', () => hudWin?.hide());
        electron_1.ipcMain.handle('sd:set-hud-expanded', (_e, expanded) => {
            if (hudWin)
                (0, windows_1.resizeHudHeight)(hudWin, expanded ? 480 : 74);
        });
        electron_1.ipcMain.handle('sd:set-hud-height', (_e, heightPx) => {
            if (hudWin)
                (0, windows_1.resizeHudHeight)(hudWin, heightPx);
        });
        electron_1.app.on('will-quit', () => {
            hotkeys.unregisterAll();
            void loop.stopSession('App quitting');
        });
        electron_1.app.on('second-instance', () => {
            hudWin?.show();
            hudWin?.focus();
        });
    });
    electron_1.app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') {
            electron_1.app.quit();
        }
    });
}
//# sourceMappingURL=index.js.map