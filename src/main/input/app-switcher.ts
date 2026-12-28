import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FocusAppResult {
  ok: boolean;
  message: string;
  matchedTitle?: string;
}

/** Common friendly names mapped to executable/process names across OSes. */
const WIN_APP_ALIASES: Record<string, string[]> = {
  chrome: ['chrome'],
  'google chrome': ['chrome'],
  edge: ['msedge'],
  'microsoft edge': ['msedge'],
  firefox: ['firefox'],
  brave: ['brave'],
  vscode: ['Code'],
  'vs code': ['Code'],
  code: ['Code'],
  explorer: ['explorer'],
  'file explorer': ['explorer'],
  files: ['explorer'],
  notepad: ['notepad'],
  terminal: ['WindowsTerminal', 'wt', 'pwsh', 'cmd'],
  powershell: ['pwsh', 'powershell'],
  cmd: ['cmd'],
  settings: ['SystemSettings'],
  spotify: ['Spotify'],
  discord: ['Discord'],
  slack: ['Slack'],
  telegram: ['Telegram'],
  whatsapp: ['WhatsApp'],
  calculator: ['CalculatorApp', 'calc'],
  calc: ['CalculatorApp', 'calc'],
  paint: ['mspaint'],
};

const WIN_LAUNCH_MAP: Record<string, string> = {
  chrome: 'chrome.exe',
  'google chrome': 'chrome.exe',
  edge: 'msedge.exe',
  'microsoft edge': 'msedge.exe',
  firefox: 'firefox.exe',
  brave: 'brave.exe',
  vscode: 'code',
  'vs code': 'code',
  code: 'code',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  files: 'explorer.exe',
  notepad: 'notepad.exe',
  terminal: 'wt.exe',
  powershell: 'powershell.exe',
  cmd: 'cmd.exe',
  settings: 'ms-settings:',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  paint: 'mspaint.exe',
};

const LINUX_LAUNCH_ALIASES: Record<string, string[]> = {
  chrome: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'],
  'google chrome': ['google-chrome', 'google-chrome-stable', 'chromium'],
  brave: ['brave-browser', 'brave'],
  firefox: ['firefox', 'firefox-esr'],
  edge: ['microsoft-edge', 'microsoft-edge-stable'],
  vscode: ['code'],
  'vs code': ['code'],
  code: ['code'],
  mousepad: ['mousepad', 'org.xfce.mousepad'],
  notepad: ['mousepad', 'gedit', 'xed', 'kate', 'org.xfce.mousepad'],
  'text editor': ['mousepad', 'gedit', 'org.xfce.mousepad'],
  terminal: ['xfce4-terminal', 'gnome-terminal', 'konsole', 'x-terminal-emulator', 'kitty', 'alacritty'],
  files: ['thunar', 'nautilus', 'dolphin', 'pcmanfm'],
  'file manager': ['thunar', 'nautilus', 'dolphin'],
  explorer: ['thunar', 'nautilus', 'dolphin'],
  paint: ['gimp', 'kolourpaint', 'mtpaint', 'pinta'],
  calculator: ['galculator', 'gnome-calculator', 'qalculate-gtk', 'mate-calc'],
  calc: ['galculator', 'gnome-calculator', 'qalculate-gtk'],
};

export function normalizeAppQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 80);
}

/**
 * Formats a consistent, safe not-installed message for `focus_app` across all OSes:
 * - Explicitly tells the model the app is not installed
 * - Lists verified installed alternatives when available
 * - Instructs the model NOT to substitute a web version or click first-run/consent prompts without asking
 */
export function formatAppNotInstalledMessage(query: string, installedAlternatives: string[]): string {
  const alts = Array.from(new Set(installedAlternatives.map((a) => a.trim()).filter(Boolean))).slice(0, 8);
  const altText =
    alts.length > 0
      ? ` Installed alternatives available on this machine: ${alts.join(', ')}.`
      : ' No directly matching installed alternatives were detected.';
  return `App "${query}" is not installed on this machine.${altText} Inform the user that "${query}" is not installed and offer these installed alternatives. Do NOT substitute a web version in the browser and do NOT click through first-run, consent, cookie, or sign-in prompts without asking the user first.`;
}

