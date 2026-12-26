import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray } from 'electron';
import type {
  ActionSpeed,
  ConfirmDecision,
  ModelSpeed,
  ProviderProfile,
  ReplyMode,
  SessionMode,
  SessionSnapshot,
  SpaceDiveSettings,
} from '../shared/types';
import { AgentLoop } from './agent/loop';
import { SpaceDiveStore } from './agent/store';
import { captureScreenFrame, listDisplays, resolveDisplay } from './capture';
import { DoubleEscapeDetector, HotkeyManager } from './hotkeys';
import { ActionExecutor } from './input/executor';
import { checkPermissions, openSystemPermissionSettings } from './permissions';
import { testProviderConnection } from './providers/registry';
import {
  createHudWindow,
  createOverlayWindow,
  createSettingsWindow,
  resizeHudHeight,
  syncOverlayBounds,
} from './windows';

let hudWin: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;

const hotkeys = new HotkeyManager();
const doubleEsc = new DoubleEscapeDetector(1000);

function alive(win: BrowserWindow | null): win is BrowserWindow {
  return !!win && !win.isDestroyed();
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const win of [hudWin, overlayWin, settingsWin]) {
    if (alive(win) && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  }
}

function resetOverlayClickThrough(): void {
  if (alive(overlayWin)) {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
  }
}

