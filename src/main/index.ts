import { app, BrowserWindow, ipcMain, Menu, screen, session, shell, Tray } from 'electron';
import { join } from 'node:path';
import type {
  ActionSpeed,
  ConfirmDecision,
  DisplayInfo,
  ModelSpeed,
  ProviderProfile,
  ReplyMode,
  SessionMode,
  SessionSnapshot,
  SpaceDiveSettings,
} from '../shared/types';
import { AgentLoop } from './agent/loop';
import { SpaceDiveStore } from './agent/store';
import { captureScreenFrame, captureZoomRegion, listDisplays, resolveDisplay } from './capture';
import { attachProcessCrashHandlers, CrashLogger, createWindowRecoveryTracker } from './crash-logger';
import { DoubleEscapeDetector, HotkeyManager } from './hotkeys';
import { ActionExecutor } from './input/executor';
import { checkPermissions, openSystemPermissionSettings } from './permissions';
import { testProviderConnection } from './providers/registry';
import { createTrayIcon } from './tray-icon';
import { SpaceDiveUpdater } from './updater';
import { TinyAsrPackManager } from './tinyasr/pack-manager';
import { transcribeSpeech } from './voice/stt';
import {
  clampHudPosition,
  createHudWindow,
  createOverlayWindow,
  createSettingsWindow,
  HudDragTracker,
  moveHudWindowBy,
  resetHudWindowPosition,
  resizeHudHeight,
  supportsPointerForwarding,
  syncOverlayBounds,
} from './windows';

let hudWin: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

// Show "SpaceDive" (not the package description) in taskbar / Alt-Tab / Task Manager.
app.setName('SpaceDive');
// Keep the pre-rename userData folder so existing settings/keys are not orphaned.
app.setPath('userData', join(app.getPath('appData'), 'spacedive'));
if (process.platform === 'win32') {
  app.setAppUserModelId('dev.spacedive.desktop');
}

const crashLogger = new CrashLogger(app.getPath('userData'));
const previousCrash = crashLogger.markStartup();
attachProcessCrashHandlers(crashLogger, {
  onFatalCrash: () => {
    if (!isQuitting && crashLogger.shouldAutoRelaunch()) {
      crashLogger.log('INFO', 'fatal-auto-relaunch', { pid: process.pid });
      try {
        app.relaunch();
        app.exit(1);
      } catch {
        // Fallback if Electron app not yet ready
      }
    }
  },
});
crashLogger.log('INFO', 'app-startup', {
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  electron: process.versions.electron,
  recoveredFromCrash: Boolean(previousCrash),
  cleanStartArg: process.argv.includes('--clean-start'),
});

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

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Zero-blink capture wrapper:
 * Previously, toggling setContentProtection(true/false) or setOpacity(0/1) on EVERY
 * screenshot capture forced Windows DWM and macOS WindowServer to reallocate transparent
 * backing surfaces multiple times per second, causing severe screen blinking.
 *
 * Instead:
 * - When `excludeOverlayFromCapture` is true, `setContentProtection(true)` is set statically
 *   at window creation (OS-level WDA_EXCLUDEFROMCAPTURE / NSWindowSharingNone, 0ms, 0 blink).
 * - When `excludeOverlayFromCapture` is false (visible in screen shares), we NEVER strobe
 *   setContentProtection or setOpacity per frame! The model prompt already knows to ignore
 *   SpaceDive's compact top pill and active overlay annotations.
 */
function withHiddenForCapture<T>(
  _excludeAlways: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  return fn();
}

/**
 * Ensures SpaceDive never types shortcuts/URLs into its own session chat or clicks
 * on top of its own floating HUD bar — WITHOUT flashing hudWin.setOpacity(0/1).
 */
