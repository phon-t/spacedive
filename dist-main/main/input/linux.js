"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LinuxInputDriver = void 0;
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const types_1 = require("./types");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
function mapKeyToXdo(key) {
    const map = {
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
const EVDEV_KEYCODES = {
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
async function hasBinary(bin) {
    try {
        await execFileAsync('which', [bin], { timeout: 2000 });
        return true;
    }
    catch {
        return false;
    }
}
class LinuxInputDriver {
    backend = 'none';
    checked = false;
    get name() {
        return this.backend === 'none' ? 'linux-unavailable' : `linux-${this.backend}`;
    }
    async isAvailable() {
        if (process.platform !== 'linux')
            return false;
        if (this.checked)
            return this.backend !== 'none';
        this.checked = true;
        const isWayland = process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);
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
    async run(cmd, args, signal) {
        await execFileAsync(cmd, args, { timeout: 8000, signal });
    }
    async execute(action, display, opts) {
        await this.isAvailable();
        if (this.backend === 'none') {
            throw new Error('No Linux input backend found. Install xdotool (X11) or ydotool (Wayland), or enable dry-run mode.');
        }
        (0, types_1.checkAborted)(opts.signal);
        if (this.backend === 'xdotool') {
            await this.executeXdotool(action, display, opts);
            return;
        }
        await this.executeYdotool(action, display, opts);
    }
    async executeXdotool(action, display, opts) {
        switch (action.type) {
            case 'move_mouse': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)], opts.signal);
                break;
            }
            case 'click':
            case 'double_click':
            case 'right_click':
            case 'middle_click': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)], opts.signal);
                (0, types_1.checkAborted)(opts.signal);
                const button = action.type === 'right_click' ? '3' : action.type === 'middle_click' ? '2' : '1';
                const args = action.type === 'double_click'
                    ? ['click', '--repeat', '2', '--delay', '60', button]
                    : ['click', button];
                await this.run('xdotool', args, opts.signal);
                break;
            }
            case 'drag': {
                const start = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const end = (0, types_1.normToDisplayPx)(action.endX ?? 0.5, action.endY ?? 0.5, display);
                await this.run('xdotool', ['mousemove', '--sync', String(start.x), String(start.y), 'mousedown', '1'], opts.signal);
                try {
                    const steps = 8;
                    for (let i = 1; i <= steps; i++) {
                        (0, types_1.checkAborted)(opts.signal);
                        const ix = Math.round(start.x + ((end.x - start.x) * i) / steps);
                        const iy = Math.round(start.y + ((end.y - start.y) * i) / steps);
                        await this.run('xdotool', ['mousemove', '--sync', String(ix), String(iy)], opts.signal);
                        await (0, types_1.sleepAbortable)(Math.round(opts.dragDurationMs / steps), opts.signal);
                    }
                }
                finally {
                    // Guarantee mouse button release even if aborted/Escx2 mid-drag.
                    await this.run('xdotool', ['mouseup', '1']).catch(() => undefined);
                }
                break;
            }
            case 'scroll': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.run('xdotool', ['mousemove', '--sync', String(x), String(y)], opts.signal);
                const dy = Math.round(action.dy ?? 0);
                const dx = Math.round(action.dx ?? 0);
                if (dy !== 0) {
                    const btn = dy > 0 ? '5' : '4';
                    const count = Math.min(20, Math.max(1, Math.abs(dy)));
                    await this.run('xdotool', ['click', '--repeat', String(count), '--delay', '20', btn], opts.signal);
                }
                if (dx !== 0) {
                    const btn = dx > 0 ? '7' : '6';
                    const count = Math.min(20, Math.max(1, Math.abs(dx)));
                    await this.run('xdotool', ['click', '--repeat', String(count), '--delay', '20', btn], opts.signal);
                }
                break;
            }
            case 'type_text': {
                const text = action.text ?? '';
                if (!text)
                    break;
                await this.run('xdotool', ['type', '--clearmodifiers', '--delay', String(opts.typeCharDelayMs), '--', text], opts.signal);
                break;
            }
            case 'press_key': {
                const key = mapKeyToXdo(action.key ?? 'Enter');
                await this.run('xdotool', ['key', '--clearmodifiers', '--', key], opts.signal);
                break;
            }
            case 'hotkey': {
                const keys = (action.keys ?? []).map(mapKeyToXdo);
                if (keys.length === 0)
                    break;
                await this.run('xdotool', ['key', '--clearmodifiers', '--', keys.join('+')], opts.signal);
                break;
            }
            case 'wait':
                await (0, types_1.sleepAbortable)(action.durationMs ?? 300, opts.signal);
                break;
        }
    }
    async executeYdotool(action, display, opts) {
        switch (action.type) {
            case 'move_mouse': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], opts.signal);
                break;
            }
            case 'click':
            case 'double_click':
            case 'right_click':
            case 'middle_click': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                await this.run('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], opts.signal);
                (0, types_1.checkAborted)(opts.signal);
                const btn = action.type === 'right_click' ? '0xC1' : action.type === 'middle_click' ? '0xC2' : '0xC0';
                const args = action.type === 'double_click' ? ['click', '--repeat', '2', btn] : ['click', btn];
                await this.run('ydotool', args, opts.signal);
                break;
            }
            case 'scroll': {
                const { x, y } = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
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
                if (!text)
                    break;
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
            case 'hotkey': {
                const codes = (action.keys ?? [])
                    .map((k) => EVDEV_KEYCODES[k.trim().toLowerCase()])
                    .filter((c) => c !== undefined);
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
                const start = (0, types_1.normToDisplayPx)(action.x ?? 0.5, action.y ?? 0.5, display);
                const end = (0, types_1.normToDisplayPx)(action.endX ?? 0.5, action.endY ?? 0.5, display);
                await this.run('ydotool', ['mousemove', '--absolute', '-x', String(start.x), '-y', String(start.y)], opts.signal);
                await this.run('ydotool', ['click', '0x40'], opts.signal);
                try {
                    await this.run('ydotool', ['mousemove', '--absolute', '-x', String(end.x), '-y', String(end.y)], opts.signal);
                }
                finally {
                    await this.run('ydotool', ['click', '0x80']).catch(() => undefined);
                }
                break;
            }
            case 'wait':
                await (0, types_1.sleepAbortable)(action.durationMs ?? 300, opts.signal);
                break;
        }
    }
}
exports.LinuxInputDriver = LinuxInputDriver;
//# sourceMappingURL=linux.js.map