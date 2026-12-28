import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ComputerAction, DisplayInfo } from '../../shared/types';
import { checkAborted, computeContinuousDragSteps, normToDisplayPx, sleepAbortable, type ExecuteOptions, type InputDriver } from './types';

const execFileAsync = promisify(execFile);

const MAC_KEYCODES: Record<string, number> = {
  return: 36, enter: 36, tab: 48, space: 49, backspace: 51, delete: 117,
  escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97,
  f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  a: 0, b: 11, c: 8, d: 2, e: 14, f: 3, g: 5, h: 4, i: 34, j: 38,
  k: 40, l: 37, m: 46, n: 45, o: 31, p: 35, q: 12, r: 15, s: 1, t: 17,
  u: 32, v: 9, w: 13, x: 7, y: 16, z: 6,
  '0': 29, '1': 18, '2': 19, '3': 20, '4': 21, '5': 23, '6': 22, '7': 26, '8': 28, '9': 25,
  '-': 27, '=': 24, '[': 33, ']': 30, '\\': 42, ';': 41, "'": 39, ',': 43, '.': 47, '/': 44, '`': 50,
};

function finiteInt(val: number | undefined, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
}

/**
 * macOS input driver powered by CoreGraphics CGEvent via JXA (osascript).
 * Uses CGEventKeyboardSetUnicodeString for arbitrary Unicode typing without
 * AppleScript string-escaping injection or non-US layout issues.
 */
export class MacOSInputDriver implements InputDriver {
  readonly name = 'macos-cgevent-jxa';

  async isAvailable(): Promise<boolean> {
    return process.platform === 'darwin';
  }

