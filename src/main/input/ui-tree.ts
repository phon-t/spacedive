import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DisplayInfo } from '../../shared/types';

const execFileAsync = promisify(execFile);

export interface UiElement {
  /** 1-based reference ID (e.g. #1, #2, ...) for click_element. */
  ref: number;
  role: string;
  name: string;
  value?: string;
  enabled: boolean;
  /** Exact center normalized to 0..1000 relative to the target display. */
  x: number;
  y: number;
  /** Bounding box in 0..1000 coordinates. */
  bounds: { x1: number; y1: number; x2: number; y2: number };
}

export interface UiTreeResult {
  ok: boolean;
  platform: string;
  windowTitle: string;
  elements: UiElement[];
  message: string;
}

interface RawUiRect {
  role: string;
  name: string;
  value?: string;
  enabled?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

function normalizeElements(
  raw: RawUiRect[],
  display: DisplayInfo,
  usePhysical: boolean,
  maxItems = 60,
): UiElement[] {
  const origin = usePhysical
    ? (display.physicalBounds ?? {
        x: Math.round(display.bounds.x * (display.scaleFactor || 1)),
        y: Math.round(display.bounds.y * (display.scaleFactor || 1)),
        width: Math.round(display.bounds.width * (display.scaleFactor || 1)),
        height: Math.round(display.bounds.height * (display.scaleFactor || 1)),
      })
    : display.bounds;

  const dw = Math.max(1, origin.width);
  const dh = Math.max(1, origin.height);
  const out: UiElement[] = [];

  for (const r of raw) {
    if (out.length >= maxItems) break;
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.w) || !Number.isFinite(r.h)) continue;
    if (r.w <= 1 || r.h <= 1) continue;
    const x1 = Math.max(0, Math.min(1000, Math.round(((r.x - origin.x) / dw) * 1000)));
    const y1 = Math.max(0, Math.min(1000, Math.round(((r.y - origin.y) / dh) * 1000)));
    const x2 = Math.max(0, Math.min(1000, Math.round(((r.x + r.w - origin.x) / dw) * 1000)));
    const y2 = Math.max(0, Math.min(1000, Math.round(((r.y + r.h - origin.y) / dh) * 1000)));
    if (x2 <= x1 || y2 <= y1) continue;
    const cx = Math.round((x1 + x2) / 2);
    const cy = Math.round((y1 + y2) / 2);
    const cleanName = (r.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const cleanRole = (r.role ?? 'control').trim().slice(0, 32);
    if (!cleanName && !r.value) continue;
    out.push({
      ref: out.length + 1,
      role: cleanRole,
      name: cleanName || cleanRole,
      value: r.value ? String(r.value).trim().slice(0, 60) : undefined,
      enabled: r.enabled !== false,
      x: cx,
      y: cy,
      bounds: { x1, y1, x2, y2 },
    });
  }
  return out;
}

export function formatUiTree(res: UiTreeResult): string {
  if (!res.ok || res.elements.length === 0) {
    return res.message || 'No interactive accessibility elements found.';
  }
  const lines = [
    `Active window: "${res.windowTitle}" (${res.elements.length} interactive controls — exact OS center coords in 0..1000):`,
    ...res.elements.map((e) => {
      const val = e.value ? ` value="${e.value}"` : '';
      const dis = e.enabled ? '' : ' [disabled]';
      return `#${e.ref} [${e.role}] "${e.name}"${val}${dis} @ (${e.x}, ${e.y})`;
    }),
    'Use click_element(ref=#) for exact center clicks without pixel guessing.',
  ];
  return lines.join('\n');
}

