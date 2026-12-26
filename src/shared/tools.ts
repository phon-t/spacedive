import type { ComputerAction, OverlayAnnotation, SessionMode, ToolCall } from './types';

export interface ToolSchema {
  name: string;
  description: string;
  category: 'computer' | 'overlay' | 'session';
  parameters: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
}

/**
 * All coordinates are normalized 0..1000 relative to the captured display
 * (0,0 = top-left; 1000,1000 = bottom-right). Normalizing to 0..1000 works
 * reliably across HiDPI/Retina monitors and all vision model families.
 */
export const SPACEDIVE_TOOLS: ToolSchema[] = [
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
    name: 'focus_app',
    description: 'Instantly switch focus to an open app window (or launch it if launchIfMissing=true). Always prefer this over Alt+Tab or Start Menu clicking.',
    category: 'computer',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'App name or window title substring (e.g. "Chrome", "VS Code", "Notepad", "Explorer").' },
        launchIfMissing: { type: 'boolean', description: 'Set true to launch the app if it is not already open.' },
      },
      required: ['app'],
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
    name: 'zoom_region',
    description:
      'Zoom into a rectangular region (normalized 0..1000 coords) with a labeled full-screen coordinate grid overlaid. Use BEFORE clicking tiny icons, checkboxes, dense toolbars, window buttons, or ambiguous menu items so you can read the exact full-screen (x, y) pixel center.',
    category: 'session',
    parameters: {
      type: 'object',
      properties: {
        x1: { type: 'number', description: 'Left edge 0..1000.' },
        y1: { type: 'number', description: 'Top edge 0..1000.' },
        x2: { type: 'number', description: 'Right edge 0..1000.' },
        y2: { type: 'number', description: 'Bottom edge 0..1000.' },
        label: { type: 'string', description: 'What region you are inspecting.' },
      },
      required: ['x1', 'y1', 'x2', 'y2'],
    },
  },
  {
    name: 'read_ui_tree',
    description:
      'Inspect the active window accessibility/UI tree (Windows UIA, macOS AX, Linux AT-SPI2) to get exact #ref IDs, roles, names, and exact OS center coordinates for buttons, inputs, menus, checkboxes, and tabs. Prefer this for zero-guesswork clicks on native controls.',
    category: 'session',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional substring filter (e.g. "Save", "Search").' },
      },
    },
  },
  {
    name: 'click_element',
    description:
      'Click an interactive control by its #ref returned from read_ui_tree (exact OS bounding box center, zero pixel guessing).',
    category: 'computer',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'number', description: '1-based element #ref from the latest read_ui_tree result.' },
        clickType: {
          type: 'string',
          enum: ['click', 'double_click', 'right_click'],
          description: 'Optional click type (defaults to "click").',
        },
      },
      required: ['ref'],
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
        strokeWidth: { type: 'number' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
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
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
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
        strokeWidth: { type: 'number' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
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
        strokeWidth: { type: 'number' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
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
        strokeWidth: { type: 'number' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
      },
      required: ['points'],
    },
  },
  {
    name: 'show_note',
    description: 'Display crisp floating text directly on top of the screen with full font, size, width, color, and optional auto-erase controls.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        text: { type: 'string' },
        background: { type: 'string', description: 'Hex background color (default crisp white #ffffff for standout legibility).' },
        textColor: { type: 'string', description: 'Hex text color (default #111827).' },
        fontSize: { type: 'number', description: 'Font size in px (10..72).' },
        fontFamily: { type: 'string', description: 'Font style: "sans", "serif", "mono", or "handwriting".' },
        fontWeight: { type: 'string', description: 'Weight: "normal", "medium", "semibold", or "bold".' },
        maxWidth: { type: 'number', description: 'Max box width in px (140..840).' },
        padding: { type: 'number', description: 'Inner padding in px (4..40).' },
        opacity: { type: 'number', description: 'Opacity 0.2..1.' },
        durationSec: { type: 'number', description: 'Optional auto-erase delay in seconds (0 = sticky).' },
      },
      required: ['x', 'y', 'text'],
    },
  },
  {
    name: 'update_annotation',
    description: 'Edit, expand, shrink, move, recolor, or change the font/size/weight of an existing on-screen note, speech text, or drawing.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional exact annotation ID.' },
        target: { type: 'string', description: 'Which annotation to edit when id is omitted: "latest", "note", "speech", or "all".' },
        text: { type: 'string' },
        label: { type: 'string' },
        scale: { type: 'number', description: 'Multiply current fontSize/maxWidth/radius (e.g. 1.4 to expand, 0.8 to shrink).' },
        fontSize: { type: 'number', description: 'New font size in px (10..72).' },
        fontFamily: { type: 'string', description: '"sans", "serif", "mono", or "handwriting".' },
        fontWeight: { type: 'string', description: '"normal", "medium", "semibold", or "bold".' },
        maxWidth: { type: 'number', description: 'New max width in px (140..840).' },
        padding: { type: 'number', description: 'New padding in px (4..40).' },
        radius: { type: 'number', description: 'New radius in 0..500 units for circle/spotlight.' },
        strokeWidth: { type: 'number', description: 'New stroke thickness (1..12 px).' },
        background: { type: 'string' },
        textColor: { type: 'string' },
        color: { type: 'string' },
        opacity: { type: 'number' },
        x: { type: 'number' },
        y: { type: 'number' },
        durationSec: { type: 'number', description: 'Optional new auto-erase timer in seconds (0 = sticky).' },
      },
    },
  },
  {
    name: 'set_note_style',
    description: 'Change default and currently visible on-screen note style (background, text color, accent, font family, font size, font weight, stroke width).',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        background: { type: 'string' },
        textColor: { type: 'string' },
        accentColor: { type: 'string' },
        fontSize: { type: 'number', description: 'Default font size in px (10..48).' },
        fontFamily: { type: 'string', description: '"sans", "serif", "mono", or "handwriting".' },
        fontWeight: { type: 'string', description: '"normal", "medium", "semibold", or "bold".' },
        strokeWidth: { type: 'number', description: 'Default drawing stroke thickness (1..12 px).' },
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

export function getToolsForMode(mode: SessionMode): ToolSchema[] {
  if (mode === 'teach') {
    return SPACEDIVE_TOOLS.filter((t) => t.category !== 'computer');
  }
  return SPACEDIVE_TOOLS;
}

export function clampCoord1000(val: unknown, fallback = 500): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(0, Math.min(1000, n));
}

