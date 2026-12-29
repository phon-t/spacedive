/**
 * Zero-LLM instant command parser inspired by DeskDive, freefall, opensky, and localdive.
 * Matches only unambiguous deterministic desktop commands so common actions finish in <50ms
 * without waiting on a vision/LLM round-trip.
 */

export type InstantAction =
  | { kind: 'scroll'; dy: number; dx?: number; label: string }
  | { kind: 'press_key'; key: string; label: string }
  | { kind: 'hotkey'; keys: string[]; label: string }
  | { kind: 'focus_app'; app: string; launchIfMissing: boolean; label: string }
  | { kind: 'open_url'; url: string; browser?: string; label: string }
  | { kind: 'clear_overlay'; label: string };

const SKIP_WORDS = /\b(and|then|after|if|when|tell|explain|find|click|type|write|draw|circle|highlight|what|why|how|where|check|verify)\b/i;

const KNOWN_INSTANT_SITES: Record<string, { url: string; label: string }> = {
  yt: { url: 'https://www.youtube.com', label: 'YouTube' },
  youtube: { url: 'https://www.youtube.com', label: 'YouTube' },
  google: { url: 'https://www.google.com', label: 'Google' },
  gmail: { url: 'https://mail.google.com', label: 'Gmail' },
  github: { url: 'https://github.com', label: 'GitHub' },
  chatgpt: { url: 'https://chatgpt.com', label: 'ChatGPT' },
  reddit: { url: 'https://www.reddit.com', label: 'Reddit' },
  twitter: { url: 'https://x.com', label: 'X' },
  x: { url: 'https://x.com', label: 'X' },
  twitch: { url: 'https://www.twitch.tv', label: 'Twitch' },
  netflix: { url: 'https://www.netflix.com', label: 'Netflix' },
  wikipedia: { url: 'https://www.wikipedia.org', label: 'Wikipedia' },
  linkedin: { url: 'https://www.linkedin.com', label: 'LinkedIn' },
  instagram: { url: 'https://www.instagram.com', label: 'Instagram' },
  whatsapp: { url: 'https://web.whatsapp.com', label: 'WhatsApp' },
};

const KNOWN_INSTANT_APPS = new Set([
  'chrome', 'google chrome', 'chromium', 'firefox', 'edge', 'microsoft edge', 'brave', 'safari',
  'vscode', 'vs code', 'visual studio code', 'code', 'cursor',
  'notepad', 'notepad++', 'textedit', 'mousepad', 'gedit', 'kate',
  'terminal', 'powershell', 'cmd', 'command prompt', 'windows terminal', 'iterm', 'iterm2', 'konsole', 'wezterm',
  'explorer', 'file explorer', 'finder', 'nautilus', 'dolphin', 'thunar',
  'calculator', 'calc', 'paint', 'spotify', 'discord', 'slack', 'teams', 'zoom', 'obs', 'vlc', 'word', 'excel', 'powerpoint', 'outlook',
  'photo booth', 'photobooth', 'freeform', 'premiere', 'photoshop', 'figma', 'notes', 'calendar', 'mail',
]);

const UI_NOUNS = /^(the|my|a|an|this|that|it|file|link|url|page|tab|menu|window|app|settings|email|inbox|search|bar|box|panel|sidebar|drawer|dialog|modal|popup|chat|export|save|profile|notifications?|downloads?)\b/i;

function primaryModifier(): string {
  return process.platform === 'darwin' ? 'cmd' : 'ctrl';
}

