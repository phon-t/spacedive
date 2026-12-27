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
    Start-Process -FilePath $launch | Out-Null
    Write-Output "LAUNCHED:$launch"
    exit 0
  } catch {
    Write-Output "NOT_FOUND:$query"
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
  return { ok: false, message: `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.` };
}

async function focusAppMac(
  query: string,
  launchIfMissing: boolean,
  signal?: AbortSignal,
): Promise<FocusAppResult> {
  const safeCheck = launchIfMissing
    ? `on run argv\nset appName to item 1 of argv\ntell application appName to activate\nreturn "FOCUSED:" & appName\nend run`
    : `on run argv\nset appName to item 1 of argv\ntell application "System Events"\nset matches to (every process whose visible is true and (name contains appName))\nif (count of matches) > 0 then\nset frontmost of item 1 of matches to true\nreturn "FOCUSED:" & (name of item 1 of matches)\nend if\nend tell\nreturn "NOT_FOUND:" & appName\nend run`;

  const { stdout } = await execFileAsync('osascript', ['-e', safeCheck, query], { timeout: 4000, signal });
  const out = stdout.trim();
  if (out.startsWith('FOCUSED:')) {
    const title = out.slice('FOCUSED:'.length).trim();
    return { ok: true, message: `Switched to "${title || query}".`, matchedTitle: title || query };
  }
  return { ok: false, message: `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.` };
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
  }

  return {
    ok: false,
    message: launchIfMissing
      ? `App "${query}" is not installed on this system (no desktop entry or executable found). Do NOT open a terminal to hunt for it — inform the user and suggest an alternative (e.g. a web app in the browser or another installed app).`
      : `App "${query}" is not currently open. Call focus_app with launchIfMissing=true to open it.`,
  };
}