  private async runJxa(script: string, signal?: AbortSignal): Promise<void> {
    await execFileAsync('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 10000, signal });
  }

  private async runAppleScript(script: string, signal?: AbortSignal): Promise<void> {
    await execFileAsync('osascript', ['-e', script], { timeout: 10000, signal });
  }

  async execute(action: ComputerAction, display: DisplayInfo, opts: ExecuteOptions): Promise<void> {
    checkAborted(opts.signal);
    const park = opts.pointerMode !== 'system';
    const saveOrig = park
      ? `const __origEv = $.CGEventCreate(null); const __origPt = $.CGEventGetLocation(__origEv);`
      : '';
    const restoreOrig = park
      ? `$.CGWarpMouseCursorPosition(__origPt); $.CGAssociateMouseAndMouseCursorPosition(true);`
      : '';

    switch (action.type) {
      case 'move_mouse': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
        `, opts.signal);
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
          ${saveOrig}
          const pt = $.CGPointMake(${x}, ${y});
          try {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
            delay(0.008);
            for (let c = 1; c <= ${clicks}; c++) {
              const d = $.CGEventCreateMouseEvent(null, ${down}, pt, ${btn});
              $.CGEventSetIntegerValueField(d, $.kCGMouseEventClickState, c);
              $.CGEventPost($.kCGHIDEventTap, d);
              delay(0.012);
              const u = $.CGEventCreateMouseEvent(null, ${up}, pt, ${btn});
              $.CGEventSetIntegerValueField(u, $.kCGMouseEventClickState, c);
              $.CGEventPost($.kCGHIDEventTap, u);
              if (c < ${clicks}) delay(0.045);
            }
          } finally {
            ${restoreOrig}
          }
        `, opts.signal);
        break;
      }
      case 'drag': {
        const start = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const end = normToDisplayPx(action.endX ?? 0.5, action.endY ?? 0.5, display);
        const steps = computeContinuousDragSteps(start, end, 140);
        const stepDelaySec = Math.max(0.002, Math.min(0.012, opts.dragDurationMs / steps / 1000));
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          ${saveOrig}
          const p0 = $.CGPointMake(${start.x}, ${start.y});
          const p1 = $.CGPointMake(${end.x}, ${end.y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, p0, $.kCGMouseButtonLeft));
          delay(0.012);
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p0, $.kCGMouseButtonLeft));
          delay(0.012);
          try {
            for (let i = 1; i <= ${steps}; i++) {
              const p = $.CGPointMake(p0.x + (p1.x - p0.x) * i / ${steps}, p0.y + (p1.y - p0.y) * i / ${steps});
              $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, p, $.kCGMouseButtonLeft));
              delay(${stepDelaySec});
            }
          } finally {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, p1, $.kCGMouseButtonLeft));
            ${restoreOrig}
          }
        `, opts.signal);
        break;
      }
      case 'drag_path': {
        const pts = (action.points ?? []).slice(0, 48).map((pt) => normToDisplayPx(pt.x, pt.y, display));
        if (pts.length < 2) break;
        const stepsPerSeg = Math.max(6, Math.min(28, Math.floor(140 / (pts.length - 1))));
        const totalSteps = (pts.length - 1) * stepsPerSeg;
        const stepDelaySec = Math.max(0.002, Math.min(0.012, Math.max(160, opts.dragDurationMs * 1.4) / totalSteps / 1000));
        const ptsJson = JSON.stringify(pts);
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          ${saveOrig}
          const pts = ${ptsJson};
          const p0 = $.CGPointMake(pts[0].x, pts[0].y);
          const pLast = $.CGPointMake(pts[pts.length - 1].x, pts[pts.length - 1].y);
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, p0, $.kCGMouseButtonLeft));
          delay(0.012);
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p0, $.kCGMouseButtonLeft));
          delay(0.012);
          try {
            for (let s = 0; s < pts.length - 1; s++) {
              const a = pts[s], b = pts[s + 1];
              for (let i = 1; i <= ${stepsPerSeg}; i++) {
                const p = $.CGPointMake(a.x + (b.x - a.x) * i / ${stepsPerSeg}, a.y + (b.y - a.y) * i / ${stepsPerSeg});
                $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, p, $.kCGMouseButtonLeft));
                delay(${stepDelaySec});
              }
            }
          } finally {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pLast, $.kCGMouseButtonLeft));
            ${restoreOrig}
          }
        `, opts.signal);
        break;
      }
      case 'scroll': {
        const { x, y } = normToDisplayPx(action.x ?? 0.5, action.y ?? 0.5, display);
        const rawDy = -(action.dy ?? 0);
        const rawDx = -(action.dx ?? 0);
        const dy = rawDy === 0 ? 0 : rawDy > 0 ? Math.max(1, finiteInt(rawDy)) : Math.min(-1, finiteInt(rawDy));
        const dx = rawDx === 0 ? 0 : rawDx > 0 ? Math.max(1, finiteInt(rawDx)) : Math.min(-1, finiteInt(rawDx));
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          ${saveOrig}
          const pt = $.CGPointMake(${x}, ${y});
          try {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
            const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${dy}, ${dx});
            $.CGEventPost($.kCGHIDEventTap, ev);
          } finally {
            ${restoreOrig}
          }
        `, opts.signal);
        break;
      }
      case 'type_text': {
        const text = action.text ?? '';
        if (!text) break;
        const b64 = Buffer.from(text, 'utf8').toString('base64');
        const delaySec = Math.max(0, opts.typeCharDelayMs / 1000);
        await this.runJxa(`
          ObjC.import('Foundation');
          ObjC.import('ApplicationServices');
          const data = $.NSData.alloc.initWithBase64EncodedStringOptions('${b64}', 0);
          const str = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
          for (const ch of str) {
            if (ch === '\\n') {
              const kd = $.CGEventCreateKeyboardEvent(null, 36, true);
              const ku = $.CGEventCreateKeyboardEvent(null, 36, false);
              $.CGEventPost($.kCGHIDEventTap, kd);
              $.CGEventPost($.kCGHIDEventTap, ku);
            } else {
              const units = ch.split('').map(c => c.charCodeAt(0));
              const kd = $.CGEventCreateKeyboardEvent(null, 0, true);
              $.CGEventKeyboardSetUnicodeString(kd, units.length, units);
              $.CGEventPost($.kCGHIDEventTap, kd);
              const ku = $.CGEventCreateKeyboardEvent(null, 0, false);
              $.CGEventKeyboardSetUnicodeString(ku, units.length, units);
              $.CGEventPost($.kCGHIDEventTap, ku);
            }
            if (${delaySec} > 0) delay(${delaySec});
          }
        `, opts.signal);
        break;
      }
      case 'press_key': {
        const code = MAC_KEYCODES[(action.key ?? 'enter').trim().toLowerCase()];
        if (code !== undefined) {
          await this.runJxa(`
            ObjC.import('ApplicationServices');
            const kd = $.CGEventCreateKeyboardEvent(null, ${code}, true);
            const ku = $.CGEventCreateKeyboardEvent(null, ${code}, false);
            $.CGEventPost($.kCGHIDEventTap, kd);
            delay(0.01);
            $.CGEventPost($.kCGHIDEventTap, ku);
          `, opts.signal);
        } else {
          const safe = JSON.stringify(action.key ?? '');
          await this.runAppleScript(`tell application "System Events" to keystroke ${safe}`, opts.signal);
        }
        break;
      }
      case 'key_burst': {
        const codes = (action.keys ?? [])
          .slice(0, 32)
          .map((k) => MAC_KEYCODES[k.trim().toLowerCase()])
          .filter((c): c is number => c !== undefined);
        if (codes.length === 0) break;
        const delaySec = Math.max(0.01, Math.min(0.3, (action.intervalMs ?? 28) / 1000));
        await this.runJxa(`
          ObjC.import('ApplicationServices');
          const codes = [${codes.join(',')}];
          for (const code of codes) {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateKeyboardEvent(null, code, true));
            delay(0.006);
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateKeyboardEvent(null, code, false));
            delay(${delaySec});
          }
        `, opts.signal);
        break;
      }
      case 'hotkey': {
        const keys = (action.keys ?? []).map((k) => k.trim().toLowerCase());
        let mask = 0;
        let mainKey = '';
        for (const k of keys) {
          if (k === 'cmd' || k === 'command' || k === 'meta' || k === 'super' || k === 'win') mask |= 0x100000;
          else if (k === 'shift') mask |= 0x20000;
          else if (k === 'alt' || k === 'option') mask |= 0x80000;
          else if (k === 'ctrl' || k === 'control') mask |= 0x40000;
          else if (!mainKey) mainKey = k;
        }
        const code = MAC_KEYCODES[mainKey];
        if (code !== undefined) {
          await this.runJxa(`
            ObjC.import('ApplicationServices');
            const kd = $.CGEventCreateKeyboardEvent(null, ${code}, true);
            const ku = $.CGEventCreateKeyboardEvent(null, ${code}, false);
            if (${mask} > 0) {
              $.CGEventSetFlags(kd, ${mask});
              $.CGEventSetFlags(ku, ${mask});
            }
            $.CGEventPost($.kCGHIDEventTap, kd);
            delay(0.012);
            $.CGEventPost($.kCGHIDEventTap, ku);
          `, opts.signal);
        } else if (mainKey) {
          const mods: string[] = [];
          if (mask & 0x100000) mods.push('command down');
          if (mask & 0x40000) mods.push('control down');
          if (mask & 0x80000) mods.push('option down');
          if (mask & 0x20000) mods.push('shift down');
          const usingClause = mods.length > 0 ? ` using {${mods.join(', ')}}` : '';
          await this.runAppleScript(`tell application "System Events" to keystroke ${JSON.stringify(mainKey)}${usingClause}`, opts.signal);
        }
        break;
      }
      case 'wait':
        await sleepAbortable(action.durationMs ?? 300, opts.signal);
        break;
    }
  }
}