export function parseInstantCommand(rawText: string): InstantAction | null {
  const text = rawText.trim().replace(/[.!]+$/, '').trim();
  if (!text || text.length > 72) return null;
  if (text.startsWith('/')) return null;

  // Clear overlay annotations instantly
  if (/^(clear|erase|remove)\s+(the\s+)?(overlay|screen|annotations?|drawings?|notes?|badges?)$/i.test(text)) {
    return { kind: 'clear_overlay', label: 'Clear overlay' };
  }

  // Instant browser + site launch ("open chrome and open yt", "open youtube", "go to github.com")
  const browserAndSite = text.match(
    /^(?:open|launch)\s+(chrome|google chrome|edge|firefox|brave|safari)\s+(?:and\s+)?(?:open|go\s+to|visit)?\s*([a-z0-9.-]+)$/i,
  );
  if (browserAndSite) {
    const browser = browserAndSite[1].trim();
    const siteKey = browserAndSite[2].trim().toLowerCase();
    const known = KNOWN_INSTANT_SITES[siteKey];
    if (known) {
      return { kind: 'open_url', url: known.url, browser, label: `Open ${known.label}` };
    }
    if (/^[a-z0-9-]+\.[a-z]{2,12}$/i.test(siteKey)) {
      return { kind: 'open_url', url: `https://${siteKey}`, browser, label: `Open ${siteKey}` };
    }
  }

  const directSite = text.match(/^(?:open|go\s+to|visit)\s+([a-z0-9.-]+)$/i);
  if (directSite) {
    const siteKey = directSite[1].trim().toLowerCase();
    const known = KNOWN_INSTANT_SITES[siteKey];
    if (known) {
      return { kind: 'open_url', url: known.url, label: `Open ${known.label}` };
    }
    if (/^[a-z0-9-]+\.[a-z]{2,12}$/i.test(siteKey) && !KNOWN_INSTANT_APPS.has(siteKey)) {
      return { kind: 'open_url', url: `https://${siteKey}`, label: `Open ${siteKey}` };
    }
  }

  // Reject compound or analytical prompts so the full agent handles them
  if (SKIP_WORDS.test(text)) return null;

  // Instant Premiere/Editor/Desktop editing commands (<25ms, 0 LLM calls)
  if (/^(undo|undo\s+that|go\s+back|revert\s+that)$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), 'z'], label: 'Undo' };
  }
  if (/^(redo|redo\s+that)$/i.test(text)) {
    return {
      kind: 'hotkey',
      keys: process.platform === 'darwin' ? ['cmd', 'shift', 'z'] : ['ctrl', 'y'],
      label: 'Redo',
    };
  }
  if (/^(copy|copy\s+that)$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), 'c'], label: 'Copy' };
  }
  if (/^(paste|paste\s+it|paste\s+that)$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), 'v'], label: 'Paste' };
  }
  if (/^(new\s+tab|open\s+a?\s*new\s+tab)$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), 't'], label: 'New tab' };
  }
  if (/^(close\s+tab|close\s+this\s+tab)$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), 'w'], label: 'Close tab' };
  }
  if (/^zoom\s+in$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), '='], label: 'Zoom in' };
  }
  if (/^zoom\s+out$/i.test(text)) {
    return { kind: 'hotkey', keys: [primaryModifier(), '-'], label: 'Zoom out' };
  }
  if (/^(snap|tile)\s+(window\s+)?left$/i.test(text)) {
    return {
      kind: 'hotkey',
      keys: process.platform === 'darwin' ? ['ctrl', 'alt', 'left'] : ['super', 'left'],
      label: 'Tile window left',
    };
  }
  if (/^(snap|tile)\s+(window\s+)?right$/i.test(text)) {
    return {
      kind: 'hotkey',
      keys: process.platform === 'darwin' ? ['ctrl', 'alt', 'right'] : ['super', 'right'],
      label: 'Tile window right',
    };
  }
  if (/^(play|pause|play\s+pause|toggle\s+play(back)?)$/i.test(text)) {
    return { kind: 'press_key', key: 'Space', label: 'Play / Pause' };
  }

  // Scroll commands
  const scrollMatch = text.match(/^scroll\s+(up|down|left|right)(?:\s+(\d{1,2}))?$/i);
  if (scrollMatch) {
    const dirWord = scrollMatch[1].toLowerCase();
    const steps = scrollMatch[2] ? Math.max(1, Math.min(20, Number(scrollMatch[2]))) : 5;
    if (dirWord === 'left' || dirWord === 'right') {
      return {
        kind: 'scroll',
        dy: 0,
        dx: (dirWord === 'left' ? -1 : 1) * steps,
        label: `Scroll ${dirWord}`,
      };
    }
    const dir = dirWord === 'up' ? -1 : 1;
    return { kind: 'scroll', dy: dir * steps, label: `Scroll ${dirWord}` };
  }

  if (/^page\s+down$/i.test(text)) {
    return { kind: 'press_key', key: 'PageDown', label: 'Page Down' };
  }
  if (/^page\s+up$/i.test(text)) {
    return { kind: 'press_key', key: 'PageUp', label: 'Page Up' };
  }

  // Direct fast app switch / launch ("switch to chrome", "focus notepad", "open vscode")
  const appMatch = text.match(/^(switch\s+to|focus|bring\s+up|open|launch)\s+([a-z0-9][a-z0-9 .+-]{1,36})$/i);
  if (appMatch) {
    const verb = appMatch[1].toLowerCase();
    const target = appMatch[2].trim();
    const lowerTarget = target.toLowerCase();
    if (UI_NOUNS.test(target)) return null;
    const launchIfMissing = verb === 'open' || verb === 'launch';
    // Only auto-launch unambiguously known desktop apps so "Open search" hits the vision agent.
    if (launchIfMissing && !KNOWN_INSTANT_APPS.has(lowerTarget)) {
      return null;
    }
    return {
      kind: 'focus_app',
      app: target,
      launchIfMissing,
      label: `${launchIfMissing ? 'Open' : 'Switch to'} ${target}`,
    };
  }

  return null;
}