async function readWindowsUiTree(display: DisplayInfo, query: string, signal?: AbortSignal): Promise<UiTreeResult> {
  const qEsc = query.trim().toLowerCase().replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes | Out-Null
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SDWinFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@ -ErrorAction SilentlyContinue
$hwnd = [SDWinFg]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) { '{"title":"","items":[]}' ; exit 0 }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$title = $root.Current.Name
$q = '${qEsc}'
$allowed = @('button','edit','menuitem','tabitem','checkbox','radiobutton','combobox','hyperlink','listitem','treeitem','document','splitbutton')
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$items = New-Object System.Collections.Generic.List[object]
foreach ($el in $all) {
  if ($items.Count -ge 80) { break }
  try {
    $c = $el.Current
    $ct = ($c.ControlType.ProgrammaticName -replace '^ControlType\\.','').ToLower()
    if ($allowed -notcontains $ct) { continue }
    $r = $c.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -le 2 -or $r.Height -le 2) { continue }
    $name = [string]$c.Name
    if (-not $name) { continue }
    if ($q -and -not $name.ToLower().Contains($q)) { continue }
    $items.Add([PSCustomObject]@{
      role = $ct
      name = $name
      enabled = [bool]$c.IsEnabled
      x = [math]::Round($r.X)
      y = [math]::Round($r.Y)
      w = [math]::Round($r.Width)
      h = [math]::Round($r.Height)
    })
  } catch {}
}
@{ title = [string]$title; items = $items } | ConvertTo-Json -Depth 4 -Compress
`;
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: 6000, signal, maxBuffer: 4 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout.trim() || '{"title":"","items":[]}') as {
    title?: string;
    items?: RawUiRect[];
  };
  const elements = normalizeElements(parsed.items ?? [], display, true, 60);
  return {
    ok: true,
    platform: 'win32',
    windowTitle: parsed.title || 'Foreground Window',
    elements,
    message: formatUiTree({
      ok: true,
      platform: 'win32',
      windowTitle: parsed.title || 'Foreground Window',
      elements,
      message: '',
    }),
  };
}

async function readMacUiTree(display: DisplayInfo, query: string, signal?: AbortSignal): Promise<UiTreeResult> {
  const qJson = JSON.stringify(query.trim().toLowerCase());
  const script = `
ObjC.import('Foundation');
const se = Application('System Events');
const front = se.processes.whose({ frontmost: true })[0];
const win = front.windows[0];
const title = win ? String(win.name() || front.name()) : String(front.name());
const q = ${qJson};
const allowed = new Set(['AXButton','AXTextField','AXTextArea','AXMenuItem','AXTab','AXCheckBox','AXRadioButton','AXPopUpButton','AXComboBox','AXLink']);
const out = [];
function walk(el, depth) {
  if (out.length >= 70 || depth > 5) return;
  try {
    const role = String(el.role() || '');
    if (allowed.has(role)) {
      const pos = el.position();
      const sz = el.size();
      const name = String(el.title() || el.description() || el.name() || '').trim();
      if (name && pos && sz && sz[0] > 2 && sz[1] > 2) {
        if (!q || name.toLowerCase().includes(q)) {
          out.push({ role: role.replace(/^AX/,'').toLowerCase(), name, enabled: Boolean(el.enabled()), x: pos[0], y: pos[1], w: sz[0], h: sz[1] });
        }
      }
    }
    const kids = el.uiElements();
    for (let i = 0; i < Math.min(kids.length, 40); i++) walk(kids[i], depth + 1);
  } catch (e) {}
}
if (win) walk(win, 0);
JSON.stringify({ title, items: out });
`;
  const { stdout } = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', script], {
    timeout: 6000,
    signal,
    maxBuffer: 4 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout.trim() || '{"title":"","items":[]}') as {
    title?: string;
    items?: RawUiRect[];
  };
  const elements = normalizeElements(parsed.items ?? [], display, false, 60);
  return {
    ok: true,
    platform: 'darwin',
    windowTitle: parsed.title || 'Frontmost App',
    elements,
    message: formatUiTree({
      ok: true,
      platform: 'darwin',
      windowTitle: parsed.title || 'Frontmost App',
      elements,
      message: '',
    }),
  };
}

async function readLinuxUiTree(display: DisplayInfo, query: string, signal?: AbortSignal): Promise<UiTreeResult> {
  const py = `
import json, sys
q = (sys.argv[1] if len(sys.argv) > 1 else "").strip().lower()
try:
    import pyatspi
except Exception as e:
    print(json.dumps({"error": "pyatspi unavailable"}))
    sys.exit(0)