async function withInputTargetReady<T>(
  opts: {
    isKeyboard?: boolean;
    point?: { x: number; y: number };
    display?: DisplayInfo;
    dryRun?: boolean;
  },
  fn: () => Promise<T>,
): Promise<T> {
  if (opts.dryRun || !alive(hudWin)) return fn();

  let blurred = false;
  let dodgedHud = false;

  if (hudWin.isFocused()) {
    hudWin.blur();
    blurred = true;
  }

  if (opts.point && opts.display && hudWin.isVisible()) {
    const dipX = opts.display.bounds.x + opts.point.x * opts.display.bounds.width;
    const dipY = opts.display.bounds.y + opts.point.y * opts.display.bounds.height;
    const hb = hudWin.getBounds();
    const pad = 6;
    if (
      dipX >= hb.x - pad &&
      dipX <= hb.x + hb.width + pad &&
      dipY >= hb.y - pad &&
      dipY <= hb.y + hb.height + pad
    ) {
      // Pass clicks cleanly through the HUD window without hiding/flashing its opacity!
      dodgedHud = true;
      hudWin.setIgnoreMouseEvents(true);
    }
  }

  if (blurred) {
    await sleepMs(opts.isKeyboard ? 24 : 10);
  }

  try {
    return await fn();
  } finally {
    if (dodgedHud && alive(hudWin)) {
      hudWin.setIgnoreMouseEvents(false);
    }
  }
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
    // Allow microphone access cleanly inside SpaceDive's renderer (for Realtime + STT voice control).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media' || permission === 'clipboard-read' || permission === 'notifications');
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
      return permission === 'media' || permission === 'clipboard-read' || permission === 'notifications';
    });

    const store = new SpaceDiveStore(app.getPath('userData'));
    const updater = new SpaceDiveUpdater(
      app.getVersion(),
      (progress) => broadcast('sd:update-progress', progress),
      () => {
        isQuitting = true;
        app.quit();
      },
    );
    const executor = new ActionExecutor({
      onCursorUpdate: (c) => loop.setCursor(c),
      getPhysicalCursor: () => screen.getCursorScreenPoint(),
    });

    const startupSettings = store.getSettings();
    const cleanStart =
      process.argv.includes('--clean-start') ||
      startupSettings.privacy.clearSessionOnLaunch !== false;
    if (cleanStart) {
      store.clearSession();
    }

    const loop = new AgentLoop({
      getSettings: () => store.getSettings(),
      updateSettings: (patch) => {
        const next = store.updateSettings(patch);
        broadcast('sd:settings', next);
        return next;
      },
      getMemory: () => store.getMemory(),
      addMemory: (text) => store.addMemory(text),
      loadSession: () => (cleanStart ? null : store.loadSession()),
      saveSession: (session) => store.saveSession(session),
      clearSession: () => store.clearSession(),
      crashRecoveryNotice: crashLogger.getLastRecoveryNotice(),
      captureFrame: (displayId, modelSpeed, markPoint, dragLine) =>
        captureScreenFrame({
          displayId,
          modelSpeed,
          markPoint,
          dragLine,
          withHidden: (fn) =>
            withHiddenForCapture(store.getSettings().privacy.excludeOverlayFromCapture, fn),
        }),
      captureRegion: (displayId, region) =>
        captureZoomRegion({
          displayId,
          region,
          withHidden: (fn) =>
            withHiddenForCapture(store.getSettings().privacy.excludeOverlayFromCapture, fn),
        }),
      resolveDisplay,
      executor,
      onSnapshot: (snap: SessionSnapshot) => broadcast('sd:snapshot', snap),
      onAudioOutput: (pcm, rate) => broadcast('sd:audio-output', pcm, rate),
      onSpeakText: (text) => broadcast('sd:speak-text', text),
      onStopAudio: () => broadcast('sd:stop-audio'),
      onOverlayResetInteractive: resetOverlayClickThrough,
      withInputTargetReady,
      openUrl: async (url: string) => {
        if (/^https?:\/\//i.test(url)) {
          await shell.openExternal(url);
        }
      },
    });
    // Pre-warm native Windows user32 worker shortly after startup so first click runs in ~12ms.
    setTimeout(() => executor.warmUp(), 1500).unref?.();

    const toggleHudVisibility = () => {
      const hud = ensureHud();
      if (hud.isVisible()) {
        hud.hide();
      } else {
        hud.show();
        hud.focus();
      }
      refreshTrayMenu();
    };

    const registerHotkeys = () => {
      const s = store.getSettings();
      const { failed } = hotkeys.register(s.hotkeys, {
        onToggleSession: () => {
          const hud = ensureHud();
          if (!hud.isVisible()) {
            hud.show();
            hud.focus();
            refreshTrayMenu();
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
        onToggleHud: toggleHudVisibility,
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

    const recoveryTracker = createWindowRecoveryTracker(3);
    let recoveringHud = false;

    const attachCrashRecovery = (win: BrowserWindow, label: 'hud' | 'overlay' | 'settings') => {
      win.webContents.on('render-process-gone', (_ev, details) => {
        crashLogger.log('ERROR', `render-process-gone:${label}`, {
          reason: details.reason,
          exitCode: details.exitCode,
        });
        if (isQuitting || details.reason === 'clean-exit') return;
        const attempt = recoveryTracker.record(label);
        if (!attempt.allowed) {
          crashLogger.log('ERROR', `recovery-circuit-open:${label}`, { countInWindow: attempt.countInWindow });
          return;
        }
        crashLogger.log('INFO', `auto-recover:${label}`, { attempt: attempt.countInWindow });
        if (label === 'hud') {
          recoveringHud = true;
          setTimeout(() => {
            try {
              if (alive(win)) {
                win.webContents.reloadIgnoringCache();
              } else if (!isQuitting) {
                const recreated = ensureHud();
                recreated.show();
              }
            } finally {
              recoveringHud = false;
            }
          }, 250);
        } else if (label === 'overlay') {
          setTimeout(() => {
            if (isQuitting) return;
            if (alive(win)) {
              win.webContents.reloadIgnoringCache();
            } else {
              const cur = store.getSettings();
              overlayWin = createOverlayWindow(cur.privacy.excludeOverlayFromCapture, cur.preferredDisplayId);
              attachOverlayLifecycle(overlayWin);
            }
          }, 250);
        } else if (alive(win)) {
          win.webContents.reloadIgnoringCache();
        }
      });
      win.webContents.on('did-fail-load', (_ev, errorCode, errorDescription, validatedURL) => {
        crashLogger.log('ERROR', `did-fail-load:${label}`, { errorCode, errorDescription, validatedURL });
      });
      win.webContents.on('unresponsive', () => {
        crashLogger.log('WARN', `renderer-unresponsive:${label}`);
      });
      win.webContents.on('responsive', () => {
        crashLogger.log('INFO', `renderer-responsive:${label}`);
      });
    };

    const attachOverlayLifecycle = (win: BrowserWindow) => {
      attachCrashRecovery(win, 'overlay');
      win.on('closed', () => {
        crashLogger.log(isQuitting ? 'INFO' : 'WARN', 'overlay-closed', { isQuitting });
        overlayWin = null;
        if (!isQuitting) {
          const attempt = recoveryTracker.record('overlay-recreate');
          if (attempt.allowed) {
            crashLogger.log('INFO', 'overlay-auto-recreate', { attempt: attempt.countInWindow });
            setTimeout(() => {
              if (!isQuitting && !alive(overlayWin)) {
                const cur = store.getSettings();
                overlayWin = createOverlayWindow(cur.privacy.excludeOverlayFromCapture, cur.preferredDisplayId);
                attachOverlayLifecycle(overlayWin);
              }
            }, 300);
          }
        }
      });
    };

    const attachHudLifecycle = (win: BrowserWindow) => {
      attachHudInput(win);
      attachCrashRecovery(win, 'hud');
      win.on('show', () => refreshTrayMenu());
      win.on('hide', () => refreshTrayMenu());
      win.on('closed', () => {
        crashLogger.log(isQuitting ? 'INFO' : 'WARN', 'hud-closed', { isQuitting, recoveringHud });
        hudWin = null;
        if (recoveringHud && !isQuitting) {
          const recreated = ensureHud();
          recreated.show();
          return;
        }
        // Closing the main SpaceDive window (Alt+F4 / taskbar Close) quits cleanly
        // so the invisible click-through overlay never lingers as a zombie process.
        if (!isQuitting) {
          isQuitting = true;
          if (alive(overlayWin)) overlayWin.destroy();
          if (alive(settingsWin)) settingsWin.destroy();
          app.quit();
        }
      });
    };

    const s = store.getSettings();
    overlayWin = createOverlayWindow(s.privacy.excludeOverlayFromCapture, s.preferredDisplayId);
    attachOverlayLifecycle(overlayWin);
    hudWin = createHudWindow(s.privacy.excludeOverlayFromCapture, s.hudPosition);

    // Recreate the HUD if needed so tray/hotkey/second-instance never touch a destroyed window.
    const ensureHud = (): BrowserWindow => {
      if (!alive(hudWin)) {
        const cur = store.getSettings();
        hudWin = createHudWindow(cur.privacy.excludeOverlayFromCapture, cur.hudPosition);
        attachHudLifecycle(hudWin);
      }
      return hudWin;
    };

    // Keep overlay synced & HUD clamped safely when displays change or unplug.
    const resyncOverlay = () => {
      syncOverlayBounds(overlayWin, store.getSettings().preferredDisplayId);
      if (alive(hudWin)) {
        const b = hudWin.getBounds();
        const safe = clampHudPosition(b.x, b.y, b.width, b.height);
        if (safe.x !== b.x || safe.y !== b.y) {
          hudWin.setBounds({ x: safe.x, y: safe.y, width: b.width, height: b.height }, false);
          try {
            store.updateSettings({ hudPosition: safe });
          } catch {
            // Non-fatal: window moved even if config file is read-only
          }
        }
      }
      executor.resetCursorBaseline();
    };
    screen.on('display-metrics-changed', resyncOverlay);
    screen.on('display-added', resyncOverlay);
    screen.on('display-removed', resyncOverlay);

    const openSettings = () => {
      if (alive(settingsWin)) {
        settingsWin.show();
        settingsWin.focus();
        return;
      }
      settingsWin = createSettingsWindow();
      attachCrashRecovery(settingsWin, 'settings');
      settingsWin.on('closed', () => {
        settingsWin = null;
      });
    };

    const refreshTrayMenu = () => {
      if (!tray || tray.isDestroyed()) return;
      const visible = alive(hudWin) && hudWin.isVisible();
      const accel = store.getSettings().hotkeys.toggleHud || 'CommandOrControl+Shift+H';
      const niceAccel = accel.replace('CommandOrControl', process.platform === 'darwin' ? '⌘' : 'Ctrl');
      tray.setToolTip(`SpaceDive — ${visible ? 'Running' : 'Hidden'} (${niceAccel} to ${visible ? 'hide' : 'show'})`);
      tray.setContextMenu(
        Menu.buildFromTemplate([
          {
            label: visible ? 'Hide Chatbar' : 'Show Chatbar',
            sublabel: niceAccel,
            click: toggleHudVisibility,
          },
          {
            label: 'Reset Bar Position',
            click: () => {
              const hud = ensureHud();
              resetHudWindowPosition(hud);
              try {
                store.updateSettings({ hudPosition: undefined });
              } catch {
                // Non-fatal on read-only profiles
              }
              hud.show();
              hud.focus();
            },
          },
          { label: 'Settings…', click: openSettings },
          { type: 'separator' },
          { label: 'Stop Active Task', click: () => loop.interrupt('Stopped from tray') },
          { label: 'Clear Overlay', click: () => loop.clearAnnotations() },
          { type: 'separator' },
          {
            label: 'Quit SpaceDive',
            click: () => {
              isQuitting = true;
              app.quit();
            },
          },
        ]),
      );
    };

    tray = new Tray(createTrayIcon());
    attachHudLifecycle(hudWin);
    refreshTrayMenu();
    tray.on('click', () => {
      toggleHudVisibility();
    });
    tray.on('double-click', () => {
      const hud = ensureHud();
      hud.show();
      hud.focus();
      refreshTrayMenu();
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
        prev.hotkeys.toggleHud !== next.hotkeys.toggleHud ||
        prev.hotkeys.switchInputMode !== next.hotkeys.switchInputMode ||
        prev.hotkeys.toggleMute !== next.hotkeys.toggleMute ||
        prev.hotkeys.clearOverlay !== next.hotkeys.clearOverlay
      )) {
        registerHotkeys();
        refreshTrayMenu();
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

    ipcMain.handle('sd:get-diagnostics', async () => {
      const cur = store.getSettings();
      const active = cur.providers.find((p) => p.id === cur.activeProviderId) ?? cur.providers[0];
      const configuredFallbackCount = cur.providers.filter(
        (p) =>
          p.id !== active.id &&
          !p.supportsRealtimeVoice &&
          (Boolean(p.apiKey?.trim()) || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(p.baseUrl)),
      ).length;
      const backend = await executor.getBackendName(cur.inputDriver, cur.dryRun);
      const worker = executor.getWorkerStatus();
      return {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron,
        activeProviderName: active.name,
        activeProviderId: active.id,
        activeModel: active.companionModel || active.model,
        configuredFallbackCount,
        inputBackend: backend,
        inputWorkerStatus: worker.status,
        inputWorkerDetail: worker.detail,
        crashLogPath: crashLogger.getPath(),
        crashLogTail: crashLogger.readTail(24_000),
        lastCrashNotice: crashLogger.getLastRecoveryNotice(),
        collectedAt: new Date().toISOString(),
      };
    });
    ipcMain.handle('sd:clear-crash-log', () => {
      crashLogger.clearLog();
      loop.clearCrashRecoveryNotice();
    });
    ipcMain.handle('sd:test-input-worker', () => executor.testWorker());

    ipcMain.handle('sd:check-updates', () => updater.checkForUpdates());
    ipcMain.handle('sd:install-update', () => updater.downloadAndInstall());
    ipcMain.handle('sd:get-app-version', () => updater.getCurrentVersion());

    // Gentle non-blocking update check ~12s after startup.
    const updateTimer = setTimeout(() => {
      void updater.checkForUpdates().then((res) => {
        if (res.status === 'available') {
          broadcast('sd:update-available', res);
        }
      });
    }, 12_000);
    updateTimer.unref?.();

    ipcMain.handle('sd:start-session', () => loop.startSession());
    ipcMain.handle('sd:new-session', () => loop.newSession());
    ipcMain.handle('sd:retry-last-turn', () => loop.retryLastTurn());
    ipcMain.handle('sd:resume-session', () => loop.resumeSession());
    ipcMain.handle('sd:extend-task-steps', (_e, extra?: number) => loop.extendTaskSteps(extra));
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
    ipcMain.handle('sd:transcribe-utterance', async (_e, pcm: string, sampleRate: number) => {
      const res = await transcribeSpeech(pcm, sampleRate, store.getSettings());
      if (res.ok && res.text && res.text.trim()) {
        void loop.sendUserText(res.text.trim(), 'voice');
      } else if (!res.ok && res.error) {
        loop.reportVoiceError(res.error);
      }
      return res;
    });
    ipcMain.handle('sd:report-voice-error', (_e, message: string) => loop.reportVoiceError(message));

    const tinyAsrManager = new TinyAsrPackManager({
      modelsDir: join(app.getPath('userData'), 'models', 'tinyasr'),
      onProgress: (progress) => broadcast('sd:tinyasr-progress', progress),
    });
    ipcMain.handle('sd:tinyasr-status', () => tinyAsrManager.getStatus());
    ipcMain.handle('sd:tinyasr-download', (_e, packId: string, includePara?: boolean) =>
      tinyAsrManager.downloadPack(packId, { includePara }),
    );
    ipcMain.handle('sd:tinyasr-cancel', (_e, packId?: string) => tinyAsrManager.cancelDownload(packId));
    ipcMain.handle('sd:tinyasr-delete', (_e, packId: string) => tinyAsrManager.deletePack(packId));
    ipcMain.handle('sd:tinyasr-load', (_e, packId: string, includePara?: boolean) =>
      tinyAsrManager.readPackBytes(packId, { includePara }),
    );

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
    ipcMain.handle('sd:hide-hud', () => {
      if (alive(hudWin)) hudWin.hide();
      refreshTrayMenu();
    });
    ipcMain.handle('sd:set-hud-expanded', (_e, expanded: boolean) => {
      if (alive(hudWin)) {
        resizeHudHeight(hudWin, expanded ? 480 : 148);
        if (supportsPointerForwarding()) {
          hudWin.setIgnoreMouseEvents(false);
        }
      }
    });
    const hudDrag = new HudDragTracker();

    ipcMain.handle('sd:set-hud-height', (_e, heightPx: number) => {
      // Never resize while dragging — prevents DWM reflow fighting cursor tracking.
      if (hudDrag.isDragging) return;
      if (alive(hudWin)) resizeHudHeight(hudWin, heightPx);
    });
    ipcMain.handle('sd:set-hud-interactive', (_e, interactive: boolean) => {
      // Only enable click-through forwarding on win32/darwin where Electron forwards mousemove.
      if (!alive(hudWin) || !supportsPointerForwarding()) return;
      if (!interactive) {
        if (hudDrag.isDragging) {
          hudWin.setIgnoreMouseEvents(false);
          return;
        }
        const snap = loop.getSnapshot();
        if (snap.pendingConfirmation || snap.taskCapReached || snap.canResume) {
          hudWin.setIgnoreMouseEvents(false);
          return;
        }
      }
      hudWin.setIgnoreMouseEvents(!interactive, { forward: true });
    });
    ipcMain.on('sd:hud-drag-start', (_e, grabOffsetX?: number, grabOffsetY?: number) => {
      if (alive(hudWin)) {
        hudDrag.start(hudWin, grabOffsetX, grabOffsetY);
      }
    });
    ipcMain.on('sd:hud-drag-end', (_e, commit = true) => {
      const finalPos = hudDrag.stop(true);
      if (commit && finalPos) {
        try {
          store.updateSettings({ hudPosition: finalPos });
        } catch {
          // Non-fatal: position stays applied for this session even on read-only profiles
        }
      }
    });
    ipcMain.handle('sd:move-hud-by', (_e, dx: number, dy: number, commit?: boolean) => {
      if (!alive(hudWin)) return;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      const next = moveHudWindowBy(hudWin, dx, dy);
      if (commit) {
        try {
          store.updateSettings({ hudPosition: next });
        } catch {
          // Non-fatal: position stays applied for this session even on read-only profiles
        }
      }
    });
    ipcMain.handle('sd:reset-hud-position', () => {
      hudDrag.stop(false);
      if (!alive(hudWin)) return;
      resetHudWindowPosition(hudWin);
      try {
        store.updateSettings({ hudPosition: undefined });
      } catch {
        // Non-fatal on read-only profiles
      }
    });
    ipcMain.on('sd:renderer-error', (_e, payload?: { source?: string; message?: string; stack?: string }) => {
      crashLogger.log('ERROR', `renderer-error:${payload?.source ?? 'unknown'}`, {
        message: payload?.message ?? 'Unknown renderer error',
        stack: payload?.stack,
      });
    });

    ipcMain.handle('sd:quit-app', () => {
      crashLogger.log('INFO', 'quit-requested-ipc');
      isQuitting = true;
      app.quit();
    });

    app.on('child-process-gone', (_ev, details) => {
      const severe =
        details.type === 'GPU' ||
        details.reason === 'oom' ||
        details.reason === 'crashed' ||
        details.reason === 'killed';
      crashLogger.log(severe ? 'FATAL' : 'WARN', 'child-process-gone', details);
      if (severe && !isQuitting) {
        crashLogger.recordCrashBreadcrumb(`child-process-gone:${details.type}`, {
          exitCode: details.exitCode,
          detail: details,
        });
        loop.setCrashRecoveryNotice(
          `Recovered from ${details.type} process exit (${details.reason}, code=${details.exitCode}). Check Settings → Diagnostics for crash logs.`,
        );
      }
    });

    app.on('render-process-gone', (_ev, _wc, details) => {
      if (details.reason === 'clean-exit') return;
      crashLogger.log('FATAL', 'app-render-process-gone', {
        reason: details.reason,
        exitCode: details.exitCode,
      });
      crashLogger.recordCrashBreadcrumb('render-process-gone', {
        exitCode: details.exitCode,
        detail: details,
      });
      if (!isQuitting) {
        loop.setCrashRecoveryNotice(
          `Recovered from renderer crash (${details.reason}, code=${details.exitCode}). Check Settings → Diagnostics for logs.`,
        );
      }
    });

    app.on('before-quit', () => {
      crashLogger.log('INFO', 'before-quit', { isQuitting });
      isQuitting = true;
    });

    app.on('will-quit', () => {
      crashLogger.log('INFO', 'will-quit');
      crashLogger.markCleanExit();
      isQuitting = true;
      hotkeys.unregisterAll();
      if (tray && !tray.isDestroyed()) tray.destroy();
      tray = null;
      executor.dispose();
      void loop.stopSession('App quitting');
    });

    app.on('second-instance', () => {
      const hud = ensureHud();
      hud.show();
      hud.focus();
      refreshTrayMenu();
    });
  });

  app.on('window-all-closed', () => {
    crashLogger.log('INFO', 'window-all-closed', { isQuitting });
    app.quit();
  });
}
