"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const api = {
    getSnapshot: () => electron_1.ipcRenderer.invoke('sd:get-snapshot'),
    getSettings: () => electron_1.ipcRenderer.invoke('sd:get-settings'),
    updateSettings: (patch) => electron_1.ipcRenderer.invoke('sd:update-settings', patch),
    testProvider: (profile) => electron_1.ipcRenderer.invoke('sd:test-provider', profile),
    listDisplays: () => electron_1.ipcRenderer.invoke('sd:list-displays'),
    getPermissions: () => electron_1.ipcRenderer.invoke('sd:get-permissions'),
    openPermissionSettings: (target) => electron_1.ipcRenderer.invoke('sd:open-permission-settings', target),
    openExternal: (url) => electron_1.ipcRenderer.invoke('sd:open-external', url),
    startSession: () => electron_1.ipcRenderer.invoke('sd:start-session'),
    stopSession: (reason) => electron_1.ipcRenderer.invoke('sd:stop-session', reason),
    sendUserText: (text, source) => electron_1.ipcRenderer.invoke('sd:send-user-text', text, source),
    interrupt: (reason) => electron_1.ipcRenderer.invoke('sd:interrupt', reason),
    setMode: (mode) => electron_1.ipcRenderer.invoke('sd:set-mode', mode),
    setInputMode: (mode) => electron_1.ipcRenderer.invoke('sd:set-input-mode', mode),
    setReplyMode: (mode) => electron_1.ipcRenderer.invoke('sd:set-reply-mode', mode),
    setMuted: (muted) => electron_1.ipcRenderer.invoke('sd:set-muted', muted),
    setSpeeds: (patch) => electron_1.ipcRenderer.invoke('sd:set-speeds', patch),
    resolveConfirmation: (id, decision) => electron_1.ipcRenderer.invoke('sd:resolve-confirm', id, decision),
    dismissAnnotation: (id) => electron_1.ipcRenderer.invoke('sd:dismiss-annotation', id),
    clearAnnotations: () => electron_1.ipcRenderer.invoke('sd:clear-annotations'),
    setOverlayInteractive: (interactive) => electron_1.ipcRenderer.invoke('sd:overlay-interactive', interactive),
    sendAudioChunk: (pcm16Base64, sampleRate) => electron_1.ipcRenderer.invoke('sd:send-audio-chunk', pcm16Base64, sampleRate),
    commitAudio: () => electron_1.ipcRenderer.invoke('sd:commit-audio'),
    addMemory: (text) => electron_1.ipcRenderer.invoke('sd:add-memory', text),
    deleteMemory: (id) => electron_1.ipcRenderer.invoke('sd:delete-memory', id),
    resetMemory: () => electron_1.ipcRenderer.invoke('sd:reset-memory'),
    openSettings: () => electron_1.ipcRenderer.invoke('sd:open-settings'),
    hideHud: () => electron_1.ipcRenderer.invoke('sd:hide-hud'),
    setHudExpanded: (expanded) => electron_1.ipcRenderer.invoke('sd:set-hud-expanded', expanded),
    setHudHeight: (heightPx) => electron_1.ipcRenderer.invoke('sd:set-hud-height', heightPx),
    onSnapshot: (cb) => {
        const listener = (_, snap) => cb(snap);
        electron_1.ipcRenderer.on('sd:snapshot', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:snapshot', listener);
    },
    onSettings: (cb) => {
        const listener = (_, s) => cb(s);
        electron_1.ipcRenderer.on('sd:settings', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:settings', listener);
    },
    onAudioOutput: (cb) => {
        const listener = (_, pcm, rate) => cb(pcm, rate);
        electron_1.ipcRenderer.on('sd:audio-output', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:audio-output', listener);
    },
    onSpeakText: (cb) => {
        const listener = (_, text) => cb(text);
        electron_1.ipcRenderer.on('sd:speak-text', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:speak-text', listener);
    },
    onStopAudio: (cb) => {
        const listener = () => cb();
        electron_1.ipcRenderer.on('sd:stop-audio', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:stop-audio', listener);
    },
    onTriggerEscape: (cb) => {
        const listener = () => cb();
        electron_1.ipcRenderer.on('sd:trigger-escape', listener);
        return () => electron_1.ipcRenderer.removeListener('sd:trigger-escape', listener);
    },
};
electron_1.contextBridge.exposeInMainWorld('spacedive', api);
//# sourceMappingURL=preload.js.map