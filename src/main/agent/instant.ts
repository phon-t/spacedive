/**
 * Zero-LLM instant command parser inspired by DeskDive, freefall, opensky, and localdive.
 * Matches only unambiguous deterministic desktop commands so common actions finish in <50ms
 * without waiting on a vision/LLM round-trip.
 */

export type InstantAction =
  | { kind: 'scroll'; dy: number; label: string }
  | { kind: 'press_key'; key: string; label: string }
  | { kind: 'focus_app'; app: string; launchIfMissing: boolean; label: string }
  | { kind: 'clear_overlay'; label: string };

const SKIP_WORDS = /\b(and|then|after|if|when|tell|explain|find|click|type|write|draw|circle|highlight|what|why|how|where|check|verify)\b/i;

const KNOWN_INSTANT_APPS = new Set([
  'chrome', 'google chrome', 'chromium', 'firefox', 'edge', 'microsoft edge', 'brave', 'safari',
  'vscode', 'vs code', 'visual studio code', 'code', 'cursor',
  'notepad', 'notepad++', 'textedit', 'mousepad', 'gedit', 'kate',
  'terminal', 'powershell', 'cmd', 'command prompt', 'windows terminal', 'iterm', 'iterm2', 'konsole', 'wezterm',
  'explorer', 'file explorer', 'finder', 'nautilus', 'dolphin', 'thunar',
  'calculator', 'calc', 'paint', 'spotify', 'discord', 'slack', 'teams', 'zoom', 'obs', 'vlc', 'word', 'excel', 'powerpoint', 'outlook',
]);

const UI_NOUNS = /^(the|my|a|an|this|that|it|file|link|url|page|tab|menu|window|app|settings|email|inbox|search|bar|box|panel|sidebar|drawer|dialog|modal|popup|chat|export|save|profile|notifications?|downloads?)\b/i;

export function parseInstantCommand(rawText: string): InstantAction | null {
  const text = rawText.trim().replace(/[.!]+$/, '').trim();
  if (!text || text.length > 64) return null;
  if (text.startsWith('/')) return null;

  // Clear overlay annotations instantly
  if (/^(clear|erase|remove)\s+(the\s+)?(overlay|screen|annotations?|drawings?|notes?)$/i.test(text)) {
    return { kind: 'clear_overlay', label: 'Clear overlay' };
  }

  // Reject compound or analytical prompts so the full agent handles them
  if (SKIP_WORDS.test(text)) return null;

  // Scroll commands
  const scrollMatch = text.match(/^scroll\s+(up|down)(?:\s+(\d{1,2}))?$/i);
  if (scrollMatch) {
    const dir = scrollMatch[1].toLowerCase() === 'up' ? -1 : 1;
    const steps = scrollMatch[2] ? Math.max(1, Math.min(20, Number(scrollMatch[2]))) : 5;
    return { kind: 'scroll', dy: dir * steps, label: `Scroll ${scrollMatch[1].toLowerCase()}` };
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