function getAlternativeCategory(query: string): 'paint' | 'browser' | 'editor' | 'terminal' | 'media' | 'general' {
  const q = query.toLowerCase();
  if (/paint|photoshop|gimp|krita|figma|illustrator|inkscape|freeform|draw|sketch|canva|procreate|aseprite|pinta|kolourpaint/.test(q)) {
    return 'paint';
  }
  if (/chrome|firefox|edge|safari|brave|arc|opera|vivaldi|browser/.test(q)) {
    return 'browser';
  }
  if (/code|vscode|cursor|notepad|sublime|vim|neovim|gedit|mousepad|kate|word|docs|writer|textedit|obsidian|notion/.test(q)) {
    return 'editor';
  }
  if (/terminal|iterm|powershell|cmd|wt|konsole|kitty|alacritty|wezterm/.test(q)) {
    return 'terminal';
  }
  if (/premiere|davinci|resolve|vlc|obs|spotify|itunes|music|video|capcut|final cut|blender/.test(q)) {
    return 'media';
  }
  return 'general';
}

function sanitizeExecError(err: unknown): string {
  if (!err) return 'unknown error';
  const raw = err instanceof Error ? err.message : String(err);
  // Node execFile puts the full command line (incl. inline PS script) on line 1 of error messages.
  const firstLine = raw.split(/\r?\n/)[0] ?? raw;
  if (/^Command failed:/i.test(firstLine)) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    if (stderr) return stderr.split(/\r?\n/)[0].slice(0, 140);
    return 'window not found or inaccessible';
  }
  return firstLine.slice(0, 160);
}

/**
 * Native cross-platform app switcher/launcher.
 * Replaces slow multi-turn Alt+Tab / Start-Menu vision loops with a single fast OS call.
 * All app names are passed via env variables / argv (never interpolated into shell code).
 */
export async function focusOrLaunchApp(
  rawApp: string,
  opts: { launchIfMissing?: boolean; dryRun?: boolean; signal?: AbortSignal } = {},
): Promise<FocusAppResult> {
  const query = normalizeAppQuery(rawApp);
  if (!query) {
    return { ok: false, message: 'App name cannot be empty.' };
  }
  if (opts.dryRun) {
    return {
      ok: true,
      message: `[Dry-run] Would focus "${query}"${opts.launchIfMissing ? ' (or launch if not running)' : ''}.`,
      matchedTitle: query,
    };
  }

  try {
    if (process.platform === 'win32') {
      return await focusAppWindows(query, Boolean(opts.launchIfMissing), opts.signal);
    }
    if (process.platform === 'darwin') {
      return await focusAppMac(query, Boolean(opts.launchIfMissing), opts.signal);
    }
    return await focusAppLinux(query, Boolean(opts.launchIfMissing), opts.signal);
  } catch (err) {
    return { ok: false, message: `Could not switch to "${query}": ${sanitizeExecError(err)}` };
  }
}

const WIN_CATEGORY_PROBES: Record<ReturnType<typeof getAlternativeCategory>, Array<{ label: string; cmds: string[] }>> = {
  paint: [
    { label: 'Paint (mspaint)', cmds: ['mspaint.exe'] },
    { label: 'GIMP', cmds: ['gimp-2.10.exe', 'gimp.exe'] },
    { label: 'Krita', cmds: ['krita.exe'] },
    { label: 'Inkscape', cmds: ['inkscape.exe'] },
    { label: 'Blender', cmds: ['blender.exe'] },
  ],
  browser: [
    { label: 'Microsoft Edge', cmds: ['msedge.exe'] },
    { label: 'Google Chrome', cmds: ['chrome.exe'] },
    { label: 'Firefox', cmds: ['firefox.exe'] },
    { label: 'Brave', cmds: ['brave.exe'] },
  ],
  editor: [
    { label: 'Notepad', cmds: ['notepad.exe'] },
    { label: 'VS Code', cmds: ['code.cmd', 'Code.exe'] },
    { label: 'WordPad', cmds: ['write.exe'] },
  ],
  terminal: [
    { label: 'Windows Terminal', cmds: ['wt.exe'] },
    { label: 'PowerShell', cmds: ['pwsh.exe', 'powershell.exe'] },
    { label: 'Command Prompt', cmds: ['cmd.exe'] },
  ],
  media: [
    { label: 'VLC', cmds: ['vlc.exe'] },
    { label: 'OBS Studio', cmds: ['obs64.exe'] },
    { label: 'Windows Media Player', cmds: ['wmplayer.exe'] },
  ],
  general: [
    { label: 'File Explorer', cmds: ['explorer.exe'] },
    { label: 'Notepad', cmds: ['notepad.exe'] },
    { label: 'Paint', cmds: ['mspaint.exe'] },
    { label: 'Calculator', cmds: ['calc.exe'] },
  ],
};

