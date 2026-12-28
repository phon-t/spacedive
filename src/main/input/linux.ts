import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, computeContinuousDragSteps, normToDisplayPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

const execFileAsync = promisify(execFile);

function mapKeyToXdo(key: string): string {
  const map: Record<string, string> = {
    enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape',
    tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete',
    insert: 'Insert', capslock: 'Caps_Lock',
    up: 'Up', down: 'Down', left: 'Left', right: 'Right',
    home: 'Home', end: 'End', pageup: 'Page_Up', pagedown: 'Page_Down',
    ctrl: 'Control_L', control: 'Control_L', shift: 'Shift_L',
    alt: 'Alt_L', option: 'Alt_L',
    cmd: 'Super_L', command: 'Super_L', meta: 'Super_L', super: 'Super_L', win: 'Super_L',
    f1: 'F1', f2: 'F2', f3: 'F3', f4: 'F4', f5: 'F5', f6: 'F6',
    f7: 'F7', f8: 'F8', f9: 'F9', f10: 'F10', f11: 'F11', f12: 'F12',
    '-': 'minus', '=': 'equal', '/': 'slash', '\\': 'backslash',
    '.': 'period', ',': 'comma', ';': 'semicolon', "'": 'apostrophe',
    '[': 'bracketleft', ']': 'bracketright', '`': 'grave',
  };
  const lower = key.trim().toLowerCase();
  return map[lower] ?? key;
}

const EVDEV_KEYCODES: Record<string, number> = {
  esc: 1, escape: 1, '1': 2, '2': 3, '3': 4, '4': 5, '5': 6, '6': 7, '7': 8, '8': 9, '9': 10, '0': 11,
  '-': 12, '=': 13, backspace: 14, tab: 15,
  q: 16, w: 17, e: 18, r: 19, t: 20, y: 21, u: 22, i: 23, o: 24, p: 25,
  enter: 28, return: 28, ctrl: 29, control: 29,
  a: 30, s: 31, d: 32, f: 33, g: 34, h: 35, j: 36, k: 37, l: 38,
  shift: 42, z: 44, x: 45, c: 46, v: 47, b: 48, n: 49, m: 50,
  alt: 56, option: 56, space: 57,
  f1: 59, f2: 60, f3: 61, f4: 62, f5: 63, f6: 64, f7: 65, f8: 66, f9: 67, f10: 68, f11: 87, f12: 88,
  home: 102, up: 103, pageup: 104, left: 105, right: 106, end: 107, down: 108, pagedown: 109,
  insert: 110, delete: 111, cmd: 125, command: 125, meta: 125, super: 125, win: 125,
};

async function hasBinary(bin: string): Promise<boolean> {
  try {
    await execFileAsync('which', [bin], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export function clampScrollPx(x: number, y: number, display: DisplayInfo, margin = 32): { x: number; y: number } {
  const safeMarginX = Math.min(margin, Math.floor(display.bounds.width / 8));
  const safeMarginY = Math.min(margin, Math.floor(display.bounds.height / 8));
  const minX = display.bounds.x + safeMarginX;
  const maxX = display.bounds.x + Math.max(safeMarginX, display.bounds.width - 1 - safeMarginX);
  const minY = display.bounds.y + safeMarginY;
  const maxY = display.bounds.y + Math.max(safeMarginY, display.bounds.height - 1 - safeMarginY);
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(x))),
    y: Math.max(minY, Math.min(maxY, Math.round(y))),
  };
}

export class LinuxInputDriver implements InputDriver {
  private backend: 'xdotool' | 'ydotool' | 'none' = 'none';
  private checked = false;

  get name(): string {
    return this.backend === 'none' ? 'linux-unavailable' : `linux-${this.backend}`;
  }

  async isAvailable(): Promise<boolean> {
    if (process.platform !== 'linux') return false;
    if (this.checked) return this.backend !== 'none';
    this.checked = true;

    const isWayland =
      process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);

