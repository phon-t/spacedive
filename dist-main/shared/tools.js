"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SPACEDIVE_TOOLS = void 0;
exports.getToolsForMode = getToolsForMode;
exports.clampCoord1000 = clampCoord1000;
exports.norm1000ToUnit = norm1000ToUnit;
exports.toOpenAITools = toOpenAITools;
exports.toRealtimeTools = toRealtimeTools;
exports.toAnthropicTools = toAnthropicTools;
exports.toGeminiFunctionDeclarations = toGeminiFunctionDeclarations;
exports.parseComputerAction = parseComputerAction;
exports.parseOverlayAnnotation = parseOverlayAnnotation;
exports.summarizeToolCall = summarizeToolCall;
/**
 * All coordinates are normalized 0..1000 relative to the captured display
 * (0,0 = top-left; 1000,1000 = bottom-right). Normalizing to 0..1000 works
 * reliably across HiDPI/Retina monitors and all vision model families.
 */
exports.SPACEDIVE_TOOLS = [
    {
        name: 'click',
        description: 'Left-click at normalized screen coordinates (0..1000).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number', description: 'Horizontal position 0..1000.' },
                y: { type: 'number', description: 'Vertical position 0..1000.' },
                label: { type: 'string', description: 'Short description of the target control.' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'double_click',
        description: 'Double-click at normalized screen coordinates (0..1000).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                label: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'right_click',
        description: 'Right-click (context menu) at normalized coordinates (0..1000).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                label: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'middle_click',
        description: 'Middle-click (e.g. open link in new tab) at normalized coordinates (0..1000).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                label: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'move_mouse',
        description: 'Move the mouse cursor without clicking.',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                label: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'drag',
        description: 'Click and drag from (x, y) to (endX, endY) using 0..1000 coordinates.',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                endX: { type: 'number' },
                endY: { type: 'number' },
                label: { type: 'string' },
            },
            required: ['x', 'y', 'endX', 'endY'],
        },
    },
    {
        name: 'scroll',
        description: 'Scroll at (x, y) by dx/dy wheel steps (positive dy scrolls down).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                dx: { type: 'number', description: 'Horizontal scroll delta.' },
                dy: { type: 'number', description: 'Vertical scroll delta (positive = down).' },
            },
            required: ['dy'],
        },
    },
    {
        name: 'type_text',
        description: 'Type plain text into the currently focused field.',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Exact text to type.' },
                label: { type: 'string' },
            },
            required: ['text'],
        },
    },
    {
        name: 'press_key',
        description: 'Press a single named key (e.g. Enter, Escape, Tab, Backspace, Up, Down, Space).',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                key: { type: 'string' },
            },
            required: ['key'],
        },
    },
    {
        name: 'hotkey',
        description: 'Press a keyboard shortcut chord, e.g. ["ctrl","c"] or ["cmd","k"].',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                keys: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Keys to hold simultaneously.',
                },
                label: { type: 'string' },
            },
            required: ['keys'],
        },
    },
    {
        name: 'wait',
        description: 'Wait briefly for UI loading or animation.',
        category: 'computer',
        parameters: {
            type: 'object',
            properties: {
                durationMs: { type: 'number', description: 'Milliseconds to wait (max 5000).' },
            },
            required: ['durationMs'],
        },
    },
    {
        name: 'screenshot',
        description: 'Observe a fresh screenshot of the active display.',
        category: 'session',
        parameters: {
            type: 'object',
            properties: {},
        },
    },
    {
        name: 'show_pointer',
        description: 'Place a temporary visual pointer indicator on the screen overlay.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'draw_circle',
        description: 'Draw a circle highlight around a UI element on the overlay.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                radius: { type: 'number', description: 'Radius in 0..500 units.' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'spotlight',
        description: 'Softly dim the rest of the screen and cut a bright spotlight aperture around a UI control.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                radius: { type: 'number', description: 'Aperture radius in 0..500 units.' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['x', 'y'],
        },
    },
    {
        name: 'draw_rect',
        description: 'Draw a rectangle highlight box on the overlay.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                endX: { type: 'number' },
                endY: { type: 'number' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['x', 'y', 'endX', 'endY'],
        },
    },
    {
        name: 'draw_arrow',
        description: 'Draw an arrow pointing from (x, y) to (endX, endY) on the overlay.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                endX: { type: 'number' },
                endY: { type: 'number' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['x', 'y', 'endX', 'endY'],
        },
    },
    {
        name: 'draw_path',
        description: 'Draw a freehand stroke on the overlay through normalized 0..1000 points.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                points: {
                    type: 'array',
                    description: 'Array of {x, y} points (0..1000).',
                    items: {
                        type: 'object',
                        properties: {
                            x: { type: 'number' },
                            y: { type: 'number' },
                        },
                        required: ['x', 'y'],
                    },
                },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['points'],
        },
    },
    {
        name: 'show_note',
        description: 'Display a floating text note on top of the screen.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                text: { type: 'string' },
                background: { type: 'string', description: 'Optional hex background color.' },
                textColor: { type: 'string', description: 'Optional hex text color.' },
            },
            required: ['x', 'y', 'text'],
        },
    },
    {
        name: 'set_note_style',
        description: 'Customize default on-screen note background, text, or accent color.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {
                background: { type: 'string' },
                textColor: { type: 'string' },
                accentColor: { type: 'string' },
            },
        },
    },
    {
        name: 'clear_annotations',
        description: 'Remove all pointers, drawings, and notes from the overlay.',
        category: 'overlay',
        parameters: {
            type: 'object',
            properties: {},
        },
    },
    {
        name: 'finish',
        description: 'Signal that the user task is complete and give a concise summary.',
        category: 'session',
        parameters: {
            type: 'object',
            properties: {
                summary: { type: 'string' },
            },
            required: ['summary'],
        },
    },
];
function getToolsForMode(mode) {
    if (mode === 'teach') {
        return exports.SPACEDIVE_TOOLS.filter((t) => t.category !== 'computer');
    }
    return exports.SPACEDIVE_TOOLS;
}
function clampCoord1000(val, fallback = 500) {
    const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
    return Math.max(0, Math.min(1000, n));
}
function norm1000ToUnit(val, fallback = 500) {
    return clampCoord1000(val, fallback) / 1000;
}
function toOpenAITools(tools) {
    return tools.map((t) => ({
        type: 'function',
        function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
        },
    }));
}
function toRealtimeTools(tools) {
    return tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
    }));
}
function toAnthropicTools(tools) {
    return tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
    }));
}
function toGeminiFunctionDeclarations(tools) {
    return tools.map((t) => {
        const hasProps = Object.keys(t.parameters.properties).length > 0;
        return hasProps
            ? { name: t.name, description: t.description, parameters: t.parameters }
            : { name: t.name, description: t.description };
    });
}
function finiteNum(val, fallback = 0) {
    return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}