async function detectWindowsAlternatives(query: string, signal?: AbortSignal): Promise<string[]> {
  const cat = getAlternativeCategory(query);
  const probes = WIN_CATEGORY_PROBES[cat];
  const spec = probes.map((p) => `${p.label}=${p.cmds.join(',')}`).join(';');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `$found = @(); foreach ($item in ($env:SD_PROBES -split ';')) { $parts = $item -split '='; $lbl = $parts[0]; $cmds = $parts[1] -split ','; foreach ($c in $cmds) { if (Get-Command $c -ErrorAction SilentlyContinue) { $found += $lbl; break } } }; $found -join '|'`,
      ],
      { timeout: 3000, signal, env: { ...process.env, SD_PROBES: spec } },
    );
    return stdout.trim().split('|').filter(Boolean);
  } catch {
    return [];
  }
}

async function focusAppWindows(
  query: string,
  launchIfMissing: boolean,
  signal?: AbortSignal,
): Promise<FocusAppResult> {
  const lower = query.toLowerCase();
  const candidates = Array.from(new Set([...(WIN_APP_ALIASES[lower] ?? []), query]));
  const launchTarget = WIN_LAUNCH_MAP[lower] ?? query;

  // Lightweight PowerShell script reading target strictly from environment variables (safe against injection).
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$query = $env:SD_APP_QUERY
$candidates = @($env:SD_APP_CANDIDATES -split '\\|') | Where-Object { $_ }
$launch = $env:SD_APP_LAUNCH
$shouldLaunch = $env:SD_APP_DO_LAUNCH -eq '1'

$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle }
$match = $null
foreach ($c in $candidates) {
  $match = $procs | Where-Object { $_.ProcessName -ieq $c -or $_.ProcessName -like "*$c*" -or $_.MainWindowTitle -like "*$c*" } | Select-Object -First 1
  if ($match) { break }
}

if ($match) {
  Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd); [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name 'SDWinFocus' -Namespace 'SD' -ErrorAction SilentlyContinue
  $h = $match.MainWindowHandle
  if ([SD.SDWinFocus]::IsIconic($h)) { [SD.SDWinFocus]::ShowWindowAsync($h, 9) | Out-Null }
  # Brief Alt key tap satisfies Windows foreground-lock rule so SetForegroundWindow succeeds reliably.
  [SD.SDWinFocus]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [SD.SDWinFocus]::SetForegroundWindow($h) | Out-Null
  [SD.SDWinFocus]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Write-Output "FOCUSED:$($match.MainWindowTitle)"
  exit 0
}

if ($shouldLaunch) {
  try {
    Start-Process -FilePath $launch -ErrorAction Stop | Out-Null
    Write-Output "LAUNCHED:$launch"
    exit 0
  } catch {
    Write-Output "NOT_INSTALLED:$query"
    exit 0
  }
}