desktop = pyatspi.Registry.getDesktop(0)
allowed = {"push button","text","entry","menu item","page tab","check box","radio button","combo box","link","list item","tree item"}
items = []
title = ""
for app in desktop:
    try:
        for w in app:
            st = w.getState()
            if not st.contains(pyatspi.STATE_ACTIVE):
                continue
            title = w.name or app.name or ""
            stack = [(w, 0)]
            while stack and len(items) < 70:
                node, depth = stack.pop()
                if depth > 6:
                    continue
                try:
                    role = (node.getRoleName() or "").lower()
                    name = (node.name or "").strip()
                    if role in allowed and name:
                        comp = node.queryComponent()
                        bb = comp.getExtents(pyatspi.DESKTOP_COORDS)
                        if bb.width > 2 and bb.height > 2 and (not q or q in name.lower()):
                            items.append({"role": role, "name": name, "enabled": node.getState().contains(pyatspi.STATE_ENABLED), "x": bb.x, "y": bb.y, "w": bb.width, "h": bb.height})
                    for i in range(min(node.childCount, 35)):
                        c = node.getChildAtIndex(i)
                        if c is not None:
                            stack.append((c, depth + 1))
                except Exception:
                    pass
    except Exception:
        pass
print(json.dumps({"title": title, "items": items}))
`;
  const { stdout } = await execFileAsync('python3', ['-c', py, query], {
    timeout: 6000,
    signal,
    maxBuffer: 4 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout.trim() || '{"title":"","items":[]}') as {
    error?: string;
    title?: string;
    items?: RawUiRect[];
  };
  if (parsed.error) {
    return {
      ok: false,
      platform: 'linux',
      windowTitle: '',
      elements: [],
      message:
        'Linux AT-SPI2 UI tree is unavailable (python3-pyatspi is not installed). Install it with: Debian/Ubuntu/XFCE: `sudo apt install -y python3-pyatspi gir1.2-atspi-2.0 at-spi2-core` · Fedora: `sudo dnf install -y python3-pyatspi` · Arch: `sudo pacman -S python-pyatspi`. Falling back to zoom_region / pixel clicks for now.',
    };
  }
  const elements = normalizeElements(parsed.items ?? [], display, false, 60);
  return {
    ok: true,
    platform: 'linux',
    windowTitle: parsed.title || 'Active Window',
    elements,
    message: formatUiTree({
      ok: true,
      platform: 'linux',
      windowTitle: parsed.title || 'Active Window',
      elements,
      message: '',
    }),
  };
}

export async function readUiTree(
  display: DisplayInfo,
  opts: { query?: string; dryRun?: boolean; signal?: AbortSignal } = {},
): Promise<UiTreeResult> {
  const query = opts.query ?? '';
  if (opts.dryRun) {
    const mockElements: UiElement[] = [
      { ref: 1, role: 'edit', name: 'Search', enabled: true, x: 460, y: 120, bounds: { x1: 300, y1: 100, x2: 620, y2: 140 } },
      { ref: 2, role: 'button', name: 'Save', enabled: true, x: 820, y: 88, bounds: { x1: 785, y1: 70, x2: 855, y2: 106 } },
      { ref: 3, role: 'button', name: 'Cancel', enabled: true, x: 900, y: 88, bounds: { x1: 865, y1: 70, x2: 935, y2: 106 } },
    ].filter((e) => !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase()));
    const res: UiTreeResult = {
      ok: true,
      platform: process.platform,
      windowTitle: 'Dry-Run Window',
      elements: mockElements,
      message: '',
    };
    res.message = formatUiTree(res);
    return res;
  }

  try {
    if (process.platform === 'win32') return await readWindowsUiTree(display, query, opts.signal);
    if (process.platform === 'darwin') return await readMacUiTree(display, query, opts.signal);
    return await readLinuxUiTree(display, query, opts.signal);
  } catch (err) {
    return {
      ok: false,
      platform: process.platform,
      windowTitle: '',
      elements: [],
      message: `UI tree inspection failed (${err instanceof Error ? err.message : String(err)}). Use zoom_region or pixel click instead.`,
    };
  }
}
