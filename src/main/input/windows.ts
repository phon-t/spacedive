import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, computeContinuousDragSteps, normToPhysicalPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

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

export const WINDOWS_PS_BOOTSTRAP = `
if (-not ('SDInput' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public class SDInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void ClickAt(int x, int y, int downFlag, int upFlag, int repeat, bool parkUser) {
    POINT orig = new POINT();
    bool hasOrig = parkUser && GetCursorPos(out orig);
    uint dFlag = (uint)downFlag;
    uint uFlag = (uint)upFlag;
    SetCursorPos(x, y);
    Thread.Sleep(6);
    try {
      for (int i = 0; i < repeat; i++) {
        mouse_event(dFlag, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(8);
        mouse_event(uFlag, 0, 0, 0, UIntPtr.Zero);
        if (i < repeat - 1) Thread.Sleep(42);
      }
    } finally {
      if (hasOrig) {
        Thread.Sleep(4);
        SetCursorPos(orig.X, orig.Y);
      }
    }
  }

  public static void ScrollAt(int x, int y, int dx, int dy, bool parkUser) {
    POINT orig = new POINT();
    bool hasOrig = parkUser && GetCursorPos(out orig);
    SetCursorPos(x, y);
    Thread.Sleep(4);
    try {
      if (dy != 0) mouse_event(0x0800u, 0, 0, dy, UIntPtr.Zero);
      if (dx != 0) mouse_event(0x1000u, 0, 0, dx, UIntPtr.Zero);
    } finally {
      if (hasOrig) {
        Thread.Sleep(4);
        SetCursorPos(orig.X, orig.Y);
      }
    }
  }

  public static void DragLine(int x1, int y1, int x2, int y2, int steps, int totalMs, bool parkUser) {
    POINT orig = new POINT();
    bool hasOrig = parkUser && GetCursorPos(out orig);
    int safeSteps = Math.Max(24, Math.Min(240, steps));
    int safeTotalMs = Math.Max(60, Math.Min(1800, totalMs));
    SetCursorPos(x1, y1);
    Thread.Sleep(12);
    mouse_event(0x0002u, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(10);
    try {
      Stopwatch sw = Stopwatch.StartNew();
      for (int i = 1; i <= safeSteps; i++) {
        int cx = x1 + (int)Math.Round((double)(x2 - x1) * i / safeSteps);
        int cy = y1 + (int)Math.Round((double)(y2 - y1) * i / safeSteps);
        SetCursorPos(cx, cy);
        double targetMs = (double)safeTotalMs * i / safeSteps;
        while (sw.Elapsed.TotalMilliseconds < targetMs) {
          double rem = targetMs - sw.Elapsed.TotalMilliseconds;
          if (rem >= 16) Thread.Sleep(1);
          else Thread.SpinWait(120);
        }
      }
      Thread.Sleep(12);
    } finally {
      mouse_event(0x0004u, 0, 0, 0, UIntPtr.Zero);
      if (hasOrig) {
        Thread.Sleep(6);
        SetCursorPos(orig.X, orig.Y);
      }
    }
  }

  public static void DragPath(int[] xs, int[] ys, int totalMs, bool parkUser) {
    if (xs == null || ys == null || xs.Length < 2 || xs.Length != ys.Length) return;
    POINT orig = new POINT();
    bool hasOrig = parkUser && GetCursorPos(out orig);
    int safeTotalMs = Math.Max(90, Math.Min(2600, totalMs));
    SetCursorPos(xs[0], ys[0]);
    Thread.Sleep(12);
    mouse_event(0x0002u, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(10);
    try {
      int segs = xs.Length - 1;
      int stepsPerSeg = Math.Max(6, Math.Min(32, 160 / segs));
      int totalSteps = segs * stepsPerSeg;
      Stopwatch sw = Stopwatch.StartNew();
      int stepIdx = 0;
      for (int s = 0; s < segs; s++) {
        int x1 = xs[s];
        int y1 = ys[s];
        int x2 = xs[s + 1];
        int y2 = ys[s + 1];
        for (int i = 1; i <= stepsPerSeg; i++) {
          stepIdx++;
          int cx = x1 + (int)Math.Round((double)(x2 - x1) * i / stepsPerSeg);
          int cy = y1 + (int)Math.Round((double)(y2 - y1) * i / stepsPerSeg);
          SetCursorPos(cx, cy);
          double targetMs = (double)safeTotalMs * stepIdx / totalSteps;
          while (sw.Elapsed.TotalMilliseconds < targetMs) {
            double rem = targetMs - sw.Elapsed.TotalMilliseconds;
            if (rem >= 16) Thread.Sleep(1);
            else Thread.SpinWait(120);
          }
        }
      }
      Thread.Sleep(12);
    } finally {
      mouse_event(0x0004u, 0, 0, 0, UIntPtr.Zero);
      if (hasOrig) {
        Thread.Sleep(6);
        SetCursorPos(orig.X, orig.Y);
      }
    }
  }
}
"@ -ErrorAction Stop
}
[SDInput]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::WriteLine('__SD_READY__')
`;

