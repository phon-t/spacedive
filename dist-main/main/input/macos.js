"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MacOSInputDriver = void 0;
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const types_1 = require("./types");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
const MAC_KEYCODES = {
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
function finiteInt(val, fallback = 0) {
    return typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
}
/**
 * macOS input driver powered by CoreGraphics CGEvent via JXA (osascript).
 * Uses CGEventKeyboardSetUnicodeString for arbitrary Unicode typing without
 * AppleScript string-escaping injection or non-US layout issues.
 */
class MacOSInputDriver {
    name = 'macos-cgevent-jxa';
    async isAvailable() {
        return process.platform === 'darwin';
    }
    async runJxa(script, signal) {
        await execFileAsync('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 10000, signal });
    }
    async runAppleScript(script, signal) {
        await execFileAsync('osascript', ['-e', script], { timeout: 10000, signal });
    }
    async execute(action, display, opts) {
        (0, types_1.checkAborted)(opts.signal);
        switch (action.type) {
            case 'move_mouse': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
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
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const isRight = action.type === 'right_click';
                const isMid = action.type === 'middle_click';
                const down = isRight ? '$.kCGEventRightMouseDown' : isMid ? '$.kCGEventOtherMouseDown' : '$.kCGEventLeftMouseDown';
                const up = isRight ? '$.kCGEventRightMouseUp' : isMid ? '$.kCGEventOtherMouseUp' : '$.kCGEventLeftMouseUp';
                const btn = isRight ? '$.kCGMouseButtonRight' : isMid ? '$.kCGMouseButtonCenter' : '$.kCGMouseButtonLeft';
                const clicks = action.type === 'double_click' ? 2 : 1;
                await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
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
        `, opts.signal);
                break;
            }
            case 'drag': {
                const start = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const end = (0, types_1.normToDisplayPx)(action.endX ?? 0.5, action.endY ?? 0.5, display);
                const steps = 10;
                const stepDelaySec = Math.max(0.01, opts.dragDurationMs / steps / 1000);
                await this.runJxa(`
          ObjC.import('ApplicationServices');
          const p0 = $.CGPointMake(${start.x}, ${start.y});
          const p1 = $.CGPointMake(${end.x}, ${end.y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p0, $.kCGMouseButtonLeft));
          try {
            for (let i = 1; i <= ${steps}; i++) {
              const p = $.CGPointMake(p0.x + (p1.x - p0.x) * i / ${steps}, p0.y + (p1.y - p0.y) * i / ${steps});
              $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, p, $.kCGMouseButtonLeft));
              delay(${stepDelaySec});
            }
          } finally {
            $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, p1, $.kCGMouseButtonLeft));
          }
        `, opts.signal);
                break;
            }
            case 'scroll': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const rawDy = -(action.dy ?? 0);
                const rawDx = -(action.dx ?? 0);
                const dy = rawDy === 0 ? 0 : rawDy > 0 ? Math.max(1, finiteInt(rawDy)) : Math.min(-1, finiteInt(rawDy));
                const dx = rawDx === 0 ? 0 : rawDx > 0 ? Math.max(1, finiteInt(rawDx)) : Math.min(-1, finiteInt(rawDx));
                await this.runJxa(`
          ObjC.import('ApplicationServices');
          const pt = $.CGPointMake(${x}, ${y});
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
          const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${dy}, ${dx});
          $.CGEventPost($.kCGHIDEventTap, ev);
        `, opts.signal);
                break;
            }
            case 'type_text': {
                const text = action.text ?? '';
                if (!text)
                    break;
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
                    await this.runAppleScript(`tell application "System Events" to key code ${code}`, opts.signal);
                }
                else {
                    const safe = JSON.stringify(action.key ?? '');
                    await this.runAppleScript(`tell application "System Events" to keystroke ${safe}`, opts.signal);
                }
                break;
            }
            case 'hotkey': {
                const keys = (action.keys ?? []).map((k) => k.trim().toLowerCase());
                const modMap = {
                    cmd: 'command down', command: 'command down', meta: 'command down', super: 'command down', win: 'command down',
                    ctrl: 'control down', control: 'control down',
                    alt: 'option down', option: 'option down',
                    shift: 'shift down',
                };
                const mods = [];
                let mainKey = '';
                for (const k of keys) {
                    if (modMap[k])
                        mods.push(modMap[k]);
                    else if (!mainKey)
                        mainKey = k;
                }
                const usingClause = mods.length > 0 ? ` using {${mods.join(', ')}}` : '';
                const code = MAC_KEYCODES[mainKey];
                if (code !== undefined) {
                    await this.runAppleScript(`tell application "System Events" to key code ${code}${usingClause}`, opts.signal);
                }
                else if (mainKey) {
                    const safe = JSON.stringify(mainKey);
                    await this.runAppleScript(`tell application "System Events" to keystroke ${safe}${usingClause}`, opts.signal);
                }
                break;
            }
            case 'wait':
                await (0, types_1.sleepAbortable)(action.durationMs ?? 300, opts.signal);
                break;
        }
    }
}
exports.MacOSInputDriver = MacOSInputDriver;
//# sourceMappingURL=macos.js.map