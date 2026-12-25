import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, normToDisplayPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

const execFileAsync = promisify(execFile);

function escapeSendKeys(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, '{$&}');
}

function mapKeyToSendKeys(key: string): string {
  const lower = key.trim().toLowerCase();
  const map: Record<string, string> = {
    enter: '{ENTER}',
    return: '{ENTER}',
    tab: '{TAB}',
    esc: '{ESC}',
    escape: '{ESC}',
    backspace: '{BACKSPACE}',
    delete: '{DELETE}',
    up: '{UP}',
    down: '{DOWN}',
    left: '{LEFT}',
    right: '{RIGHT}',
    home: '{HOME}',
    end: '{END}',
    pageup: '{PGUP}',
    pagedown: '{PGDN}',
    space: ' ',
  };
  return map[lower] ?? escapeSendKeys(key);
}

/**
 * Windows input driver using PowerShell + user32.dll (SetCursorPos, mouse_event)
 * and System.Windows.Forms.SendKeys. Zero native C++ build steps required.
 */
export class WindowsInputDriver implements InputDriver {
  readonly name = 'windows-user32-ps';

  async isAvailable(): Promise<boolean> {
    return process.platform === 'win32';
  }

  private async runPs(script: string): Promise<void> {
    const wrapped = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SDInput {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
}
"@ -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Windows.Forms
${script}
`;
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped],
      { timeout: 12000 },
    );
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    checkAborted(opts.signal);

    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.runPs(`[SDInput]::SetCursorPos(${x}, ${y}) | Out-Null`);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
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
        `);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = 10;
        const stepMs = Math.max(8, Math.round(opts.dragDurationMs / steps));
        await this.runPs(`
          [SDInput]::SetCursorPos(${start.x}, ${start.y}) | Out-Null
          [SDInput]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          for ($i = 1; $i -le ${steps}; $i++) {
            $cx = [int](${start.x} + (${end.x} - ${start.x}) * $i / ${steps})
            $cy = [int](${start.y} + (${end.y} - ${start.y}) * $i / ${steps})
            [SDInput]::SetCursorPos($cx, $cy) | Out-Null
            Start-Sleep -Milliseconds ${stepMs}
          }
          [SDInput]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        `);
        break;
      }
      case 'scroll': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const deltaY = Math.round(-(action.dy ?? 0) * 120);
        await this.runPs(`
          [SDInput]::SetCursorPos(${x}, ${y}) | Out-Null
          [SDInput]::mouse_event(0x0800, 0, 0, ${deltaY}, [UIntPtr]::Zero)
        `);
        break;
      }
      case 'type_text': {
        const safe = escapeSendKeys(action.text ?? '').replace(/'/g, "''");
        await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${safe}')`);
        break;
      }
      case 'press_key': {
        const mapped = mapKeyToSendKeys(action.key ?? 'enter').replace(/'/g, "''");
        await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${mapped}')`);
        break;
      }
      case 'hotkey': {
        const keys = (action.keys ?? []).map((k) => k.trim().toLowerCase());
        let prefix = '';
        let main = '';
        for (const k of keys) {
          if (k === 'ctrl' || k === 'control') prefix += '^';
          else if (k === 'shift') prefix += '+';
          else if (k === 'alt' || k === 'option') prefix += '%';
          else if (k === 'cmd' || k === 'meta' || k === 'win') prefix += '^';
          else main = mapKeyToSendKeys(k);
        }
        const combo = `${prefix}${main}`.replace(/'/g, "''");
        await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${combo}')`);
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }
}