    if (isWayland && (await hasBinary('ydotool'))) {
      this.backend = 'ydotool';
      return true;
    }
    if (await hasBinary('xdotool')) {
      this.backend = 'xdotool';
      return true;
    }
    if (await hasBinary('ydotool')) {
      this.backend = 'ydotool';
      return true;
    }
    this.backend = 'none';
    return false;
  }

  private async run(cmd: string, args: string[], signal?: AbortSignal): Promise<void> {
    await execFileAsync(cmd, args, { timeout: 8000, signal });
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    await this.isAvailable();
    if (this.backend === 'none') {
      throw new Error(
        'No Linux input backend found. Install xdotool (X11) or ydotool (Wayland), or enable dry-run mode.',
      );
    }

    checkAborted(opts.signal);

    if (this.backend === 'xdotool') {
      await this.executeXdotool(action, display, opts);
      return;
    }
    await this.executeYdotool(action, display, opts);
  }

  private async getXdoMouseLocation(signal?: AbortSignal): Promise<{ x: number; y: number } | null> {
    try {
      const { stdout } = await execFileAsync('xdotool', ['getmouselocation', '--shell'], { timeout: 1500, signal });
      const xm = stdout.match(/X=(-?\d+)/);
      const ym = stdout.match(/Y=(-?\d+)/);
      if (xm && ym) return { x: Number(xm[1]), y: Number(ym[1]) };
    } catch {
      // Non-fatal fallback
    }
    return null;
  }

  private async executeXdotool(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    const park = opts.pointerMode !== 'system';
    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)], opts.signal);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const orig = park ? await this.getXdoMouseLocation(opts.signal) : null;
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const button =
          action.type === 'right_click' ? '3' : action.type === 'middle_click' ? '2' : '1';
        const args =
          action.type === 'double_click'
            ? ['mousemove', '--sync', String(x), String(y), 'click', '--repeat', '2', '--delay', '55', button]
            : ['mousemove', '--sync', String(x), String(y), 'click', button];
        if (orig) {
          args.push('mousemove', String(orig.x), String(orig.y));
        }
        await this.run('xdotool', args, opts.signal);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = computeContinuousDragSteps(start, end, 120);
        const stepSec = Math.max(0.003, Math.min(0.015, opts.dragDurationMs / steps / 1000)).toFixed(3);
        const chain: string[] = [
          'mousemove', '--sync', String(start.x), String(start.y),
          'sleep', '0.030',
          'mousedown', '1',
          'sleep', '0.025',
        ];
        for (let i = 1; i <= steps; i++) {
          const ix = Math.round(start.x + ((end.x - start.x) * i) / steps);
          const iy = Math.round(start.y + ((end.y - start.y) * i) / steps);
          chain.push('sleep', stepSec, 'mousemove', '--sync', String(ix), String(iy));
        }
        chain.push('sleep', '0.030');
        chain.push('mouseup', '1');
        try {
          await this.run('xdotool', chain, opts.signal);
        } catch (dragErr) {
          // Retry once without --sync for canvases/software-rendered X11 VMs.
          const fallbackChain: string[] = [
            'mousemove', String(start.x), String(start.y),
            'mousedown', '1',
            'sleep', '0.030',
          ];
          const fbSteps = Math.min(steps, 48);
          for (let i = 1; i <= fbSteps; i++) {
            const ix = Math.round(start.x + ((end.x - start.x) * i) / fbSteps);
            const iy = Math.round(start.y + ((end.y - start.y) * i) / fbSteps);
            fallbackChain.push('sleep', '0.005', 'mousemove', String(ix), String(iy));
          }
          fallbackChain.push('sleep', '0.030', 'mouseup', '1');
          try {
            await this.run('xdotool', fallbackChain, opts.signal);
          } catch {
            throw dragErr;
          }
        } finally {
          // Guarantee button release if aborted mid-chain
          if (opts.signal.aborted) {
            await this.run('xdotool', ['mouseup', '1']).catch(() => undefined);
          }
        }
        break;
      }
      case 'drag_path': {
        const pts = (action.points ?? []).slice(0, 48).map((pt) => normToDisplayPx(pt.x, pt.y, display));
        if (pts.length < 2) break;
        const stepsPerSeg = Math.max(6, Math.min(24, Math.floor(120 / (pts.length - 1))));
        const totalSteps = (pts.length - 1) * stepsPerSeg;
        const stepSec = Math.max(0.003, Math.min(0.014, Math.max(160, opts.dragDurationMs * 1.4) / totalSteps / 1000)).toFixed(3);
        const chain: string[] = [
          'mousemove', '--sync', String(pts[0].x), String(pts[0].y),
          'sleep', '0.025',
          'mousedown', '1',
          'sleep', '0.020',
        ];
        for (let s = 0; s < pts.length - 1; s++) {
          const a = pts[s];
          const b = pts[s + 1];
          for (let i = 1; i <= stepsPerSeg; i++) {
            const ix = Math.round(a.x + ((b.x - a.x) * i) / stepsPerSeg);
            const iy = Math.round(a.y + ((b.y - a.y) * i) / stepsPerSeg);
            chain.push('sleep', stepSec, 'mousemove', '--sync', String(ix), String(iy));
          }
        }
        chain.push('sleep', '0.025', 'mouseup', '1');
        try {
          await this.run('xdotool', chain, opts.signal);
        } finally {
          if (opts.signal.aborted) {
            await this.run('xdotool', ['mouseup', '1']).catch(() => undefined);
          }
        }
        break;
      }
      case 'scroll': {
        const raw = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const { x, y } = clampScrollPx(raw.x, raw.y, display);
        const dy = Math.round(action.dy ?? 0);
        const dx = Math.round(action.dx ?? 0);
        const attempts: Array<() => Promise<void>> = [
          // 1) Fast batched xdotool scroll at clamped coords.
          async () => {
            const chain: string[] = ['mousemove', '--sync', String(x), String(y)];
            if (dy !== 0) {
              chain.push('click', '--repeat', String(Math.min(12, Math.max(1, Math.abs(dy)))), '--delay', '18', dy > 0 ? '5' : '4');
            }
            if (dx !== 0) {
              chain.push('click', '--repeat', String(Math.min(12, Math.max(1, Math.abs(dx)))), '--delay', '18', dx > 0 ? '7' : '6');
            }
            await this.run('xdotool', chain, opts.signal);
          },
          // 2) Fallback without --sync / --repeat (avoids X11 edge/scrollbar hangs at right edge).
          async () => {
            await this.run('xdotool', ['mousemove', String(x), String(y)], opts.signal);
            const yCount = Math.min(8, Math.abs(dy));
            const yBtn = dy > 0 ? '5' : '4';
            for (let i = 0; i < yCount; i++) {
              checkAborted(opts.signal);
              await this.run('xdotool', ['click', yBtn], opts.signal);
            }
            const xCount = Math.min(8, Math.abs(dx));
            const xBtn = dx > 0 ? '7' : '6';
            for (let i = 0; i < xCount; i++) {
              checkAborted(opts.signal);
              await this.run('xdotool', ['click', xBtn], opts.signal);
            }
          },
          // 3) Center-of-display wheel scroll fallback.
          async () => {
            const cx = Math.round(display.bounds.x + display.bounds.width * 0.5);
            const cy = Math.round(display.bounds.y + display.bounds.height * 0.5);
            await this.run('xdotool', ['mousemove', String(cx), String(cy)], opts.signal);
            if (dy !== 0) {
              await this.run(
                'xdotool',
                ['click', '--repeat', String(Math.min(6, Math.max(1, Math.abs(dy)))), '--delay', '25', dy > 0 ? '5' : '4'],
                opts.signal,
              );
            }
          },
          // 4) Keyboard scroll fallback (never crashes a task on stubborn X11 panes).
          async () => {
            if (dy !== 0) {
              const key = Math.abs(dy) >= 4 ? (dy > 0 ? 'Page_Down' : 'Page_Up') : (dy > 0 ? 'Down' : 'Up');
              const reps = Math.min(4, Math.max(1, Math.abs(dy) >= 4 ? 1 : Math.abs(dy)));
              await this.run('xdotool', ['key', '--clearmodifiers', '--repeat', String(reps), '--', key], opts.signal);
            } else if (dx !== 0) {
              await this.run('xdotool', ['key', '--clearmodifiers', '--', dx > 0 ? 'Right' : 'Left'], opts.signal);
            }
          },
        ];

        let lastErr: unknown;
        let succeeded = false;
        for (const fn of attempts) {
          checkAborted(opts.signal);
          try {
            await fn();
            succeeded = true;
            break;
          } catch (err) {
            if (opts.signal.aborted) throw err;
            lastErr = err;
          }
        }
        if (!succeeded && lastErr) {
          throw lastErr;
        }
        break;
      }
      case 'type_text': {
        const text = action.text ?? '';
        if (!text) break;
        await this.run(
          'xdotool',
          ['type', '--clearmodifiers', '--delay', String(opts.typeCharDelayMs), '--', text],
          opts.signal,
        );
        break;
      }
      case 'press_key': {
        const key = mapKeyToXdo(action.key ?? 'Enter');
        await this.run('xdotool', ['key', '--clearmodifiers', '--', key], opts.signal);
        break;
      }
      case 'key_burst': {
        const keys = (action.keys ?? []).slice(0, 32).map(mapKeyToXdo);
        if (keys.length === 0) break;
        const delayMs = Math.max(10, Math.min(300, Math.round(action.intervalMs ?? 28)));
        await this.run('xdotool', ['key', '--clearmodifiers', '--delay', String(delayMs), '--', ...keys], opts.signal);
        break;
      }
      case 'hotkey': {
        const keys = (action.keys ?? []).map(mapKeyToXdo);
        if (keys.length === 0) break;
        await this.run('xdotool', ['key', '--clearmodifiers', '--', keys.join('+')], opts.signal);
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }

  private async executeYdotool(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], opts.signal);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], opts.signal);
        checkAborted(opts.signal);
        const btn = action.type === 'right_click' ? '0xC1' : action.type === 'middle_click' ? '0xC2' : '0xC0';
        const args = action.type === 'double_click' ? ['click', '--repeat', '2', btn] : ['click', btn];
        await this.run('ydotool', args, opts.signal);
        break;
      }
      case 'scroll': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], opts.signal);
        const dy = -Math.round(action.dy ?? 0);
        const dx = Math.round(action.dx ?? 0);
        if (dy !== 0) {
          await this.run('ydotool', ['mousemove', '--wheel', '-y', String(dy)], opts.signal);
        }
        if (dx !== 0) {
          await this.run('ydotool', ['mousemove', '--wheel', '-x', String(dx)], opts.signal);
        }
        break;
      }
      case 'type_text': {
        const text = action.text ?? '';
        if (!text) break;
        await this.run('ydotool', ['type', '--key-delay', String(opts.typeCharDelayMs), '--', text], opts.signal);
        break;
      }
      case 'press_key': {
        const code = EVDEV_KEYCODES[(action.key ?? 'enter').trim().toLowerCase()];
        if (code === undefined) {
          throw new Error(`Unsupported Wayland ydotool key: "${action.key ?? ''}"`);
        }
        await this.run('ydotool', ['key', `${code}:1`, `${code}:0`], opts.signal);
        break;
      }
      case 'key_burst': {
        const codes = (action.keys ?? [])
          .slice(0, 32)
          .map((k) => EVDEV_KEYCODES[k.trim().toLowerCase()])
          .filter((c): c is number => c !== undefined);
        if (codes.length === 0) break;
        const seq = codes.flatMap((c) => [`${c}:1`, `${c}:0`]);
        const delayMs = Math.max(10, Math.min(300, Math.round(action.intervalMs ?? 28)));
        await this.run('ydotool', ['key', '-d', String(delayMs), ...seq], opts.signal);
        break;
      }
      case 'hotkey': {
        const codes = (action.keys ?? [])
          .map((k) => EVDEV_KEYCODES[k.trim().toLowerCase()])
          .filter((c): c is number => c !== undefined);
        if (codes.length === 0) {
          throw new Error(`Unsupported Wayland ydotool hotkey: ${(action.keys ?? []).join('+')}`);
        }
        const seq = [
          ...codes.map((c) => `${c}:1`),
          ...codes.slice().reverse().map((c) => `${c}:0`),
        ];
        await this.run('ydotool', ['key', ...seq], opts.signal);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = computeContinuousDragSteps(start, end, 80);
        const stepMs = Math.max(4, Math.min(16, Math.round(opts.dragDurationMs / steps)));
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(start.x), '-y', String(start.y)], opts.signal);
        await this.run('ydotool', ['click', '0x40'], opts.signal);
        try {
          for (let i = 1; i <= steps; i++) {
            const ix = Math.round(start.x + ((end.x - start.x) * i) / steps);
            const iy = Math.round(start.y + ((end.y - start.y) * i) / steps);
            await this.run('ydotool', ['mousemove', '--absolute', '-x', String(ix), '-y', String(iy)], opts.signal);
            await sleepAbortable(stepMs, opts.signal);
          }
        } finally {
          await this.run('ydotool', ['click', '0x80']).catch(() => undefined);
        }
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }
}