function parseComputerAction(call) {
    const a = call.args;
    switch (call.name) {
        case 'click':
        case 'double_click':
        case 'right_click':
        case 'middle_click':
        case 'move_mouse':
            return {
                type: call.name,
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                label: typeof a.label === 'string' ? a.label : undefined,
            };
        case 'drag':
            return {
                type: 'drag',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                endX: norm1000ToUnit(a.endX),
                endY: norm1000ToUnit(a.endY),
                label: typeof a.label === 'string' ? a.label : undefined,
            };
        case 'scroll':
            return {
                type: 'scroll',
                x: a.x !== undefined ? norm1000ToUnit(a.x) : 0.5,
                y: a.y !== undefined ? norm1000ToUnit(a.y) : 0.5,
                dx: finiteNum(a.dx, 0),
                dy: finiteNum(a.dy, 0),
            };
        case 'type_text':
            return {
                type: 'type_text',
                text: typeof a.text === 'string' ? a.text : '',
                label: typeof a.label === 'string' ? a.label : undefined,
            };
        case 'press_key':
            return {
                type: 'press_key',
                key: typeof a.key === 'string' ? a.key : 'Enter',
            };
        case 'hotkey':
            return {
                type: 'hotkey',
                keys: Array.isArray(a.keys) ? a.keys.map(String) : [],
                label: typeof a.label === 'string' ? a.label : undefined,
            };
        case 'wait':
            return {
                type: 'wait',
                durationMs: Math.min(5000, Math.max(50, finiteNum(a.durationMs, 400))),
            };
        default:
            return null;
    }
}
function parseOverlayAnnotation(call, id, defaults) {
    const a = call.args;
    const now = Date.now();
    const color = typeof a.color === 'string' ? a.color : defaults.accentColor;
    const label = typeof a.label === 'string' ? a.label : undefined;
    switch (call.name) {
        case 'show_pointer':
            return {
                id,
                kind: 'pointer',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                label,
                color,
                createdAt: now,
                expiresAt: now + 12000,
            };
        case 'draw_circle':
            return {
                id,
                kind: 'circle',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                radius: Math.max(0.015, Math.min(0.45, finiteNum(a.radius, 42) / 1000)),
                label,
                color,
                strokeWidth: defaults.strokeWidth,
                createdAt: now,
            };
        case 'spotlight':
            return {
                id,
                kind: 'spotlight',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                radius: Math.max(0.04, Math.min(0.35, finiteNum(a.radius, 70) / 1000)),
                label,
                color,
                strokeWidth: defaults.strokeWidth,
                createdAt: now,
            };
        case 'draw_rect':
            return {
                id,
                kind: 'rect',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                x2: norm1000ToUnit(a.endX),
                y2: norm1000ToUnit(a.endY),
                label,
                color,
                strokeWidth: defaults.strokeWidth,
                createdAt: now,
            };
        case 'draw_arrow':
            return {
                id,
                kind: 'arrow',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                x2: norm1000ToUnit(a.endX),
                y2: norm1000ToUnit(a.endY),
                label,
                color,
                strokeWidth: defaults.strokeWidth,
                createdAt: now,
            };
        case 'draw_path': {
            const rawPts = Array.isArray(a.points) ? a.points : [];
            const points = rawPts
                .filter((p) => typeof p === 'object' && p !== null)
                .map((p) => ({ x: norm1000ToUnit(p.x), y: norm1000ToUnit(p.y) }));
            if (points.length < 2)
                return null;
            return {
                id,
                kind: 'path',
                x: points[0].x,
                y: points[0].y,
                points,
                label,
                color,
                strokeWidth: defaults.strokeWidth,
                createdAt: now,
            };
        }
        case 'show_note':
            return {
                id,
                kind: 'note',
                x: norm1000ToUnit(a.x),
                y: norm1000ToUnit(a.y),
                text: typeof a.text === 'string' ? a.text : '',
                background: typeof a.background === 'string' ? a.background : defaults.noteBackground,
                textColor: typeof a.textColor === 'string' ? a.textColor : defaults.noteTextColor,
                color,
                createdAt: now,
            };
        default:
            return null;
    }
}
function summarizeToolCall(call) {
    const a = call.args;
    const label = typeof a.label === 'string' && a.label.trim() ? ` "${a.label.trim()}"` : '';
    switch (call.name) {
        case 'click':
            return `Click${label} at (${Math.round(clampCoord1000(a.x))}, ${Math.round(clampCoord1000(a.y))})`;
        case 'double_click':
            return `Double-click${label} at (${Math.round(clampCoord1000(a.x))}, ${Math.round(clampCoord1000(a.y))})`;
        case 'right_click':
            return `Right-click${label} at (${Math.round(clampCoord1000(a.x))}, ${Math.round(clampCoord1000(a.y))})`;
        case 'middle_click':
            return `Middle-click${label} at (${Math.round(clampCoord1000(a.x))}, ${Math.round(clampCoord1000(a.y))})`;
        case 'move_mouse':
            return `Move pointer${label}`;
        case 'drag':
            return `Drag${label} to (${Math.round(clampCoord1000(a.endX))}, ${Math.round(clampCoord1000(a.endY))})`;
        case 'scroll':
            return `Scroll ${finiteNum(a.dy, 0) >= 0 ? 'down' : 'up'}`;
        case 'type_text': {
            const txt = String(a.text ?? '');
            const preview = txt.length > 48 ? `${txt.slice(0, 48)}…` : txt;
            return `Type "${preview}"`;
        }
        case 'press_key':
            return `Press ${String(a.key ?? '')}`;
        case 'hotkey':
            return `Shortcut ${Array.isArray(a.keys) ? a.keys.join('+') : ''}`;
        case 'wait':
            return `Wait ${finiteNum(a.durationMs, 0)}ms`;
        case 'show_pointer':
            return `Point at${label || ' screen location'}`;
        case 'draw_circle':
            return `Circle${label || ' region'}`;
        case 'spotlight':
            return `Spotlight${label || ' control'}`;
        case 'draw_rect':
            return `Highlight box${label}`;
        case 'draw_arrow':
            return `Arrow${label}`;
        case 'draw_path':
            return `Draw stroke${label}`;
        case 'show_note':
            return `Note: ${String(a.text ?? '').slice(0, 48)}`;
        case 'clear_annotations':
            return 'Clear overlay';
        case 'set_note_style':
            return 'Update note style';
        case 'screenshot':
            return 'Inspect screen';
        case 'finish':
            return `Done: ${String(a.summary ?? '').slice(0, 80)}`;
        default:
            return call.name;
    }
}
//# sourceMappingURL=tools.js.map