/**
 * Windows input driver using a lazy PERSISTENT PowerShell worker + user32.dll (DPI-aware).
 * Compiles SDInput & loads System.Windows.Forms ONCE per session instead of spawning a new
 * PowerShell + csc.exe compiler on every single click/key/move (~500-1800ms -> ~8-18ms).
 * Supports atomic Parked Pointer mode so SpaceDive clicks never hijack the user's real cursor.
 */
export class WindowsInputDriver implements InputDriver {
  readonly name = 'windows-user32-persistent';
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerReady = false;
  private stdoutBuf = '';
  private stderrBuf = '';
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
    this.stderrBuf = '';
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
          const detail = this.stderrBuf.trim().slice(0, 240);
          this.killWorker();
          reject(new Error(`Windows input worker startup timed out.${detail ? ` ${detail}` : ''}`));
        }
      }, 15_000);

      const onErrData = (chunk: Buffer) => {
        this.stderrBuf = (this.stderrBuf + chunk.toString('utf8')).slice(-2000);
      };
      const onData = (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString('utf8');
        if (!settled && this.stdoutBuf.includes('__SD_BOOT_ERR__')) {
          settled = true;
          clearTimeout(timer);
          const msg = this.stdoutBuf.slice(this.stdoutBuf.indexOf('__SD_BOOT_ERR__') + '__SD_BOOT_ERR__'.length).trim().slice(0, 260);
          this.killWorker();
          reject(new Error(`Windows input worker failed to initialize: ${msg || this.stderrBuf.trim().slice(0, 200)}`));
          return;
        }
        if (!settled && this.stdoutBuf.includes('__SD_READY__')) {
          settled = true;
          clearTimeout(timer);
          this.workerReady = true;
          this.stdoutBuf = this.stdoutBuf.slice(this.stdoutBuf.indexOf('__SD_READY__') + '__SD_READY__'.length);
          proc.stdout.off('data', onData);
          resolve(proc);
        }
      };
      proc.stderr.on('data', onErrData);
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
          const detail = this.stderrBuf.trim().slice(0, 240);
          this.killWorker();
          reject(new Error(`Windows input worker exited during startup.${detail ? ` ${detail}` : ''}`));
        } else {
          this.worker = null;
          this.workerReady = false;
        }
      });

      const bootScript = `try {\r\n${WINDOWS_PS_BOOTSTRAP.replace(/\r?\n/g, '\r\n')}\r\n} catch { [Console]::WriteLine('__SD_BOOT_ERR__ ' + ($_.Exception.Message -replace '[\\r\\n]+', ' ')) }`;
      const bootB64 = Buffer.from(bootScript, 'utf8').toString('base64');
      proc.stdin.write(
        `Invoke-Expression ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${bootB64}')))\n`,
      );
    });
  }

  private lastBootError?: string;

  /** Pre-warms the persistent PowerShell + user32 worker in the background while the model thinks. */
  warmUp(): void {
    if (process.platform !== 'win32' || this.workerReady || this.worker) return;
    void this.ensureWorker()
      .then(() => {
        this.lastBootError = undefined;
      })
      .catch((err) => {
        this.lastBootError = err instanceof Error ? err.message : String(err);
      });
  }

  getWorkerStatus(): { status: 'ready' | 'warming' | 'idle' | 'error' | 'n/a'; detail?: string } {
    if (process.platform !== 'win32') return { status: 'n/a', detail: `Platform is ${process.platform}` };
    if (this.workerReady && this.worker && !this.worker.killed) {
      return { status: 'ready', detail: `Persistent user32 worker active (pid=${this.worker.pid ?? 'ok'})` };
    }
    if (this.worker && !this.worker.killed) {
      return { status: 'warming', detail: 'Compiling & warming user32 P/Invoke worker…' };
    }
    if (this.lastBootError) {
      return { status: 'error', detail: this.lastBootError };
    }
    return { status: 'idle', detail: 'Worker starts on first action or warmUp()' };
  }

  async testWorker(): Promise<{ ok: boolean; status: string; latencyMs: number; message: string }> {
    const t0 = Date.now();
    if (process.platform !== 'win32') {
      return { ok: true, status: 'n/a', latencyMs: 0, message: `Not on Windows (${process.platform}).` };
    }
    try {
      await this.ensureWorker();
      this.lastBootError = undefined;
      const dt = Date.now() - t0;
      return { ok: true, status: 'ready', latencyMs: dt, message: `Windows user32 worker ready (${dt}ms).` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastBootError = msg;
      return { ok: false, status: 'error', latencyMs: Date.now() - t0, message: msg };
    }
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
          const errIdx = localBuf.indexOf(errToken);
          if (errIdx >= 0) {
            const nl = localBuf.indexOf('\n', errIdx);
            if (nl >= 0) {
              const detail = localBuf.slice(errIdx + errToken.length, nl).replace(/^[:\s]+/, '').trim();
              finish(new Error(detail ? `Windows input failed: ${detail}` : 'Windows input action failed.'));
            }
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

        const cmd = `try { $s = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); Invoke-Expression $s; [Console]::WriteLine('${token}') } catch { [Console]::WriteLine('${errToken}:' + ($_.Exception.Message -replace '[\\r\\n]+', ' ')) }\n`;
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
    const park = opts.pointerMode !== 'system' ? '$true' : '$false';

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
        await this.runPs(
          `[SDInput]::ClickAt(${x}, ${y}, ${down}, ${up}, ${repeat}, ${park})`,
          opts.signal,
        );
        break;
      }
      case 'drag': {
        const start = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToPhysicalPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = computeContinuousDragSteps(start, end, 180);
        const totalMs = Math.max(120, Math.min(900, Math.round(opts.dragDurationMs || 260)));
        await this.runPs(
          `[SDInput]::DragLine(${start.x}, ${start.y}, ${end.x}, ${end.y}, ${steps}, ${totalMs}, ${park})`,
          opts.signal,
        );
        break;
      }
      case 'drag_path': {
        const pts = (action.points ?? []).slice(0, 48).map((pt) => normToPhysicalPx(pt.x, pt.y, display));
        if (pts.length < 2) break;
        const xs = pts.map((p) => p.x).join(',');
        const ys = pts.map((p) => p.y).join(',');
        const totalMs = Math.max(160, Math.min(1800, Math.round((opts.dragDurationMs || 240) * Math.min(3.5, 1 + pts.length * 0.14))));
        await this.runPs(
          `[SDInput]::DragPath([int[]]@(${xs}), [int[]]@(${ys}), ${totalMs}, ${park})`,
          opts.signal,
        );
        break;
      }
      case 'scroll': {
        const { x, y } = normToPhysicalPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const dy = Number.isFinite(action.dy) ? Math.round(-(action.dy ?? 0) * 120) : 0;
        const dx = Number.isFinite(action.dx) ? Math.round((action.dx ?? 0) * 120) : 0;
        await this.runPs(
          `[SDInput]::ScrollAt(${x}, ${y}, ${dx}, ${dy}, ${park})`,
          opts.signal,
        );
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
              Start-Sleep -Milliseconds 10
              [System.Windows.Forms.SendKeys]::SendWait('^v')
              Start-Sleep -Milliseconds 35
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
            Start-Sleep -Milliseconds 15
            [SDInput]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
          `, opts.signal);
        } else {
          const mapped = mapKeyToSendKeys(lower).replace(/'/g, "''");
          await this.runPs(`[System.Windows.Forms.SendKeys]::SendWait('${mapped}')`, opts.signal);
        }
        break;
      }
      case 'key_burst': {
        const keys = (action.keys ?? []).slice(0, 32);
        if (keys.length === 0) break;
        const delayMs = Math.max(10, Math.min(300, Math.round(action.intervalMs ?? 28)));
        const lines = keys.map((k) => {
          const mapped = mapKeyToSendKeys(k).replace(/'/g, "''");
          return `[System.Windows.Forms.SendKeys]::SendWait('${mapped}'); Start-Sleep -Milliseconds ${delayMs}`;
        });
        await this.runPs(lines.join('\n'), opts.signal);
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
              Start-Sleep -Milliseconds 12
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