Write-Output "NOT_FOUND:$query"
exit 0
`;

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      timeout: 6000,
      signal,
      env: {
        ...process.env,
        SD_APP_QUERY: query,
        SD_APP_CANDIDATES: candidates.join('|'),
        SD_APP_LAUNCH: launchTarget,
        SD_APP_DO_LAUNCH: launchIfMissing ? '1' : '0',
      },
    },
  );

  const out = stdout.trim();
  if (out.startsWith('FOCUSED:')) {
    const title = out.slice('FOCUSED:'.length).trim();
    return { ok: true, message: `Switched to "${title || query}".`, matchedTitle: title || query };
  }
  if (out.startsWith('LAUNCHED:')) {
    return { ok: true, message: `Launched "${query}".`, matchedTitle: query };
  }
  if (out.startsWith('NOT_INSTALLED:') || launchIfMissing) {
    const alts = await detectWindowsAlternatives(query, signal);
    return { ok: false, message: formatAppNotInstalledMessage(query, alts) };
  }
  return { ok: false, message: `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.` };
}

const MAC_CATEGORY_PROBES: Record<ReturnType<typeof getAlternativeCategory>, string[]> = {
  paint: ['Freeform', 'Preview', 'GIMP', 'Krita', 'Affinity Photo 2', 'Pixelmator Pro'],
  browser: ['Safari', 'Google Chrome', 'Firefox', 'Arc', 'Brave Browser'],
  editor: ['TextEdit', 'Notes', 'Visual Studio Code', 'Cursor', 'Pages'],
  terminal: ['Terminal', 'iTerm', 'Warp', 'Ghostty'],
  media: ['QuickTime Player', 'iMovie', 'VLC', 'OBS', 'Music'],
  general: ['Finder', 'Notes', 'TextEdit', 'Preview', 'Calculator'],
};

async function detectMacAlternatives(query: string, signal?: AbortSignal): Promise<string[]> {
  const { existsSync } = await import('node:fs');
  const cat = getAlternativeCategory(query);
  const candidates = MAC_CATEGORY_PROBES[cat];
  const found: string[] = [];
  for (const name of candidates) {
    if (
      existsSync(`/Applications/${name}.app`) ||
      existsSync(`/System/Applications/${name}.app`) ||
      existsSync(`/System/Applications/Utilities/${name}.app`)
    ) {
      found.push(name);
    }
  }
  if (found.length === 0 && !signal?.aborted) {
    return ['Finder', 'Notes', 'TextEdit', 'Preview'];
  }
  return found;
}

async function focusAppMac(
  query: string,
  launchIfMissing: boolean,
  signal?: AbortSignal,
): Promise<FocusAppResult> {
  const safeCheck = launchIfMissing
    ? `on run argv\nset appName to item 1 of argv\ntry\ntell application appName to activate\nreturn "FOCUSED:" & appName\non error\nreturn "NOT_INSTALLED:" & appName\nend try\nend run`
    : `on run argv\nset appName to item 1 of argv\ntell application "System Events"\nset matches to (every process whose visible is true and (name contains appName))\nif (count of matches) > 0 then\nset frontmost of item 1 of matches to true\nreturn "FOCUSED:" & (name of item 1 of matches)\nend if\nend tell\nreturn "NOT_FOUND:" & appName\nend run`;

  const { stdout } = await execFileAsync('osascript', ['-e', safeCheck, query], { timeout: 4000, signal });
  const out = stdout.trim();
  if (out.startsWith('FOCUSED:')) {
    const title = out.slice('FOCUSED:'.length).trim();
    return { ok: true, message: `Switched to "${title || query}".`, matchedTitle: title || query };
  }
  if (out.startsWith('NOT_INSTALLED:') || launchIfMissing) {
    const alts = await detectMacAlternatives(query, signal);
    return { ok: false, message: formatAppNotInstalledMessage(query, alts) };
  }
  return { ok: false, message: `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.` };
}

const LINUX_CATEGORY_PROBES: Record<ReturnType<typeof getAlternativeCategory>, Array<{ label: string; bins: string[] }>> = {
  paint: [
    { label: 'GIMP', bins: ['gimp'] },
    { label: 'Krita', bins: ['krita'] },
    { label: 'KolourPaint', bins: ['kolourpaint'] },
    { label: 'Pinta', bins: ['pinta'] },
    { label: 'mtPaint', bins: ['mtpaint'] },
    { label: 'Inkscape', bins: ['inkscape'] },
    { label: 'LibreOffice Draw', bins: ['lodraw'] },
  ],
  browser: [
    { label: 'Firefox', bins: ['firefox', 'firefox-esr'] },
    { label: 'Google Chrome', bins: ['google-chrome', 'google-chrome-stable'] },
    { label: 'Chromium', bins: ['chromium', 'chromium-browser'] },
    { label: 'Brave', bins: ['brave-browser', 'brave'] },
  ],
  editor: [
    { label: 'VS Code', bins: ['code'] },
    { label: 'Mousepad', bins: ['mousepad'] },
    { label: 'gedit', bins: ['gedit'] },
    { label: 'Kate', bins: ['kate'] },
    { label: 'nano', bins: ['nano'] },
  ],
  terminal: [
    { label: 'GNOME Terminal', bins: ['gnome-terminal'] },
    { label: 'XFCE Terminal', bins: ['xfce4-terminal'] },
    { label: 'Konsole', bins: ['konsole'] },
    { label: 'xterm', bins: ['xterm'] },
  ],
  media: [
    { label: 'VLC', bins: ['vlc'] },
    { label: 'OBS Studio', bins: ['obs'] },
    { label: 'MPV', bins: ['mpv'] },
  ],
  general: [
    { label: 'Files (Nautilus/Thunar)', bins: ['nautilus', 'thunar', 'dolphin'] },
    { label: 'Text Editor', bins: ['gedit', 'mousepad', 'kate'] },
    { label: 'Calculator', bins: ['gnome-calculator', 'galculator'] },
  ],
};

async function detectLinuxAlternatives(query: string, signal?: AbortSignal): Promise<string[]> {
  const cat = getAlternativeCategory(query);
  const probes = LINUX_CATEGORY_PROBES[cat];
  const found: string[] = [];
  for (const probe of probes) {
    for (const bin of probe.bins) {
      try {
        await execFileAsync('which', [bin], { timeout: 800, signal });
        found.push(probe.label);
        break;
      } catch {
        // not installed
      }
    }
  }
  return found;
}

async function focusAppLinux(
  query: string,
  launchIfMissing: boolean,
  signal?: AbortSignal,
): Promise<FocusAppResult> {
  try {
    await execFileAsync('wmctrl', ['-a', query], { timeout: 3000, signal });
    return { ok: true, message: `Switched to "${query}".`, matchedTitle: query };
  } catch {
    try {
      const { stdout } = await execFileAsync('xdotool', ['search', '--onlyvisible', '--name', query], {
        timeout: 3000,
        signal,
      });
      const winId = stdout.trim().split('\n').filter(Boolean)[0];
      if (winId) {
        await execFileAsync('xdotool', ['windowactivate', '--sync', winId], { timeout: 3000, signal });
        return { ok: true, message: `Switched to "${query}".`, matchedTitle: query };
      }
    } catch {
      // Fall through to launch
    }
  }

  if (launchIfMissing) {
    const lower = query.toLowerCase();
    const candidates = Array.from(
      new Set([...(LINUX_LAUNCH_ALIASES[lower] ?? []), lower, query]),
    );
    for (const c of candidates) {
      try {
        await execFileAsync('gtk-launch', [c], { timeout: 2500, signal });
        return { ok: true, message: `Launched "${query}".`, matchedTitle: query };
      } catch {
        // Try direct executable via detached spawn below
      }
    }
    const { spawn } = await import('node:child_process');
    for (const bin of candidates) {
      try {
        await execFileAsync('which', [bin], { timeout: 1500, signal });
        const child = spawn(bin, [], { detached: true, stdio: 'ignore' });
        child.unref();
        return { ok: true, message: `Launched "${query}".`, matchedTitle: query };
      } catch {
        // Try next candidate
      }
    }
    const alts = await detectLinuxAlternatives(query, signal);
    return {
      ok: false,
      message: formatAppNotInstalledMessage(query, alts),
    };
  }

  return {
    ok: false,
    message: `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.`,
  };
}