export function norm1000ToUnit(val: unknown, fallback = 500): number {
  return clampCoord1000(val, fallback) / 1000;
}

export function toOpenAITools(tools: ToolSchema[]) {
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

export function toRealtimeTools(tools: ToolSchema[]) {
  return tools.map((t) => ({
    type: 'function' as const,
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
}

export function toAnthropicTools(tools: ToolSchema[]) {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

export function toGeminiFunctionDeclarations(tools: ToolSchema[]) {
  return tools.map((t) => {
    const hasProps = Object.keys(t.parameters.properties).length > 0;
    return hasProps
      ? { name: t.name, description: t.description, parameters: t.parameters }
      : { name: t.name, description: t.description };
  });
}

function finiteNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function parseComputerAction(call: ToolCall): ComputerAction | null {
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
    case 'drag': {
      const endXRaw = a.endX ?? a.x2 ?? a.toX ?? a.targetX ?? a.x;
      const endYRaw = a.endY ?? a.y2 ?? a.toY ?? a.targetY ?? a.y;
      return {
        type: 'drag',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        endX: norm1000ToUnit(endXRaw),
        endY: norm1000ToUnit(endYRaw),
        label: typeof a.label === 'string' ? a.label : undefined,
      };
    }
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

export function parseOverlayAnnotation(
  call: ToolCall,
  id: string,
  defaults: {
    accentColor: string;
    noteBackground: string;
    noteTextColor: string;
    strokeWidth: number;
    fontSize?: number;
    fontFamily?: string;
    fontWeight?: string;
  },
): OverlayAnnotation | null {
  const a = call.args;
  const now = Date.now();
  const color = typeof a.color === 'string' ? a.color : defaults.accentColor;
  const label = typeof a.label === 'string' ? a.label : undefined;
  const strokeWidth =
    typeof a.strokeWidth === 'number' && Number.isFinite(a.strokeWidth)
      ? Math.max(1, Math.min(12, a.strokeWidth))
      : defaults.strokeWidth;
  const durationMs =
    typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0
      ? Math.min(120_000, Math.round(a.durationSec * 1000))
      : undefined;
  const expiresAt = durationMs ? now + durationMs : undefined;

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
        expiresAt: expiresAt ?? now + 12000,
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
        strokeWidth,
        createdAt: now,
        expiresAt,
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
        strokeWidth,
        createdAt: now,
        expiresAt,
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
        strokeWidth,
        createdAt: now,
        expiresAt,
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
        strokeWidth,
        createdAt: now,
        expiresAt,
      };
    case 'draw_path': {
      const rawPts = Array.isArray(a.points) ? a.points : [];
      const points = rawPts
        .filter((p): p is { x: unknown; y: unknown } => typeof p === 'object' && p !== null)
        .map((p) => ({ x: norm1000ToUnit(p.x), y: norm1000ToUnit(p.y) }));
      if (points.length < 2) return null;
      return {
        id,
        kind: 'path',
        x: points[0].x,
        y: points[0].y,
        points,
        label,
        color,
        strokeWidth,
        createdAt: now,
        expiresAt,
      };
    }
    case 'show_note':
      return {
        id,
        kind: 'note',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        text: typeof a.text === 'string' ? a.text : '',
        background: typeof a.background === 'string' ? a.background : (defaults.noteBackground || '#ffffff'),
        textColor: typeof a.textColor === 'string' ? a.textColor : (defaults.noteTextColor || '#111827'),
        color,
        fontSize:
          typeof a.fontSize === 'number' && Number.isFinite(a.fontSize)
            ? Math.max(10, Math.min(72, a.fontSize))
            : defaults.fontSize,
        fontFamily: typeof a.fontFamily === 'string' ? a.fontFamily : defaults.fontFamily,
        fontWeight:
          a.fontWeight === 'normal' ||
          a.fontWeight === 'medium' ||
          a.fontWeight === 'semibold' ||
          a.fontWeight === 'bold'
            ? a.fontWeight
            : typeof a.fontWeight === 'number' && Number.isFinite(a.fontWeight)
              ? a.fontWeight
              : (defaults.fontWeight === 'normal' ||
                  defaults.fontWeight === 'medium' ||
                  defaults.fontWeight === 'semibold' ||
                  defaults.fontWeight === 'bold'
                  ? defaults.fontWeight
                  : undefined),
        maxWidth:
          typeof a.maxWidth === 'number' && Number.isFinite(a.maxWidth)
            ? Math.max(140, Math.min(840, a.maxWidth))
            : undefined,
        padding:
          typeof a.padding === 'number' && Number.isFinite(a.padding)
            ? Math.max(4, Math.min(40, a.padding))
            : undefined,
        opacity:
          typeof a.opacity === 'number' && Number.isFinite(a.opacity)
            ? Math.max(0.2, Math.min(1, a.opacity))
            : undefined,
        createdAt: now,
        expiresAt,
      };
    default:
      return null;
  }
}

export function summarizeToolCall(call: ToolCall): string {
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
    case 'focus_app':
      return `Switch to ${String(a.app ?? 'app')}`;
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
    case 'update_annotation':
      return 'Update on-screen text/drawing';
    case 'clear_annotations':
      return 'Clear overlay';
    case 'set_note_style':
      return 'Update note style';
    case 'screenshot':
      return 'Inspect screen';
    case 'zoom_region':
      return `Zoom region${label} (${Math.round(clampCoord1000(a.x1))},${Math.round(clampCoord1000(a.y1))} → ${Math.round(clampCoord1000(a.x2))},${Math.round(clampCoord1000(a.y2))})`;
    case 'read_ui_tree':
      return typeof a.query === 'string' && a.query.trim()
        ? `Read UI tree ("${a.query.trim()}")`
        : 'Read UI tree';
    case 'click_element':
      return `Click element #${Math.round(finiteNum(a.ref, 0))}`;
    case 'finish':
      return `Done: ${String(a.summary ?? '').slice(0, 80)}`;
    default:
      return call.name;
  }
}
