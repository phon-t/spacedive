import { contextBridge, ipcRenderer } from 'electron';
import type {
  ActionSpeed,
  ConfirmDecision,
  ModelSpeed,
  ProviderProfile,
  ReplyMode,
  SessionMode,
  SessionSnapshot,
  SpaceDiveAPI,
  SpaceDiveSettings,
} from '../shared/types';

const api: SpaceDiveAPI = {
  getSnapshot: () => ipcRenderer.invoke('sd:get-snapshot'),
  getSettings: () => ipcRenderer.invoke('sd:get-settings'),
  updateSettings: (patch: Partial<SpaceDiveSettings>) => ipcRenderer.invoke('sd:update-settings', patch),
  testProvider: (profile: ProviderProfile) => ipcRenderer.invoke('sd:test-provider', profile),
  listDisplays: () => ipcRenderer.invoke('sd:list-displays'),
  getPermissions: () => ipcRenderer.invoke('sd:get-permissions'),
  openPermissionSettings: (target: 'screen' | 'accessibility' | 'mic') =>
    ipcRenderer.invoke('sd:open-permission-settings', target),
  openExternal: (url: string) => ipcRenderer.invoke('sd:open-external', url),

  getDiagnostics: () => ipcRenderer.invoke('sd:get-diagnostics'),
  clearCrashLog: () => ipcRenderer.invoke('sd:clear-crash-log'),
  testInputWorker: () => ipcRenderer.invoke('sd:test-input-worker'),

  checkForUpdates: () => ipcRenderer.invoke('sd:check-updates'),
  installUpdate: () => ipcRenderer.invoke('sd:install-update'),
  getAppVersion: () => ipcRenderer.invoke('sd:get-app-version'),

  startSession: () => ipcRenderer.invoke('sd:start-session'),
  newSession: () => ipcRenderer.invoke('sd:new-session'),
  retryLastTurn: () => ipcRenderer.invoke('sd:retry-last-turn'),
  resumeSession: () => ipcRenderer.invoke('sd:resume-session'),
  extendTaskSteps: (extra?: number) => ipcRenderer.invoke('sd:extend-task-steps', extra),
  stopSession: (reason?: string) => ipcRenderer.invoke('sd:stop-session', reason),
  sendUserText: (text: string, source?: 'text' | 'voice') => ipcRenderer.invoke('sd:send-user-text', text, source),
  interrupt: (reason?: string) => ipcRenderer.invoke('sd:interrupt', reason),
  setMode: (mode: SessionMode) => ipcRenderer.invoke('sd:set-mode', mode),
  setInputMode: (mode: 'voice' | 'text') => ipcRenderer.invoke('sd:set-input-mode', mode),
  setReplyMode: (mode: ReplyMode) => ipcRenderer.invoke('sd:set-reply-mode', mode),
  setMuted: (muted: boolean) => ipcRenderer.invoke('sd:set-muted', muted),
  setSpeeds: (patch: { actionSpeed?: ActionSpeed; modelSpeed?: ModelSpeed }) => ipcRenderer.invoke('sd:set-speeds', patch),
  resolveConfirmation: (id: string, decision: ConfirmDecision) => ipcRenderer.invoke('sd:resolve-confirm', id, decision),

  dismissAnnotation: (id: string) => ipcRenderer.invoke('sd:dismiss-annotation', id),
  clearAnnotations: () => ipcRenderer.invoke('sd:clear-annotations'),
  setOverlayInteractive: (interactive: boolean) => ipcRenderer.invoke('sd:overlay-interactive', interactive),

  sendAudioChunk: (pcm16Base64: string, sampleRate?: number) =>
    ipcRenderer.invoke('sd:send-audio-chunk', pcm16Base64, sampleRate),
  commitAudio: () => ipcRenderer.invoke('sd:commit-audio'),
  transcribeUtterance: (pcm16Base64: string, sampleRate: number) =>
    ipcRenderer.invoke('sd:transcribe-utterance', pcm16Base64, sampleRate),
  reportVoiceError: (message: string) => ipcRenderer.invoke('sd:report-voice-error', message),

  tinyAsrGetStatus: () => ipcRenderer.invoke('sd:tinyasr-status'),
  tinyAsrDownloadPack: (packId: string, includePara?: boolean) =>
    ipcRenderer.invoke('sd:tinyasr-download', packId, includePara),
  tinyAsrCancelDownload: (packId?: string) => ipcRenderer.invoke('sd:tinyasr-cancel', packId),
  tinyAsrDeletePack: (packId: string) => ipcRenderer.invoke('sd:tinyasr-delete', packId),
  tinyAsrLoadPack: (packId: string, includePara?: boolean) =>
    ipcRenderer.invoke('sd:tinyasr-load', packId, includePara),

  addMemory: (text: string) => ipcRenderer.invoke('sd:add-memory', text),
  deleteMemory: (id: string) => ipcRenderer.invoke('sd:delete-memory', id),
  resetMemory: () => ipcRenderer.invoke('sd:reset-memory'),

  openSettings: () => ipcRenderer.invoke('sd:open-settings'),
  hideHud: () => ipcRenderer.invoke('sd:hide-hud'),
  setHudExpanded: (expanded: boolean) => ipcRenderer.invoke('sd:set-hud-expanded', expanded),
  setHudHeight: (heightPx: number) => ipcRenderer.invoke('sd:set-hud-height', heightPx),
  setHudInteractive: (interactive: boolean) => ipcRenderer.invoke('sd:set-hud-interactive', interactive),
  startHudDrag: (grabOffsetX?: number, grabOffsetY?: number) =>
    ipcRenderer.send('sd:hud-drag-start', grabOffsetX, grabOffsetY),
  endHudDrag: (commit = true) => ipcRenderer.send('sd:hud-drag-end', commit),
  moveHudBy: (dx: number, dy: number, commit?: boolean) => ipcRenderer.invoke('sd:move-hud-by', dx, dy, commit),
  resetHudPosition: () => ipcRenderer.invoke('sd:reset-hud-position'),
  quitApp: () => ipcRenderer.invoke('sd:quit-app'),
  reportRendererError: (source: string, message: string, stack?: string) =>
    ipcRenderer.send('sd:renderer-error', { source, message, stack }),

  onSnapshot: (cb: (snapshot: SessionSnapshot) => void) => {
    const listener = (_: unknown, snap: SessionSnapshot) => cb(snap);
    ipcRenderer.on('sd:snapshot', listener);
    return () => ipcRenderer.removeListener('sd:snapshot', listener);
  },
  onSettings: (cb: (settings: SpaceDiveSettings) => void) => {
    const listener = (_: unknown, s: SpaceDiveSettings) => cb(s);
    ipcRenderer.on('sd:settings', listener);
    return () => ipcRenderer.removeListener('sd:settings', listener);
  },
  onAudioOutput: (cb: (pcm16Base64: string, sampleRate: number) => void) => {
    const listener = (_: unknown, pcm: string, rate: number) => cb(pcm, rate);
    ipcRenderer.on('sd:audio-output', listener);
    return () => ipcRenderer.removeListener('sd:audio-output', listener);
  },
  onSpeakText: (cb: (text: string) => void) => {
    const listener = (_: unknown, text: string) => cb(text);
    ipcRenderer.on('sd:speak-text', listener);
    return () => ipcRenderer.removeListener('sd:speak-text', listener);
  },
  onStopAudio: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('sd:stop-audio', listener);
    return () => ipcRenderer.removeListener('sd:stop-audio', listener);
  },
  onTriggerEscape: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('sd:trigger-escape', listener);
    return () => ipcRenderer.removeListener('sd:trigger-escape', listener);
  },
  onUpdateAvailable: (cb: (info: import('../shared/types').UpdateCheckResult) => void) => {
    const listener = (_: unknown, info: import('../shared/types').UpdateCheckResult) => cb(info);
    ipcRenderer.on('sd:update-available', listener);
    return () => ipcRenderer.removeListener('sd:update-available', listener);
  },
  onUpdateProgress: (cb: (progress: import('../shared/types').UpdateProgress) => void) => {
    const listener = (_: unknown, progress: import('../shared/types').UpdateProgress) => cb(progress);
    ipcRenderer.on('sd:update-progress', listener);
    return () => ipcRenderer.removeListener('sd:update-progress', listener);
  },
  onTinyAsrProgress: (cb: (progress: import('../shared/tinyasr').TinyAsrDownloadProgress) => void) => {
    const listener = (_: unknown, progress: import('../shared/tinyasr').TinyAsrDownloadProgress) => cb(progress);
    ipcRenderer.on('sd:tinyasr-progress', listener);
    return () => ipcRenderer.removeListener('sd:tinyasr-progress', listener);
  },
};

contextBridge.exposeInMainWorld('spacedive', api);
