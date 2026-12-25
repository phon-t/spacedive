import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, normToDisplayPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

const execFileAsync = promisify(execFile);

const MAC_KEYCODES: Record<string, number> = {
  return: 36,
  enter: 36,
  tab: 48,
  space: 49,
  backspace: 51,
  delete: 117,
  escape: 53,
  esc: 53,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
  home: 115,
  end: 119,
  pageup: 116,
  pagedown: 121,
  a: 0, b: 11, c: 8, d: 2, e: 14, f: 3, g: 5, h: 4, i: 34, j: 38,
  k: 40, l: 37, m: 46, n: 45, o: 31, p: 35, q: 12, r: 15, s: 1, t: 17,
  u: 32, v: 9, w: 13, x: 7, y: 16, z: 6,
  '0': 29, '1': 18, '2': 19, '3': 20, '4': 21, '5': 23, '6': 22, '7': 26, '8': 28, '9': 25,
};

/**
 * macOS input driver powered by CoreGraphics CGEvent via JXA (osascript).
 * Avoids native C++ addon compilation (node-gyp) while supporting clicks,
 * drags, scrolling, Unicode typing, and shortcut chords.
 */
export class MacOSInputDriver implements InputDriver {
  readonly name = 'macos-cgevent-jxa';

  async isAvailable(): Promise<boolean> {
    return process.platform === 'darwin';
  }

  private async runJxa(script: string): Promise<void> {
    await execFileAsync('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 10000 });
  }

  private async runAppleScript(script: string): Promise<void> {
    await execFileAsync('osascript', ['-e', script], { timeout: 10000 });
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    checkAborted(opts.signal);

    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          const ev = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft);
          $.CGEventPost($.kCGHIDEventTap, ev);
        `);
        break;
      }
      case 'click':
      case 'double_click':
      case 'right_click':
      case 'middle_click': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const isRight = action.type === 'right_click';
        const isMid = action.type === 'middle_click';
        const down = isRight ? '$.kCGEventRightMouseDown' : isMid ? '$.kCGEventOtherMouseDown' : '$.kCGEventLeftMouseDown';
        const up = isRight ? '$.kCGEventRightMouseUp' : isMid ? '$.kCGEventOtherMouseUp' : '$.kCGEventLeftMouseUp';
        const btn = isRight ? '$.kCGMouseButtonRight' : isMid ? '$.kCGMouseButtonCenter' : '$.kCGMouseButtonLeft';
        const clicks = action.type === 'double_click' ? 2 : 1;
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          const mv = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft);
          $.CGEventPost($.kCGHIDEventTap, mv);
          delay(0.02);
          for (let c = 1; c <= ${clicks}; c++) {
            const d = $.CGEventCreateMouseEvent(null, ${down}, pt, ${btn});
            $.CGEventSetIntegerValueField(d, $.kCGMouseEventClickState, c);
            $.CGEventPost($.kCGHIDEventTap, d);
            delay(0.025);
            const u = $.CGEventCreateMouseEvent(null, ${up}, pt, ${btn});
            $.CGEventSetIntegerValueField(u, $.kCGMouseEventClickState, c);
            $.CGEventPost($.kCGHIDEventTap, u);
            if (c < ${clicks}) delay(0.05);
          }
        `);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = 10;
        const stepDelaySec = Math.max(0.01, opts.dragDurationMs / steps / 1000);
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const p0 = $.CGPointMake(${start.x}, ${start.y});
          const p1 = $.CGPointMake(${end.x}, ${end.y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p0, $.kCGMouseButtonLeft));
          for (let i = 1; i <= ${steps}; i++) {
            const p = $.CGPointMake(p0.x + (p1.x - p0.x) * i / ${steps}, p0.y + (p1.y - p0.y) * i / ${steps});
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, p, $.kCGMouseButtonLeft));
            delay(${stepDelaySec});
          }
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, p1, $.kCGMouseButtonLeft));
        `);
        break;
      }
      case 'scroll': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const dy = Math.round(-(action.dy ?? 0));
        const dx = Math.round(-(action.dx ?? 0));
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
          const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${dy}, ${dx});
          $.CGEventPost($.kCGHIDEventTap, ev);
        `);
        break;
      }
      case 'type_text': {
        const escaped = (action.text ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        await this.runAppleScript(`tell application "System Events" to keystroke "${escaped}"`);
        break;
      }
      case 'press_key': {
        const code = MAC_KEYCODES[(action.key ?? 'enter').trim().toLowerCase()];
        if (code !== undefined) {
          await this.runAppleScript(`tell application "System Events" to key code ${code}`);
        } else {
          const escaped = (action.key ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          await this.runAppleScript(`tell application "System Events" to keystroke "${escaped}"`);
        }
        break;
      }
      case 'hotkey': {
        const keys = (action.keys ?? []).map((k) => k.trim().toLowerCase());
        const modMap: Record<string, string> = {
          cmd: 'command down',
          command: 'command down',
          meta: 'command down',
          ctrl: 'control down',
          control: 'control down',
          alt: 'option down',
          option: 'option down',
          shift: 'shift down',
        };
        const mods: string[] = [];
        let mainKey = '';
        for (const k of keys) {
          if (modMap[k]) mods.push(modMap[k]);
          else mainKey = k;
        }
        const usingClause = mods.length > 0 ? ` using {${mods.join(', ')}}` : '';
        const code = MAC_KEYCODES[mainKey];
        if (code !== undefined && mainKey.length > 1) {
          await this.runAppleScript(`tell application "System Events" to key code ${code}${usingClause}`);
        } else if (mainKey) {
          const escaped = mainKey.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          await this.runAppleScript(`tell application "System Events" to keystroke "${escaped}"${usingClause}`);
        }
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }
}