function createTrayIcon(): Electron.NativeImage {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="13" fill="#141415" stroke="#f4f4f5" stroke-width="2.5"/>
    <circle cx="16" cy="16" r="4.5" fill="#f4f4f5"/>
  </svg>`;
  const img = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  );
  return img.resize({ width: 18, height: 18 });
}

const envProxy =
  process.env.HTTPS_PROXY ||
  process.env.https_proxy ||
  process.env.HTTP_PROXY ||
  process.env.http_proxy ||
  process.env.ALL_PROXY ||
  process.env.all_proxy;
if (envProxy?.trim()) {
  app.commandLine.appendSwitch('proxy-server', envProxy.trim());
}
const envNoProxy = process.env.NO_PROXY || process.env.no_proxy;
if (envNoProxy?.trim()) {
  app.commandLine.appendSwitch('proxy-bypass-list', envNoProxy.trim());
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
} else {
  app.whenReady().then(() => {
    const store = new SpaceDiveStore(app.getPath('userData'));
    const executor = new ActionExecutor({
      onCursorUpdate: (c) => loop.setCursor(c),
      getPhysicalCursor: () => screen.getCursorScreenPoint(),
    });

    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (patch) => {
        const next = store.updateSettings(patch);
        broadcast('sd:settings', next);
        return next;
      },
      getMemory: () => store.getMemory(),
      addMemory: (text) => store.addMemory(text),
      loadSession: () => store.loadSession(),
      saveSession: (session) => store.saveSession(session),
      clearSession: () => store.clearSession(),
      captureFrame: (displayId, modelSpeed) => captureScreenFrame({ displayId, modelSpeed }),
      resolveDisplay,
      executor,
      onSnapshot: (snap: SessionSnapshot) => broadcast('sd:snapshot', snap),
      onAudioOutput: (pcm, rate) => broadcast('sd:audio-output', pcm, rate),
      onSpeakText: (text) => broadcast('sd:speak-text', text),
      onStopAudio: () => broadcast('sd:stop-audio'),
      onOverlayResetInteractive: resetOverlayClickThrough,
    });

    const registerHotkeys = () => {
      const s = store.getSettings();
      const { failed } = hotkeys.register(s.hotkeys, {
        onToggleSession: () => {
          const hud = ensureHud();
          if (!hud.isVisible()) {
            hud.show();
            hud.focus();
            void loop.startSession();
          } else {
            const snap = loop.getSnapshot();
            if (snap.state === 'acting' || snap.state === 'thinking' || snap.state === 'awaiting_confirm') {
              loop.interrupt('Stopped by hotkey');
            } else {
              hud.focus();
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

    const attachHudInput = (win: BrowserWindow) => {
      win.webContents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape' && !input.isAutoRepeat) {
          if (doubleEsc.recordPress()) {
            loop.interrupt('Stopped (Esc × 2)');
            broadcast('sd:trigger-escape');
          }
        }
      });
    };

    const s = store.getSettings();
    overlayWin = createOverlayWindow(s.privacy.excludeOverlayFromCapture, s.preferredDisplayId);
    overlayWin.on('closed', () => { overlayWin = null; });
    hudWin = createHudWindow(s.privacy.excludeOverlayFromCapture);
    hudWin.on('closed', () => { hudWin = null; });

    // Recreate the HUD if it was closed (Alt+F4 / OS close) so tray,
    // hotkey and second-instance handlers never touch a destroyed window.
    const ensureHud = (): BrowserWindow => {
      if (!alive(hudWin)) {
        hudWin = createHudWindow(store.getSettings().privacy.excludeOverlayFromCapture);
        hudWin.on('closed', () => { hudWin = null; });
        attachHudInput(hudWin);
      }
      return hudWin;
    };

    // Keep overlay synced to display geometry changes & hotplugging.
    const resyncOverlay = () => {
      syncOverlayBounds(overlayWin, store.getSettings().preferredDisplayId);
      executor.resetCursorBaseline();
    };
    screen.on('display-metrics-changed', resyncOverlay);
    screen.on('display-added', resyncOverlay);
    screen.on('display-removed', resyncOverlay);

    // Ignore key auto-repeat so holding Escape never false-triggers Esc x2.
    attachHudInput(hudWin);

    const openSettings = () => {
      if (alive(settingsWin)) {
        settingsWin.focus();
        return;
      }
      settingsWin = createSettingsWindow();
      settingsWin.on('closed', () => {
        settingsWin = null;
      });
    };

    tray = new Tray(createTrayIcon());
    tray.setToolTip('SpaceDive — Open Computer-Use Agent');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show SpaceDive', click: () => { const hud = ensureHud(); hud.show(); hud.focus(); } },
        { label: 'Clear Overlay', click: () => loop.clearAnnotations() },
        { label: 'Stop Active Task', click: () => loop.interrupt('Stopped from tray') },
        { type: 'separator' },
        { label: 'Settings…', click: openSettings },
        { type: 'separator' },
        { label: 'Quit SpaceDive', click: () => app.quit() },
      ]),
    );
    tray.on('click', () => {
      const hud = ensureHud();
      if (hud.isVisible()) hud.focus();
      else hud.show();
    });

    registerHotkeys();

    if (!store.getSettings().onboardingComplete) {
      openSettings();
    }

    ipcMain.handle('sd:get-snapshot', () => loop.getSnapshot());
    ipcMain.handle('sd:get-settings', () => store.getSettings());
    ipcMain.handle('sd:update-settings', (_e, patch: Partial<SpaceDiveSettings>) => {
      const prev = store.getSettings();
      const next = store.updateSettings(patch);
      if (patch.hotkeys && (
        prev.hotkeys.toggleSession !== next.hotkeys.toggleSession ||
        prev.hotkeys.switchInputMode !== next.hotkeys.switchInputMode ||
        prev.hotkeys.toggleMute !== next.hotkeys.toggleMute ||
        prev.hotkeys.clearOverlay !== next.hotkeys.clearOverlay
      )) {
        registerHotkeys();
      }
      if (patch.preferredDisplayId !== undefined && patch.preferredDisplayId !== prev.preferredDisplayId) {
        syncOverlayBounds(overlayWin, next.preferredDisplayId);
        executor.resetCursorBaseline();
      }
      if (patch.privacy?.excludeOverlayFromCapture !== undefined) {
        if (alive(hudWin)) hudWin.setContentProtection(next.privacy.excludeOverlayFromCapture);
        if (alive(overlayWin)) overlayWin.setContentProtection(next.privacy.excludeOverlayFromCapture);
      }
      broadcast('sd:settings', next);
      broadcast('sd:snapshot', loop.getSnapshot());
      return next;
    });
    ipcMain.handle('sd:test-provider', (_e, profile: ProviderProfile) =>
      testProviderConnection(profile),
    );
    ipcMain.handle('sd:list-displays', () => listDisplays());
    ipcMain.handle('sd:get-permissions', async () => {
      const cur = store.getSettings();
      const backend = await executor.getBackendName(cur.inputDriver, cur.dryRun);
      return checkPermissions(backend);
    });
    ipcMain.handle('sd:open-permission-settings', (_e, target: 'screen' | 'accessibility' | 'mic') =>
      openSystemPermissionSettings(target),
    );
    ipcMain.handle('sd:open-external', (_e, url: string) => {
      if (/^https:\/\//i.test(url)) return shell.openExternal(url);
      return undefined;
    });

    ipcMain.handle('sd:start-session', () => loop.startSession());
    ipcMain.handle('sd:new-session', () => loop.newSession());
    ipcMain.handle('sd:retry-last-turn', () => loop.retryLastTurn());
    ipcMain.handle('sd:stop-session', (_e, reason?: string) => loop.stopSession(reason));
    ipcMain.handle('sd:send-user-text', (_e, text: string, source?: 'text' | 'voice') =>
      loop.sendUserText(text, source),
    );
    ipcMain.handle('sd:interrupt', (_e, reason?: string) => loop.interrupt(reason));
    ipcMain.handle('sd:set-mode', (_e, mode: SessionMode) => loop.setMode(mode));
    ipcMain.handle('sd:set-input-mode', (_e, mode: 'voice' | 'text') => loop.setInputMode(mode));
    ipcMain.handle('sd:set-reply-mode', (_e, mode: ReplyMode) => loop.setReplyMode(mode));
    ipcMain.handle('sd:set-muted', (_e, muted: boolean) => loop.setMuted(muted));
    ipcMain.handle('sd:set-speeds', (_e, patch: { actionSpeed?: ActionSpeed; modelSpeed?: ModelSpeed }) =>
      loop.setSpeeds(patch),
    );
    ipcMain.handle('sd:resolve-confirm', (_e, id: string, decision: ConfirmDecision) =>
      loop.resolveConfirmation(id, decision),
    );

    ipcMain.handle('sd:dismiss-annotation', (_e, id: string) => loop.dismissAnnotation(id));
    ipcMain.handle('sd:clear-annotations', () => loop.clearAnnotations());
    ipcMain.handle('sd:overlay-interactive', (_e, interactive: boolean) => {
      if (alive(overlayWin)) overlayWin.setIgnoreMouseEvents(!interactive, { forward: true });
    });

    ipcMain.handle('sd:send-audio-chunk', (_e, pcm: string) => loop.sendAudioChunk(pcm));
    ipcMain.handle('sd:commit-audio', () => loop.commitAudio());

    ipcMain.handle('sd:add-memory', (_e, text: string) => {
      const m = store.addMemory(text);
      broadcast('sd:snapshot', loop.getSnapshot());
      return m;
    });
    ipcMain.handle('sd:delete-memory', (_e, id: string) => {
      const m = store.deleteMemory(id);
      broadcast('sd:snapshot', loop.getSnapshot());
      return m;
    });
    ipcMain.handle('sd:reset-memory', () => {
      const m = store.resetMemory();
      broadcast('sd:snapshot', loop.getSnapshot());
      return m;
    });

    ipcMain.handle('sd:open-settings', openSettings);
    ipcMain.handle('sd:hide-hud', () => { if (alive(hudWin)) hudWin.hide(); });
    ipcMain.handle('sd:set-hud-expanded', (_e, expanded: boolean) => {
      if (alive(hudWin)) resizeHudHeight(hudWin, expanded ? 480 : 74);
    });
    ipcMain.handle('sd:set-hud-height', (_e, heightPx: number) => {
      if (alive(hudWin)) resizeHudHeight(hudWin, heightPx);
    });

    app.on('will-quit', () => {
      hotkeys.unregisterAll();
      if (tray && !tray.isDestroyed()) tray.destroy();
      tray = null;
      void loop.stopSession('App quitting');
    });

    app.on('second-instance', () => {
      const hud = ensureHud();
      hud.show();
      hud.focus();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
