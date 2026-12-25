"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkPermissions = checkPermissions;
exports.openSystemPermissionSettings = openSystemPermissionSettings;
const electron_1 = require("electron");
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
async function binaryExists(name) {
    try {
        await execFileAsync('which', [name], { timeout: 2000 });
        return true;
    }
    catch {
        return false;
    }
}
async function checkPermissions(activeInputBackend) {
    const platform = process.platform;
    const notes = [];
    if (platform === 'darwin') {
        const screen = electron_1.systemPreferences.getMediaAccessStatus('screen');
        const mic = electron_1.systemPreferences.getMediaAccessStatus('microphone');
        const trusted = electron_1.systemPreferences.isTrustedAccessibilityClient(false);
        if (screen !== 'granted')
            notes.push('Grant Screen Recording so SpaceDive can see your display.');
        if (!trusted)
            notes.push('Grant Accessibility so SpaceDive can click and type in Act mode.');
        if (mic !== 'granted')
            notes.push('Grant Microphone access to use real-time voice control.');
        return {
            platform,
            displayServer: 'aqua',
            screenRecording: screen === 'granted' ? 'granted' : screen === 'denied' ? 'denied' : 'not-determined',
            accessibility: trusted ? 'granted' : 'denied',
            microphone: mic === 'granted' ? 'granted' : mic === 'denied' ? 'denied' : 'not-determined',
            inputBackend: activeInputBackend,
            notes,
        };
    }
    if (platform === 'win32') {
        const mic = electron_1.systemPreferences.getMediaAccessStatus('microphone');
        if (mic !== 'granted')
            notes.push('Allow microphone access in Windows Privacy settings for voice mode.');
        notes.push('Ensure target apps are not running elevated (Admin) unless SpaceDive matches their privilege level.');
        return {
            platform,
            displayServer: 'windows',
            screenRecording: 'granted',
            accessibility: 'granted',
            microphone: mic === 'granted' ? 'granted' : mic === 'denied' ? 'denied' : 'not-determined',
            inputBackend: activeInputBackend,
            notes,
        };
    }
    const isWayland = process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);
    const hasXdo = await binaryExists('xdotool');
    const hasYdo = await binaryExists('ydotool');
    if (isWayland) {
        if (!hasYdo) {
            notes.push('Wayland detected: install ydotool (and run ydotoold) for native clicking and typing.');
        }
        notes.push('Wayland screen capture uses your desktop portal picker (xdg-desktop-portal).');
    }
    else if (!hasXdo) {
        notes.push('X11 detected: install xdotool (e.g. sudo apt install xdotool) for native desktop control.');
    }
    return {
        platform: 'linux',
        displayServer: isWayland ? 'wayland' : 'x11',
        screenRecording: 'granted',
        accessibility: hasXdo || hasYdo ? 'granted' : 'denied',
        microphone: 'unknown',
        inputBackend: activeInputBackend,
        notes,
    };
}
async function openSystemPermissionSettings(target) {
    if (process.platform === 'darwin') {
        const pane = target === 'screen'
            ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
            : target === 'accessibility'
                ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
                : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
        await electron_1.shell.openExternal(pane);
        return;
    }
    if (process.platform === 'win32') {
        const uri = target === 'mic'
            ? 'ms-settings:privacy-microphone'
            : target === 'screen'
                ? 'ms-settings:privacy-graphicscaptureprogrammatic'
                : 'ms-settings:easeofaccess';
        await electron_1.shell.openExternal(uri);
    }
}
//# sourceMappingURL=permissions.js.map