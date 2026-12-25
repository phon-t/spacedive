import { shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PermissionStatus, Platform } from '../shared/types';

const execFileAsync = promisify(execFile);

async function binaryExists(name: string): Promise<boolean> {
  try {
    await execFileAsync('which', [name], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export async function checkPermissions(activeInputBackend: string): Promise<PermissionStatus> {
  const platform = process.platform as Platform;
  const notes: string[] = [];

  if (platform === 'darwin') {
    const screen = systemPreferences.getMediaAccessStatus('screen');
    const mic = systemPreferences.getMediaAccessStatus('microphone');
    const trusted = systemPreferences.isTrustedAccessibilityClient(false);
    if (screen !== 'granted') notes.push('Grant Screen Recording so SpaceDive can see your display.');
    if (!trusted) notes.push('Grant Accessibility so SpaceDive can click and type in Act mode.');
    if (mic !== 'granted') notes.push('Grant Microphone access to use real-time voice control.');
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
    const mic = systemPreferences.getMediaAccessStatus('microphone');
    if (mic !== 'granted') notes.push('Allow microphone access in Windows Privacy settings for voice mode.');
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

  const isWayland =
    process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);
  const hasXdo = await binaryExists('xdotool');
  const hasYdo = await binaryExists('ydotool');

  if (isWayland) {
    if (!hasYdo) {
      notes.push('Wayland detected: install ydotool (and run ydotoold) for native clicking and typing.');
    }
    notes.push('Wayland screen capture uses your desktop portal picker (xdg-desktop-portal).');
  } else if (!hasXdo) {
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

export async function openSystemPermissionSettings(target: 'screen' | 'accessibility' | 'mic'): Promise<void> {
  if (process.platform === 'darwin') {
    const pane =
      target === 'screen'
        ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
        : target === 'accessibility'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
    await shell.openExternal(pane);
    return;
  }
  if (process.platform === 'win32') {
    const uri =
      target === 'mic'
        ? 'ms-settings:privacy-microphone'
        : target === 'screen'
          ? 'ms-settings:privacy-graphicscaptureprogrammatic'
          : 'ms-settings:easeofaccess';
    await shell.openExternal(uri);
  }
}
