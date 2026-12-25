"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WindowsInputDriver = void 0;
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const types_1 = require("./types");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
function escapeSendKeys(text) {
    return text.replace(/[+^%~(){}[\]]/g, '{$&}').replace(/\r?\n/g, '{ENTER}').replace(/\t/g, '{TAB}');
}
function mapKeyToSendKeys(key) {
    const lower = key.trim().toLowerCase();
    const map = {
        enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
        backspace: '{BACKSPACE}', delete: '{DELETE}', insert: '{INS}', capslock: '{CAPSLOCK}',
        printscreen: '{PRTSC}',
        up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
        home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
        space: ' ',
        f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
        f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}',
    };
    return map[lower] ?? escapeSendKeys(key);
}
/**
 * Windows input driver using PowerShell + user32.dll with SetProcessDPIAware()
 * so coordinates match scaled (125%/150%/200%) displays 1:1.
 * Fixes cmd/meta/win hotkey handling (real LWin VK 0x5B instead of Ctrl).
 */
class WindowsInputDriver {
    name = 'windows-user32-dpi-aware';
    async isAvailable() {
        return process.platform === 'win32';
    }
    async runPs(script, signal) {
        const wrapped = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SDInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@ -ErrorAction SilentlyContinue
[SDInput]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
${script}
`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped], { timeout: 12000, signal });
    }
    async execute(action, display, opts) {
        (0, types_1.checkAborted)(opts.signal);
        switch (action.type) {
            case 'move_mouse': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.runPs(`[SDInput]::SetCursorPos(${x}, ${y}) | Out-Null`, opts.signal);
                break;
            }
            case 'click':
            case 'double_click':
            case 'right_click':
            case 'middle_click': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const down = action.type === 'right_click' ? '0x0008' : action.type === 'middle_click' ? '0x0020' : '0x0002';
                const up = action.type === 'right_click' ? '0x0010' : action.type === 'middle_click' ? '0x0040' : '0x0004';
                const repeat = action.type === 'double_click' ? 2 : 1;
                await this.runPs(`
          [SDInput]::SetCursorPos(${x}, ${y}) | Out-Null
          Start-Sleep -Milliseconds 18
          for ($i = 0; $i -lt ${repeat}; $i++) {
            [SDInput]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 20
            [SDInput]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)
            if ($i -lt ${repeat - 1}) { Start-Sleep -Milliseconds 55 }
          }
        `, opts.signal);
                break;
            }
            case 'drag': {
                const start = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const end = (0, types_1.normToDisplayPx)(action.endX ?? 0.5, action.endY ?? 0.5, display);
                const steps = 10;
                const stepMs = Math.max(8, Math.round(opts.dragDurationMs / steps));
                await this.runPs(`
          [SDInput]::SetCursorPos(${start.x}, ${start.y}) | Out-Null
          [SDInput]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          try {
            for ($i = 1; $i -le ${steps}; $i++) {
              $cx = [int](${start.x} + (${end.x} - ${start.x}) * $i / ${steps})
              $cy = [int](${start.y} + (${end.y} - ${start.y}) * $i / ${steps})
              [SDInput]::SetCursorPos($cx, $cy) | Out-Null
              Start-Sleep -Milliseconds ${stepMs}
            }
          } finally {
            [SDInput]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
          }
        `, opts.signal);
                break;
            }
            case 'scroll': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const dy = Number.isFinite(action.dy) ? Math.round(-(action.dy ?? 0) * 120) : 0;
                const dx = Number.isFinite(action.dx) ? Math.round((action.dx ?? 0) * 120) : 0;
                await this.runPs(`
          [SDInput]::SetCursorPos(${x}, ${y}) | Out-Null
          if (${dy} -ne 0) { [SDInput]::mouse_event(0x0800, 0, 0, ${dy}, [UIntPtr]::Zero) }
          if (${dx} -ne 0) { [SDInput]::mouse_event(0x1000, 0, 0, ${dx}, [UIntPtr]::Zero) }
        `, opts.signal);
                break;
            }
            case 'type_text': {
                if (!action.text)
                    break;
                const safe = escapeSendKeys(action.text).replace(/'/g, "''");
                await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${safe}')`, opts.signal);
                break;
            }
            case 'press_key': {
                const lower = (action.key ?? 'enter').trim().toLowerCase();
                if (lower === 'win' || lower === 'super' || lower === 'meta' || lower === 'cmd') {
                    await this.runPs(`
            [SDInput]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 20
            [SDInput]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
          `, opts.signal);
                }
                else {
                    const mapped = mapKeyToSendKeys(lower).replace(/'/g, "''");
                    await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${mapped}')`, opts.signal);
                }
                break;
            }
            case 'hotkey': {
                const keys = (action.keys ?? []).map((k) => k.trim().toLowerCase());
                const useWin = keys.some((k) => k === 'win' || k === 'super' || k === 'meta');
                let prefix = '';
                let main = '';
                for (const k of keys) {
                    if (k === 'ctrl' || k === 'control' || k === 'cmd' || k === 'command')
                        prefix += '^';
                    else if (k === 'shift')
                        prefix += '+';
                    else if (k === 'alt' || k === 'option')
                        prefix += '%';
                    else if (k === 'win' || k === 'super' || k === 'meta')
                        continue;
                    else
                        main = mapKeyToSendKeys(k);
                }
                const combo = `${prefix}${main}`.replace(/'/g, "''");
                if (useWin) {
                    await this.runPs(`
            [SDInput]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
            try {
              Start-Sleep -Milliseconds 15
              if ('${combo}') { [System.Windows.Forms.SendKeys]::SendWait('${combo}') }
            } finally {
              [SDInput]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
            }
          `, opts.signal);
                }
                else {
                    await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${combo}')`, opts.signal);
                }
                break;
            }
            case 'wait':
                await (0, types_1.sleepAbortable)(action.durationMs ?? 300, opts.signal);
                break;
        }
    }
}
exports.WindowsInputDriver = WindowsInputDriver;
//# sourceMappingURL=windows.js.map