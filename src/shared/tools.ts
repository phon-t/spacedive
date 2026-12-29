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
    name: 'drag_path',
    description:
      'Draw one continuous multi-point curve/stroke in a paint or canvas app (single mouse-down across all points, smooth interpolation, single mouse-up). Ideal for faces, hair, eyes, and curved lines in Paint/Krita/Excalidraw.',
    category: 'computer',
    parameters: {
      type: 'object',
      properties: {
        points: {
          type: 'array',
          description: 'Ordered list of 2..48 {x, y} waypoints in 0..1000 screen coordinates.',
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
      },
      required: ['points'],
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
    name: 'press_keys_burst',
    description:
      'Rapidly press a sequence of keys in one atomic native burst (up to 32 keys, 15-80ms apart) — ideal for fast games (e.g. 2048 arrow bursts), rapid navigation, or nudging sliders/timelines at 300+ actions/min.',
    category: 'computer',
    parameters: {
      type: 'object',
      properties: {
        keys: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered sequence of keys to tap rapidly, e.g. ["Up","Left","Down","Left"].',
        },
        intervalMs: {
          type: 'number',
          description: 'Delay between keys in ms (10..300, default 28).',
        },
        label: { type: 'string' },
      },
      required: ['keys'],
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
    name: 'watch_screen',
    description:
      'Continuously watch the live screen (e.g. webcam/Photo Booth, loading spinner, render bar, or live game) and return immediately as soon as meaningful visual motion/change happens, or when timeoutSec elapses.',
    category: 'session',
    parameters: {
      type: 'object',
      properties: {
        timeoutSec: { type: 'number', description: 'Maximum seconds to watch (0.5..12, default 4).' },
        reason: { type: 'string', description: 'What visual event you are watching for.' },
      },
    },
  },
  {
    name: 'confirm_action',
    description:
      'Pause and anchor a Skydive-style review confirmation pill directly at (x, y) on screen (e.g. over Gmail Send or Delete) so the user can approve by click, Enter, or saying "yes / go ahead / send it" before you execute.',
    category: 'session',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Short confirmation prompt (e.g. "Send email to Andrew?").' },
        reason: { type: 'string', description: 'Why review is requested.' },
        x: { type: 'number', description: 'Optional 0..1000 horizontal anchor over the target button.' },
        y: { type: 'number', description: 'Optional 0..1000 vertical anchor over the target button.' },
      },
      required: ['summary'],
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
        id: { type: 'string' },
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
    description: 'Draw a pixel-true crisp circle highlight around a UI element on the overlay.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        groupId: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        radius: { type: 'number', description: 'Radius in 0..500 units.' },
        label: { type: 'string' },
        color: { type: 'string' },
        fill: { type: 'string' },
        fillOpacity: { type: 'number' },
        strokeWidth: { type: 'number' },
        dashed: { type: 'boolean' },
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
        id: { type: 'string' },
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
    description: 'Draw a crisp rounded rectangle highlight box on the overlay.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        groupId: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        endX: { type: 'number' },
        endY: { type: 'number' },
        label: { type: 'string' },
        color: { type: 'string' },
        fill: { type: 'string' },
        fillOpacity: { type: 'number' },
        strokeWidth: { type: 'number' },
        dashed: { type: 'boolean' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
      },
      required: ['x', 'y', 'endX', 'endY'],
    },
  },
  {
    name: 'draw_arrow',
    description: 'Draw a sleek straight or gracefully curved arrow pointing from (x, y) to (endX, endY) on the overlay.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        groupId: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        endX: { type: 'number' },
        endY: { type: 'number' },
        curved: { type: 'boolean', description: 'Graceful organic arc (default true).' },
        label: { type: 'string' },
        color: { type: 'string' },
        strokeWidth: { type: 'number' },
        dashed: { type: 'boolean' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
      },
      required: ['x', 'y', 'endX', 'endY'],
    },
  },
  {
    name: 'draw_path',
    description: 'Draw a smooth Bezier-interpolated ink stroke on the overlay through normalized 0..1000 points.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        groupId: { type: 'string' },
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
        smooth: { type: 'boolean', description: 'Smooth Catmull-Rom curve fitting (default true).' },
        closed: { type: 'boolean', description: 'Close the shape path.' },
        fill: { type: 'string' },
        fillOpacity: { type: 'number' },
        label: { type: 'string' },
        color: { type: 'string' },
        strokeWidth: { type: 'number' },
        dashed: { type: 'boolean' },
        durationSec: { type: 'number', description: 'Optional auto-erase seconds (0 = keep).' },
      },
      required: ['points'],
    },
  },
  {
    name: 'show_badge',
    description:
      'Display or smoothly update a Skydive-style floating glass label or live scorecard pill directly on screen (e.g. player names above heads like "Luke" with score "0" -> "1", or status tags). Pass a stable id to update in place without flicker.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Stable ID (e.g. "player_luke") so future calls update in place.' },
        groupId: { type: 'string' },
        x: { type: 'number', description: 'Horizontal center 0..1000.' },
        y: { type: 'number', description: 'Vertical center 0..1000.' },
        title: { type: 'string', description: 'Primary label text (e.g. "Luke").' },
        value: { type: 'string', description: 'Optional prominent value/score pill (e.g. "0", "2", "WINNER").' },
        subtitle: { type: 'string', description: 'Optional secondary caption.' },
        color: { type: 'string', description: 'Accent hex color.' },
        background: { type: 'string', description: 'Optional custom background color.' },
        textColor: { type: 'string', description: 'Optional custom text color.' },
        fontSize: { type: 'number', description: 'Font size in px (11..64).' },
        durationSec: { type: 'number', description: 'Auto-erase seconds (0 = sticky).' },
      },
      required: ['x', 'y', 'title'],
    },
  },
  {
    name: 'draw_canvas',
    description:
      'Atomic Skydive Glass & Ink Canvas command: draw, compose, or update multiple crisp vector shapes, smooth ink paths, SVG paths, curved arrows, built-in icons (rock, paper, scissors, check, cross, star, heart, trophy, camera, spark, crown, warning), badges, and notes in ONE flicker-free frame.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: 'Optional group tag for replacing or clearing this drawing atomically.' },
        replaceGroup: { type: 'boolean', description: 'If true, replaces existing elements sharing groupId.' },
        clearFirst: { type: 'boolean', description: 'If true, clears previous overlay annotations first.' },
        durationSec: { type: 'number', description: 'Default auto-erase seconds for elements (0 = keep).' },
        elements: {
          type: 'array',
          description: 'List of vector elements to render atomically.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              kind: {
                type: 'string',
                enum: ['circle', 'ellipse', 'rect', 'line', 'arrow', 'path', 'svg_path', 'badge', 'note', 'icon'],
              },
              x: { type: 'number' },
              y: { type: 'number' },
              endX: { type: 'number' },
              endY: { type: 'number' },
              radius: { type: 'number' },
              rx: { type: 'number' },
              ry: { type: 'number' },
              points: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' } },
                },
              },
              svgPath: { type: 'string', description: 'Normalized 0..1000 SVG path d string (for kind="svg_path").' },
              iconName: { type: 'string', description: 'Built-in crisp vector icon name (rock, paper, scissors, check, cross, star, heart, trophy, camera, spark, crown, warning).' },
              title: { type: 'string' },
              value: { type: 'string' },
              subtitle: { type: 'string' },
              text: { type: 'string' },
              label: { type: 'string' },
              color: { type: 'string' },
              fill: { type: 'string' },
              fillOpacity: { type: 'number' },
              background: { type: 'string' },
              textColor: { type: 'string' },
              strokeWidth: { type: 'number' },
              fontSize: { type: 'number' },
              fontFamily: { type: 'string' },
              fontWeight: { type: 'string' },
              smooth: { type: 'boolean' },
              curved: { type: 'boolean' },
              dashed: { type: 'boolean' },
              closed: { type: 'boolean' },
            },
            required: ['kind'],
          },
        },
      },
      required: ['elements'],
    },
  },
  {
    name: 'show_note',
    description: 'Display crisp floating text directly on top of the screen with full font, size, width, color, and optional auto-erase controls.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        groupId: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        text: { type: 'string' },
        background: { type: 'string', description: 'Hex background color (default crisp white #ffffff for standout legibility).' },
        textColor: { type: 'string', description: 'Hex text color (default #111827).' },
        fontSize: { type: 'number', description: 'Font size in px (10..72).' },
        fontFamily: { type: 'string', description: 'Font style: "sans", "serif", "mono", or "handwriting".' },
        fontWeight: { type: 'string', description: 'Weight: "normal", "medium", "semibold", or "bold".' },
        align: { type: 'string', enum: ['left', 'center', 'right'] },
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
    description: 'Edit, expand, shrink, move, recolor, update score/value, or change the font/size/weight of an existing on-screen note, badge, speech text, or drawing.',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional exact annotation ID.' },
        groupId: { type: 'string', description: 'Optional group ID to update all elements in a drawing group.' },
        target: { type: 'string', description: 'Which annotation to edit when id is omitted: "latest", "note", "badge", "speech", or "all".' },
        text: { type: 'string' },
        title: { type: 'string' },
        value: { type: 'string' },
        subtitle: { type: 'string' },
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
    description: 'Remove all pointers, drawings, badges, and notes from the overlay (or a specific groupId).',
    category: 'overlay',
    parameters: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: 'Optional groupId to clear selectively.' },
      },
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
    case 'drag_path': {
      const rawPts = Array.isArray(a.points) ? a.points : [];
      const points = rawPts
        .filter((p): p is { x: unknown; y: unknown } => typeof p === 'object' && p !== null)
        .slice(0, 48)
        .map((p) => ({ x: norm1000ToUnit(p.x), y: norm1000ToUnit(p.y) }));
      if (points.length < 2) return null;
      return {
        type: 'drag_path',
        x: points[0].x,
        y: points[0].y,
        endX: points[points.length - 1].x,
        endY: points[points.length - 1].y,
        points,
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
    case 'press_keys_burst':
      return {
        type: 'key_burst',
        keys: Array.isArray(a.keys) ? a.keys.map(String).slice(0, 32) : [],
        intervalMs:
          typeof a.intervalMs === 'number' && Number.isFinite(a.intervalMs)
            ? Math.max(10, Math.min(300, Math.round(a.intervalMs)))
            : 28,
        label: typeof a.label === 'string' ? a.label : undefined,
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

export interface OverlayDefaults {
  accentColor: string;
  noteBackground: string;
  noteTextColor: string;
  strokeWidth: number;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: string;
  showCanvasLabels?: boolean;
}

function parseFontWeight(
  raw: unknown,
  fallback?: string,
): OverlayAnnotation['fontWeight'] {
  if (raw === 'normal' || raw === 'medium' || raw === 'semibold' || raw === 'bold') return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (fallback === 'normal' || fallback === 'medium' || fallback === 'semibold' || fallback === 'bold') {
    return fallback;
  }
  return undefined;
}

export const DEFAULT_ANNOTATION_DURATION_MS = 24_000;

export function parseOverlayAnnotation(
  call: ToolCall,
  fallbackId: string,
  defaults: OverlayDefaults,
): OverlayAnnotation | null {
  const a = call.args;
  const now = Date.now();
  const id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : fallbackId;
  const groupId = typeof a.groupId === 'string' && a.groupId.trim() ? a.groupId.trim() : undefined;
  const color = typeof a.color === 'string' ? a.color : defaults.accentColor;
  const label = typeof a.label === 'string' ? a.label : undefined;
  const fill = typeof a.fill === 'string' ? a.fill : undefined;
  const fillOpacity =
    typeof a.fillOpacity === 'number' && Number.isFinite(a.fillOpacity)
      ? Math.max(0, Math.min(1, a.fillOpacity))
      : undefined;
  const dashed = typeof a.dashed === 'boolean' ? a.dashed : undefined;
  const strokeWidth =
    typeof a.strokeWidth === 'number' && Number.isFinite(a.strokeWidth)
      ? Math.max(1, Math.min(14, a.strokeWidth))
      : defaults.strokeWidth;
  const explicitPersistent = a.persistent === true || a.durationSec === 0;
  const explicitDurationMs =
    typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0
      ? Math.min(120_000, Math.round(a.durationSec * 1000))
      : undefined;
  const explicitExpiresAt = explicitDurationMs ? now + explicitDurationMs : undefined;
  // Notes and Teach-mode marks auto-expire after 24s by default so they never linger forever on screen.
  const defaultExpiresAt = explicitPersistent
    ? undefined
    : (explicitExpiresAt ?? now + DEFAULT_ANNOTATION_DURATION_MS);

  switch (call.name) {
    case 'show_pointer':
      return {
        id,
        groupId,
        kind: 'pointer',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        label,
        color,
        createdAt: now,
        expiresAt: explicitPersistent ? undefined : (explicitExpiresAt ?? now + 18_000),
      };
    case 'draw_circle':
      return {
        id,
        groupId,
        kind: 'circle',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        radius: Math.max(0.015, Math.min(0.45, finiteNum(a.radius, 42) / 1000)),
        label,
        color,
        fill,
        fillOpacity,
        dashed,
        strokeWidth,
        createdAt: now,
        expiresAt: defaultExpiresAt,
      };
    case 'spotlight':
      return {
        id,
        groupId,
        kind: 'spotlight',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        radius: Math.max(0.04, Math.min(0.35, finiteNum(a.radius, 70) / 1000)),
        label,
        color,
        strokeWidth,
        createdAt: now,
        expiresAt: defaultExpiresAt,
      };
    case 'draw_rect':
      return {
        id,
        groupId,
        kind: 'rect',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        x2: norm1000ToUnit(a.endX ?? a.x2),
        y2: norm1000ToUnit(a.endY ?? a.y2),
        label,
        color,
        fill,
        fillOpacity,
        dashed,
        strokeWidth,
        createdAt: now,
        expiresAt: defaultExpiresAt,
      };
    case 'draw_arrow':
      return {
        id,
        groupId,
        kind: 'arrow',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        x2: norm1000ToUnit(a.endX ?? a.x2),
        y2: norm1000ToUnit(a.endY ?? a.y2),
        curved: typeof a.curved === 'boolean' ? a.curved : true,
        label,
        color,
        dashed,
        strokeWidth,
        createdAt: now,
        expiresAt: defaultExpiresAt,
      };
    case 'draw_path': {
      const rawPts = Array.isArray(a.points) ? a.points : [];
      const points = rawPts
        .filter((p): p is { x: unknown; y: unknown } => typeof p === 'object' && p !== null)
        .map((p) => ({ x: norm1000ToUnit(p.x), y: norm1000ToUnit(p.y) }));
      if (points.length < 2) return null;
      return {
        id,
        groupId,
        kind: 'path',
        x: points[0].x,
        y: points[0].y,
        points,
        smooth: typeof a.smooth === 'boolean' ? a.smooth : true,
        closed: typeof a.closed === 'boolean' ? a.closed : false,
        fill,
        fillOpacity,
        dashed,
        label,
        color,
        strokeWidth,
        createdAt: now,
        expiresAt: defaultExpiresAt,
      };
    }
    case 'show_badge':
      return {
        id,
        groupId,
        kind: 'badge',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        text: typeof a.title === 'string' ? a.title : typeof a.text === 'string' ? a.text : '',
        badgeValue: a.value !== undefined && a.value !== null ? String(a.value) : undefined,
        badgeSubtitle: typeof a.subtitle === 'string' ? a.subtitle : undefined,
        color,
        background: typeof a.background === 'string' ? a.background : undefined,
        textColor: typeof a.textColor === 'string' ? a.textColor : undefined,
        fontSize:
          typeof a.fontSize === 'number' && Number.isFinite(a.fontSize)
            ? Math.max(11, Math.min(64, a.fontSize))
            : undefined,
        createdAt: now,
        expiresAt: explicitExpiresAt,
      };
    case 'show_note':
      return {
        id,
        groupId,
        kind: 'note',
        x: norm1000ToUnit(a.x),
        y: norm1000ToUnit(a.y),
        text: typeof a.text === 'string' ? a.text : '',
        background: typeof a.background === 'string' ? a.background : (defaults.noteBackground || '#ffffff'),
        textColor: typeof a.textColor === 'string' ? a.textColor : (defaults.noteTextColor || '#111827'),
        color,
        align: a.align === 'left' || a.align === 'center' || a.align === 'right' ? a.align : undefined,
        fontSize:
          typeof a.fontSize === 'number' && Number.isFinite(a.fontSize)
            ? Math.max(10, Math.min(72, a.fontSize))
            : defaults.fontSize,
        fontFamily: typeof a.fontFamily === 'string' ? a.fontFamily : defaults.fontFamily,
        fontWeight: parseFontWeight(a.fontWeight, defaults.fontWeight),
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
        expiresAt: defaultExpiresAt,
      };
    default:
      return null;
  }
}

/**
 * Parses an atomic `draw_canvas` tool call into crisp OverlayAnnotations sharing an optional groupId.
 */
export function parseCanvasElements(
  args: Record<string, unknown>,
  defaults: OverlayDefaults,
): { groupId?: string; replaceGroup: boolean; clearFirst: boolean; items: OverlayAnnotation[] } {
  const groupId = typeof args.groupId === 'string' && args.groupId.trim() ? args.groupId.trim() : undefined;
  const replaceGroup = Boolean(args.replaceGroup);
  const clearFirst = Boolean(args.clearFirst);
  const defaultPersistent = args.persistent === true || args.durationSec === 0;
  const defaultDurationSec =
    typeof args.durationSec === 'number' && Number.isFinite(args.durationSec) && args.durationSec > 0
      ? args.durationSec
      : undefined;
  const rawEls = Array.isArray(args.elements) ? args.elements : [];
  const now = Date.now();
  const items: OverlayAnnotation[] = [];

  for (let i = 0; i < rawEls.length && items.length < 36; i++) {
    const raw = rawEls[i];
    if (!raw || typeof raw !== 'object') continue;
    const el = raw as Record<string, unknown>;
    const kind = String(el.kind ?? '').toLowerCase();
    const id =
      typeof el.id === 'string' && el.id.trim()
        ? el.id.trim()
        : `cv_${now}_${i}_${Math.random().toString(36).slice(2, 5)}`;
    const color = typeof el.color === 'string' ? el.color : defaults.accentColor;
    const strokeWidth =
      typeof el.strokeWidth === 'number' && Number.isFinite(el.strokeWidth)
        ? Math.max(1, Math.min(14, el.strokeWidth))
        : defaults.strokeWidth;
    const elPersistent = el.persistent === true || el.durationSec === 0 || (el.durationSec === undefined && defaultPersistent);
    const durSec =
      typeof el.durationSec === 'number' && Number.isFinite(el.durationSec) && el.durationSec > 0
        ? el.durationSec
        : defaultDurationSec;
    const expiresAt = elPersistent
      ? undefined
      : durSec && durSec > 0
        ? now + Math.min(120_000, Math.round(durSec * 1000))
        : kind === 'badge'
          ? undefined
          : now + DEFAULT_ANNOTATION_DURATION_MS;
    const label = typeof el.label === 'string' ? el.label : undefined;
    const showLabel =
      typeof el.showLabel === 'boolean'
        ? el.showLabel
        : typeof args.showLabels === 'boolean'
          ? args.showLabels
          : Boolean(defaults.showCanvasLabels);
    const fill = typeof el.fill === 'string' ? el.fill : undefined;
    const fillOpacity =
      typeof el.fillOpacity === 'number' && Number.isFinite(el.fillOpacity)
        ? Math.max(0, Math.min(1, el.fillOpacity))
        : undefined;
    const dashed = typeof el.dashed === 'boolean' ? el.dashed : undefined;

    if (kind === 'circle') {
      items.push({
        id, groupId, kind: 'circle',
        x: norm1000ToUnit(el.x), y: norm1000ToUnit(el.y),
        radius: Math.max(0.01, Math.min(0.45, finiteNum(el.radius, 42) / 1000)),
        color, fill, fillOpacity, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'ellipse') {
      items.push({
        id, groupId, kind: 'ellipse',
        x: norm1000ToUnit(el.x), y: norm1000ToUnit(el.y),
        rx: Math.max(0.01, Math.min(0.48, finiteNum(el.rx ?? el.radius, 50) / 1000)),
        ry: Math.max(0.01, Math.min(0.48, finiteNum(el.ry ?? el.radius, 35) / 1000)),
        color, fill, fillOpacity, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'rect') {
      items.push({
        id, groupId, kind: 'rect',
        x: norm1000ToUnit(el.x), y: norm1000ToUnit(el.y),
        x2: norm1000ToUnit(el.endX ?? el.x2), y2: norm1000ToUnit(el.endY ?? el.y2),
        color, fill, fillOpacity, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'line') {
      items.push({
        id, groupId, kind: 'line',
        x: norm1000ToUnit(el.x), y: norm1000ToUnit(el.y),
        x2: norm1000ToUnit(el.endX ?? el.x2), y2: norm1000ToUnit(el.endY ?? el.y2),
        color, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'arrow') {
      items.push({
        id, groupId, kind: 'arrow',
        x: norm1000ToUnit(el.x), y: norm1000ToUnit(el.y),
        x2: norm1000ToUnit(el.endX ?? el.x2), y2: norm1000ToUnit(el.endY ?? el.y2),
        curved: typeof el.curved === 'boolean' ? el.curved : true,
        color, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'path') {
      const rawPts = Array.isArray(el.points) ? el.points : [];
      const points = rawPts
        .filter((p): p is { x: unknown; y: unknown } => typeof p === 'object' && p !== null)
        .map((p) => ({ x: norm1000ToUnit(p.x), y: norm1000ToUnit(p.y) }));
      if (points.length >= 2) {
        items.push({
          id, groupId, kind: 'path',
          x: points[0].x, y: points[0].y, points,
          smooth: typeof el.smooth === 'boolean' ? el.smooth : true,
          closed: typeof el.closed === 'boolean' ? el.closed : false,
          color, fill, fillOpacity, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
        });
      }
    } else if (kind === 'svg_path' && typeof el.svgPath === 'string' && el.svgPath.trim()) {
      items.push({
        id, groupId, kind: 'svg_path',
        x: norm1000ToUnit(el.x, 500), y: norm1000ToUnit(el.y, 500),
        svgPath: el.svgPath.trim(),
        color, fill, fillOpacity, dashed, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'icon' && typeof el.iconName === 'string' && el.iconName.trim()) {
      items.push({
        id, groupId, kind: 'icon',
        x: norm1000ToUnit(el.x, 500), y: norm1000ToUnit(el.y, 500),
        radius: Math.max(0.025, Math.min(0.28, finiteNum(el.radius, 64) / 1000)),
        iconName: el.iconName.trim().toLowerCase(),
        color, strokeWidth, label, showLabel, createdAt: now, expiresAt,
      });
    } else if (kind === 'badge') {
      items.push({
        id, groupId, kind: 'badge',
        x: norm1000ToUnit(el.x, 500), y: norm1000ToUnit(el.y, 200),
        text: typeof el.title === 'string' ? el.title : typeof el.text === 'string' ? el.text : '',
        badgeValue: el.value !== undefined && el.value !== null ? String(el.value) : undefined,
        badgeSubtitle: typeof el.subtitle === 'string' ? el.subtitle : undefined,
        color,
        background: typeof el.background === 'string' ? el.background : undefined,
        textColor: typeof el.textColor === 'string' ? el.textColor : undefined,
        fontSize:
          typeof el.fontSize === 'number' && Number.isFinite(el.fontSize)
            ? Math.max(11, Math.min(64, el.fontSize))
            : undefined,
        createdAt: now, expiresAt,
      });
    } else if (kind === 'note') {
      items.push({
        id, groupId, kind: 'note',
        x: norm1000ToUnit(el.x, 500), y: norm1000ToUnit(el.y, 300),
        text: typeof el.text === 'string' ? el.text : '',
        background: typeof el.background === 'string' ? el.background : (defaults.noteBackground || '#ffffff'),
        textColor: typeof el.textColor === 'string' ? el.textColor : (defaults.noteTextColor || '#111827'),
        color,
        fontSize:
          typeof el.fontSize === 'number' && Number.isFinite(el.fontSize)
            ? Math.max(10, Math.min(72, el.fontSize))
            : defaults.fontSize,
        fontFamily: typeof el.fontFamily === 'string' ? el.fontFamily : defaults.fontFamily,
        fontWeight: parseFontWeight(el.fontWeight, defaults.fontWeight),
        createdAt: now, expiresAt,
      });
    }
  }

  return { groupId, replaceGroup, clearFirst, items };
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
    case 'drag_path': {
      const n = Array.isArray(a.points) ? a.points.length : 0;
      return `Draw stroke${label} (${n} pts)`;
    }
    case 'scroll':
      return `Scroll ${finiteNum(a.dy, 0) >= 0 ? 'down' : 'up'}`;
    case 'type_text': {
      const txt = String(a.text ?? '');
      const preview = txt.length > 48 ? `${txt.slice(0, 48)}…` : txt;
      return `Type "${preview}"`;
    }
    case 'press_key':
      return `Press ${String(a.key ?? '')}`;
    case 'press_keys_burst': {
      const ks = Array.isArray(a.keys) ? a.keys.map(String) : [];
      const preview = ks.slice(0, 6).join(' → ') + (ks.length > 6 ? ` (+${ks.length - 6})` : '');
      return `Burst keys (${ks.length}): ${preview}`;
    }
    case 'hotkey':
      return `Shortcut ${Array.isArray(a.keys) ? a.keys.join('+') : ''}`;
    case 'wait':
      return `Wait ${finiteNum(a.durationMs, 0)}ms`;
    case 'watch_screen':
      return `Watch screen${typeof a.reason === 'string' && a.reason.trim() ? `: ${a.reason.trim().slice(0, 40)}` : ''}`;
    case 'confirm_action':
      return `Confirm: ${String(a.summary ?? 'Pending action').slice(0, 56)}`;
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
      return `Ink stroke${label}`;
    case 'show_badge': {
      const title = String(a.title ?? a.text ?? '').slice(0, 32);
      const val = a.value !== undefined ? ` · ${String(a.value)}` : '';
      return `Badge: ${title}${val}`;
    }
    case 'draw_canvas': {
      const count = Array.isArray(a.elements) ? a.elements.length : 0;
      return `Canvas draw (${count} element${count === 1 ? '' : 's'})`;
    }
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
