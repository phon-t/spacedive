import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, normToDisplayPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

const execFileAsync = promisify(execFile);

function mapKeyToXdo(key: string): string {
  const map: Record<string, string> = {
    enter: 'Return',
    return: 'Return',
    esc: 'Escape',
    escape: 'Escape',
    tab: 'Tab',
    space: 'space',
    backspace: 'BackSpace',
    delete: 'Delete',
    up: 'Up',
    down: 'Down',
    left: 'Left',
    right: 'Right',
    home: 'Home',
    end: 'End',
    pageup: 'Page_Up',
    pagedown: 'Page_Down',
    ctrl: 'Control_L',
    control: 'Control_L',
    shift: 'Shift_L',
    alt: 'Alt_L',
    option: 'Alt_L',
    cmd: 'Super_L',
    command: 'Super_L',
    meta: 'Super_L',
    super: 'Super_L',
  };
  const lower = key.trim().toLowerCase();
  return map[lower] ?? key;
}

async function hasBinary(bin: string): Promise<boolean> {
  try {
    await execFileAsync('which', [bin], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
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

  private async run(cmd: string, args: string[]): Promise<void> {
    await execFileAsync(cmd, args, { timeout: 8000 });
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

  private async executeXdotool(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)]);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)]);
        checkAborted(opts.signal);
        const button =
          action.type === 'right_click' ? '3' : action.type === 'middle_click' ? '2' : '1';
        const args =
          action.type === 'double_click'
            ? ['click', '--repeat', '2', '--delay', '60', button]
            : ['click', button];
        await this.run('xdotool', args);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        await this.run('xdotool', ['mousemove', '--sync', String(start.x), String(start.y), 'mousedown', '1']);
        const steps = 8;
        for (let i = 1; i <= steps; i++) {
          checkAborted(opts.signal);
          const ix = Math.round(start.x + ((end.x - start.x) * i) / steps);
          const iy = Math.round(start.y + ((end.y - start.y) * i) / steps);
          await this.run('xdotool', ['mousemove', '--sync', String(ix), String(iy)]);
          await sleepAbortable(Math.round(opts.dragDurationMs / steps), opts.signal);
        }
        await this.run('xdotool', ['mouseup', '1']);
        break;
      }
      case 'scroll': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)]);
        const dy = Math.round(action.dy ?? 0);
        const dx = Math.round(action.dx ?? 0);
        if (dy !== 0) {
          const btn = dy > 0 ? '5' : '4';
          const count = Math.min(20, Math.max(1, Math.abs(Math.round(dy / 2)) || 1));
          await this.run('xdotool', ['click', '--repeat', String(count), '--delay', '25', btn]);
        }
        if (dx !== 0) {
          const btn = dx > 0 ? '7' : '6';
          const count = Math.min(20, Math.max(1, Math.abs(Math.round(dx / 2)) || 1));
          await this.run('xdotool', ['click', '--repeat', String(count), '--delay', '25', btn]);
        }
        break;
      }
      case 'type_text': {
        const text = action.text ?? '';
        if (!text) break;
        await this.run('xdotool', [
          'type',
          '--clearmodifiers',
          '--delay',
          String(opts.typeCharDelayMs),
          '--',
          text,
        ]);
        break;
      }
      case 'press_key': {
        const key = mapKeyToXdo(action.key ?? 'Enter');
        await this.run('xdotool', ['key', '--clearmodifiers', key]);
        break;
      }
      case 'hotkey': {
        const keys = (action.keys ?? []).map(mapKeyToXdo);
        if (keys.length === 0) break;
        await this.run('xdotool', ['key', '--clearmodifiers', keys.join('+')]);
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
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)]);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)]);
        checkAborted(opts.signal);
        const btn = action.type === 'right_click' ? '0xC1' : action.type === 'middle_click' ? '0xC2' : '0xC0';
        const args = action.type === 'double_click' ? ['click', '--repeat', '2', btn] : ['click', btn];
        await this.run('ydotool', args);
        break;
      }
      case 'scroll': {
        const dy = -Math.round((action.dy ?? 0) || 0);
        if (dy !== 0) {
          await this.run('ydotool', ['mousemove', '--wheel', '-y', String(dy)]);
        }
        break;
      }
      case 'type_text': {
        const text = action.text ?? '';
        if (!text) break;
        await this.run('ydotool', ['type', '--key-delay', String(opts.typeCharDelayMs), '--', text]);
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
      default:
        // Fallback notice for Wayland complex drags/hotkeys
        await this.run('ydotool', ['key', '1:1', '1:0']).catch(() => undefined);
        break;
    }
  }
}
