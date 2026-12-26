import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, normToPhysicalPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

function escapeSendKeys(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, '{$&}').replace(/\r?\n/g, '{ENTER}').replace(/\t/g, '{TAB}');
}

function mapKeyToSendKeys(key: string): string {
  const lower = key.trim().toLowerCase();
  const map: Record<string, string> = {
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

const PS_BOOTSTRAP = `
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
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::WriteLine('__SD_READY__')
`;

/**
 * Windows input driver using a lazy PERSISTENT PowerShell worker + user32.dll (DPI-aware).
 * Compiles SDInput & loads System.Windows.Forms ONCE per session instead of spawning a new
 * PowerShell + csc.exe compiler on every single click/key/move (~500-1800ms -> ~15-30ms).
 */
export class WindowsInputDriver implements InputDriver {
  readonly name = 'windows-user32-persistent';
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerReady = false;
  private stdoutBuf = '';
  private queue: Promise<void> = Promise.resolve();
  private seq = 0;

  async isAvailable(): Promise<boolean> {
    return process.platform === 'win32';
  }

  private killWorker(): void {
    if (this.worker) {
      try {
        this.worker.kill();
      } catch {
        // Ignore teardown errors
      }
    }
    this.worker = null;
    this.workerReady = false;
    this.stdoutBuf = '';
  }

  private ensureWorker(): Promise<ChildProcessWithoutNullStreams> {
    if (this.worker && !this.worker.killed && this.worker.exitCode === null && this.workerReady) {
      return Promise.resolve(this.worker);
    }
    this.killWorker();

    return new Promise((resolve, reject) => {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      );
      this.worker = proc;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.killWorker();
          reject(new Error('Windows input worker startup timed out.'));
        }
      }, 15_000);

      const onData = (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString('utf8');
        if (!settled && this.stdoutBuf.includes('__SD_READY__')) {
          settled = true;
          clearTimeout(timer);
          this.workerReady = true;
          this.stdoutBuf = this.stdoutBuf.slice(this.stdoutBuf.indexOf('__SD_READY__') + '__SD_READY__'.length);
          proc.stdout.off('data', onData);
          resolve(proc);
        }
      };
      proc.stdout.on('data', onData);
      proc.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.killWorker();
          reject(err);
        }
      });
      proc.once('exit', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.killWorker();
          reject(new Error('Windows input worker exited during startup.'));
        } else {
          this.worker = null;
          this.workerReady = false;
        }
      });

      proc.stdin.write(`${PS_BOOTSTRAP}\n`);
    });
  }

  private runPs(script: string, signal?: AbortSignal): Promise<void> {
    const task = this.queue.then(async () => {
      checkAborted(signal ?? new AbortController().signal);
      const proc = await this.ensureWorker();
      const token = `__SD_DONE_${++this.seq}__`;
      const errToken = `__SD_ERR_${this.seq}__`;
      const encoded = Buffer.from(script, 'utf8').toString('base64');

      await new Promise<void>((resolve, reject) => {
        let localBuf = '';
        let done = false;
        const finish = (err?: Error) => {
          if (done) return;
          done = true;
          clearTimeout(timeout);
          proc.stdout.off('data', onData);
          proc.off('exit', onExit);
          signal?.removeEventListener('abort', onAbort);
          if (err) reject(err);
          else resolve();
        };
        const onData = (chunk: Buffer) => {
          localBuf += chunk.toString('utf8');
          if (localBuf.includes(errToken)) {
            finish(new Error('Windows input action failed.'));
          } else if (localBuf.includes(token)) {
            finish();
          }
        };
        const onExit = () => finish(new Error('Windows input worker exited unexpectedly.'));
        const onAbort = () => {
          this.killWorker();
          finish(new Error('Aborted'));
        };
        const timeout = setTimeout(() => {
          this.killWorker();
          finish(new Error('Windows input action timed out.'));
        }, 12_000);

        proc.stdout.on('data', onData);
        proc.once('exit', onExit);
        signal?.addEventListener('abort', onAbort, { once: true });

        const cmd = `try { $s = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); Invoke-Expression $s; [Console]::WriteLine('${token}') } catch { [Console]::WriteLine('${errToken}') }\n`;
        proc.stdin.write(cmd);
      });
    });

    // Keep queue alive even after a failed action
    this.queue = task.catch(() => {});
    return task;
  }

  dispose(): void {
    this.killWorker();
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    checkAborted(opts.signal);

    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.runPs(`[SDInput]::SetCursorPos(${x}, ${y}) | Out-Null`, opts.signal);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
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
        const start = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToPhysicalPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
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
        const { x, y } = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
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
        if (!action.text) break;
        const text = action.text;
        const needsPaste = text.length > 4 || /[^\x20-\x7E]|[+^%~(){}[\]]/.test(text);
        if (needsPaste) {
          const b64 = Buffer.from(text, 'utf8').toString('base64');
          await this.runPs(`
            $hasText = $false
            $prevClip = ''
            try {
              if ([System.Windows.Forms.Clipboard]::ContainsText()) {
                $prevClip = [System.Windows.Forms.Clipboard]::GetText()
                $hasText = $true
              }
            } catch {}
            $newText = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
            try {
              [System.Windows.Forms.Clipboard]::SetText($newText)
              Start-Sleep -Milliseconds 12
              [System.Windows.Forms.SendKeys]::SendWait('^v')
              Start-Sleep -Milliseconds 45
            } catch {
              [System.Windows.Forms.SendKeys]::SendWait('${escapeSendKeys(text).replace(/'/g, "''")}')
            } finally {
              if ($hasText) {
                try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {}
              }
            }
          `, opts.signal);
        } else {
          const safe = escapeSendKeys(text).replace(/'/g, "''");
          await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${safe}')`, opts.signal);
        }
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
        } else {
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
          if (k === 'ctrl' || k === 'control' || k === 'cmd' || k === 'command') prefix += '^';
          else if (k === 'shift') prefix += '+';
          else if (k === 'alt' || k === 'option') prefix += '%';
          else if (k === 'win' || k === 'super' || k === 'meta') continue;
          else main = mapKeyToSendKeys(k);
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
        } else {
          await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${combo}')`, opts.signal);
        }
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }
}