export interface VideoSeekTarget {
  totalSeconds: number;
  formatted: string;
  youtubeParam: string;
}

function formatVideoTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Extracts an exact target timestamp from natural video-seeking prompts like:
 * - "skip video to exactly 34 min" -> 2040s ("34:00", "t=2040s")
 * - "jump to 1:05:30" -> 3930s ("1:05:30", "t=3930s")
 * - "seek to 2m 15s" -> 135s ("2:15", "t=135s")
 */
export function parseVideoSeekTarget(rawText: string): VideoSeekTarget | null {
  const text = rawText.trim();
  if (!text) return null;
  if (/\b(timer|alarm|reminder|meeting|calendar|countdown)\b/i.test(text)) {
    return null;
  }
  if (!/\b(skip|seek|jump|go\s+to|fast\s*forward|scrub|move|set|play\s+from|start\s+at)\b/i.test(text)) {
    return null;
  }
  if (
    !/\b(video|youtube|yt|player|vlc|movie|clip|stream|timestamp|min|mins|minute|minutes|sec|secs|second|seconds|hr|hour|hours)\b/i.test(text) &&
    !/\b\d{1,2}:\d{2}\b/.test(text) &&
    !/\b\d+\s*(?:h|m|s)\b/i.test(text)
  ) {
    return null;
  }

  // Pattern 1: HH:MM:SS or MM:SS
  const colonMatch = text.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
  if (colonMatch) {
    const a = Number(colonMatch[1]);
    const b = Number(colonMatch[2]);
    const c = colonMatch[3] !== undefined ? Number(colonMatch[3]) : undefined;
    const totalSeconds = c !== undefined ? a * 3600 + b * 60 + c : a * 60 + b;
    if (Number.isFinite(totalSeconds) && totalSeconds >= 0 && totalSeconds < 86_400) {
      return {
        totalSeconds,
        formatted: formatVideoTimestamp(totalSeconds),
        youtubeParam: `t=${totalSeconds}s`,
      };
    }
  }

  // Pattern 2: "1h 34m 10s", "34 min", "34 minutes 20 seconds", "90 sec"
  const hMatch = text.match(/\b(\d{1,2})\s*(?:h|hr|hrs|hour|hours)\b/i);
  const mMatch = text.match(/\b(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/i);
  const sMatch = text.match(/\b(\d{1,4})\s*(?:s|sec|secs|second|seconds)\b/i);
  if (hMatch || mMatch || sMatch) {
    const hrs = hMatch ? Number(hMatch[1]) : 0;
    const mins = mMatch ? Number(mMatch[1]) : 0;
    const secs = sMatch ? Number(sMatch[1]) : 0;
    const totalSeconds = hrs * 3600 + mins * 60 + secs;
    if (Number.isFinite(totalSeconds) && totalSeconds > 0 && totalSeconds < 86_400) {
      return {
        totalSeconds,
        formatted: formatVideoTimestamp(totalSeconds),
        youtubeParam: `t=${totalSeconds}s`,
      };
    }
  }

  return null;
}

