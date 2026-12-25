import type { RiskAssessment, RiskCategory, SafetyConfig, ToolCall } from './types';

interface RiskRule {
  category: RiskCategory;
  reason: string;
  patterns: RegExp[];
  hotkeySets?: string[][];
}

const BUILTIN_RISK_RULES: RiskRule[] = [
  {
    category: 'destructive_file',
    reason: 'This action appears to permanently delete or overwrite files.',
    patterns: [
      /\b(rm\s+-rf|del\s+\/f|rmdir\s+\/s|remove-item|shred|format\s+[a-z]:)\b/i,
      /\b(delete\s+permanently|empty\s+trash|empty\s+recycle|erase\s+disk|drop\s+table|truncate\s+table)\b/i,
      /\bdelete\b/i,
    ],
    hotkeySets: [
      ['shift', 'delete'],
      ['cmd', 'shift', 'backspace'],
      ['command', 'shift', 'backspace'],
      ['meta', 'shift', 'backspace'],
    ],
  },
  {
    category: 'send_message',
    reason: 'This action looks like sending an email, message, or reply externally.',
    patterns: [
      /\b(send\s+(email|message|mail|reply|dm|slack)|post\s+comment|submit\s+message)\b/i,
      /^(send|reply all|post)$/i,
    ],
    hotkeySets: [
      ['cmd', 'return'],
      ['command', 'enter'],
      ['ctrl', 'enter'],
      ['control', 'return'],
    ],
  },
  {
    category: 'financial',
    reason: 'This action appears to confirm a payment, purchase, or money transfer.',
    patterns: [
      /\b(buy\s+now|place\s+order|complete\s+purchase|pay\s+now|confirm\s+payment|wire\s+transfer|checkout|subscribe)\b/i,
    ],
  },
  {
    category: 'publish_export',
    reason: 'This action publishes, deploys, or exports content.',
    patterns: [
      /\b(publish|deploy\s+to\s+prod|git\s+push\s+--force|push\s+to\s+main|release|export\s+(video|final|file|image|timeline|project|png|raw)|render\s+final)\b/i,
    ],
  },
  {
    category: 'system_command',
    reason: 'This action runs a privileged or potentially destructive shell command.',
    patterns: [
      /\b(sudo\s+|chmod\s+-r|chown\s+-r|curl\s+.*\|\s*sh|wget\s+.*\|\s*sh|killall|shutdown|reboot|reg\s+delete)\b/i,
    ],
  },
  {
    category: 'credential_sensitive',
    reason: 'This action touches passwords, API keys, or security settings.',
    patterns: [
      /\b(password|passphrase|api[_\s-]?key|secret[_\s-]?key|two-factor|2fa|disable\s+firewall|revoke\s+token)\b/i,
    ],
  },
];

function normalizeKey(k: string): string {
  const lower = k.trim().toLowerCase();
  if (lower === 'command' || lower === 'super') return 'cmd';
  if (lower === 'control') return 'ctrl';
  if (lower === 'return') return 'enter';
  return lower;
}

function hotkeyMatches(actual: string[], pattern: string[]): boolean {
  const aSet = new Set(actual.map(normalizeKey));
  return pattern.every((k) => aSet.has(normalizeKey(k))) && aSet.size === pattern.length;
}

/**
 * Classifies a SpaceDive tool call before execution to implement the
 * human-in-the-loop safety review gate.
 */
export function assessToolCallRisk(
  call: ToolCall,
  config: SafetyConfig,
  customInstructions = '',
): RiskAssessment {
  if (!config.confirmHighRisk) {
    return { requiresConfirm: false, level: 'low' };
  }

  // Overlay annotations, waits, and screenshots never modify user state.
  const safeTools = new Set([
    'screenshot',
    'wait',
    'move_mouse',
    'scroll',
    'show_pointer',
    'draw_circle',
    'spotlight',
    'draw_rect',
    'draw_arrow',
    'show_note',
    'set_note_style',
    'clear_annotations',
    'finish',
  ]);
  if (safeTools.has(call.name)) {
    return { requiresConfirm: false, level: 'low' };
  }

  const textParts: string[] = [];
  if (typeof call.args.label === 'string') textParts.push(call.args.label);
  if (typeof call.args.text === 'string') textParts.push(call.args.text);
  const combined = textParts.join(' ').trim();

  // Check user-supplied custom confirmation keywords first.
  const customKeywords = [
    ...config.customConfirmKeywords,
    ...extractAskBeforePhrases(customInstructions),
  ]
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3);

  for (const kw of customKeywords) {
    if (combined.toLowerCase().includes(kw)) {
      if (config.sessionAllowedCategories.includes('custom_rule')) {
        return { requiresConfirm: false, level: 'medium', category: 'custom_rule' };
      }
      return {
        requiresConfirm: true,
        level: 'high',
        category: 'custom_rule',
        reason: `Matched your custom safety rule: "${kw}".`,
      };
    }
  }

  // Check built-in hotkey guards.
  if (call.name === 'hotkey' && Array.isArray(call.args.keys)) {
    const keys = call.args.keys.map(String);
    for (const rule of BUILTIN_RISK_RULES) {
      if (!rule.hotkeySets) continue;
      if (rule.hotkeySets.some((pat) => hotkeyMatches(keys, pat))) {
        if (config.sessionAllowedCategories.includes(rule.category)) {
          return { requiresConfirm: false, level: 'medium', category: rule.category };
        }
        return {
          requiresConfirm: true,
          level: 'high',
          category: rule.category,
          reason: rule.reason,
        };
      }
    }
  }

  // Check built-in text/label patterns.
  if (combined.length > 0) {
    for (const rule of BUILTIN_RISK_RULES) {
      // Avoid flagging benign typing of normal words like "delete" inside a prose paragraph
      // unless it's a button/click label or a destructive shell pattern.
      const matched = rule.patterns.some((re) => {
        if (rule.category === 'destructive_file' && re.source === '\\bdelete\\b') {
          return (
            call.name === 'click' ||
            call.name === 'double_click' ||
            call.name === 'right_click' ||
            call.name === 'press_key'
          ) && re.test(combined);
        }
        return re.test(combined);
      });
      if (matched) {
        if (config.sessionAllowedCategories.includes(rule.category)) {
          return { requiresConfirm: false, level: 'medium', category: rule.category };
        }
        return {
          requiresConfirm: true,
          level: 'high',
          category: rule.category,
          reason: rule.reason,
        };
      }
    }
  }

  return { requiresConfirm: false, level: 'low' };
}

/**
 * Extracts lightweight confirmation phrases from natural-language custom
 * instructions like "Ask before deleting clips. Never export without asking."
 */
export function extractAskBeforePhrases(instructions: string): string[] {
  if (!instructions) return [];
  const results = new Set<string>();
  const re = /(?:ask before|confirm before|never)\s+([a-z0-9][a-z0-9\s-]{2,28}?)(?=[.,;\n]|\s+without\b|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(instructions)) !== null) {
    const phrase = match[1].trim().toLowerCase();
    if (phrase.length >= 3) results.add(phrase);
  }
  return Array.from(results);
}
