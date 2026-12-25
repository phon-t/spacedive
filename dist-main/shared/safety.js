"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assessToolCallRisk = assessToolCallRisk;
exports.extractAskBeforePhrases = extractAskBeforePhrases;
const BUILTIN_RISK_RULES = [
    {
        category: 'destructive_file',
        reason: 'This action appears to permanently delete or overwrite files.',
        patterns: [
            /\b(rm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-r\s+-f)|del\s+\/f|rmdir\s+\/s|remove-item|shred|format\s+[a-z]:|mkfs\.|dd\s+if=)\b/i,
            /\b(delete\s+permanently|empty\s+trash|empty\s+recycle|erase\s+disk|drop\s+table|truncate\s+table)\b/i,
        ],
        clickOnlyPatterns: [/\b(delete|trash|erase|remove\s+forever|discard)\b/i],
        hotkeySets: [
            ['shift', 'delete'],
            ['cmd', 'shift', 'backspace'],
            ['cmd', 'backspace'],
        ],
    },
    {
        category: 'send_message',
        reason: 'This action looks like sending an email, message, or reply externally.',
        patterns: [
            /\b(send\s+(email|message|mail|reply|dm|slack|now)|post\s+comment|submit\s+message|click\s+send)\b/i,
        ],
        clickOnlyPatterns: [/\b(send|send\s+button|reply\s+all|post\s+now)\b/i],
        hotkeySets: [
            ['cmd', 'enter'],
            ['ctrl', 'enter'],
        ],
    },
    {
        category: 'financial',
        reason: 'This action appears to confirm a payment, purchase, or money transfer.',
        patterns: [
            /\b(buy\s+now|place\s+order|complete\s+purchase|pay\s+now|confirm\s+payment|wire\s+transfer|transfer\s+funds|authorize\s+payment|upgrade\s+plan|complete\s+checkout)\b/i,
        ],
        clickOnlyPatterns: [/\b(pay|purchase|checkout|subscribe)\b/i],
    },
    {
        category: 'publish_export',
        reason: 'This action publishes, deploys, pushes, or exports content.',
        patterns: [
            /\b(deploy\s+to\s+prod|git\s+push(\s+--force|\s+-f|\s+origin\s+main|\s+origin\s+master)?|publish\s+now|export\s+(video|final|file|image|timeline|project|png|tiff|webp|raw|pdf)|render\s+final)\b/i,
        ],
        clickOnlyPatterns: [/\b(publish|deploy|release|export)\b/i],
    },
    {
        category: 'system_command',
        reason: 'This action runs a privileged or potentially destructive system command.',
        patterns: [
            /\b(sudo\s+|pkexec\s+|doas\s+|chmod\s+-r|chown\s+-r|curl\s+.*\|\s*sh|wget\s+.*\|\s*sh|powershell(\.exe)?\s+.*-enc|killall|shutdown|reboot|reg\s+delete)\b/i,
        ],
        hotkeySets: [['alt', 'f4'], ['cmd', 'q']],
    },
    {
        category: 'credential_sensitive',
        reason: 'This action touches passwords, API keys, OTPs, or security settings.',
        patterns: [
            /\b(password|passphrase|api[_\s-]?key|secret[_\s-]?key|private\s+key|two-factor|2fa|otp|credit\s+card|disable\s+firewall|revoke\s+token)\b/i,
        ],
    },
];
function normalizeKey(k) {
    const lower = k.trim().toLowerCase();
    if (lower === 'command' || lower === 'super' || lower === 'meta' || lower === 'win' || lower === 'windows') {
        return 'cmd';
    }
    if (lower === 'control')
        return 'ctrl';
    if (lower === 'option')
        return 'alt';
    if (lower === 'return')
        return 'enter';
    if (lower === 'del')
        return 'delete';
    return lower;
}
function hotkeyContainsAll(actual, pattern) {
    const aSet = new Set(actual.map(normalizeKey));
    return pattern.every((k) => aSet.has(normalizeKey(k)));
}
/**
 * Classifies a SpaceDive tool call before execution to implement the
 * human-in-the-loop safety review gate.
 */
function assessToolCallRisk(call, config, customInstructions = '') {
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
        'draw_path',
        'show_note',
        'set_note_style',
        'clear_annotations',
        'finish',
    ]);
    if (safeTools.has(call.name)) {
        return { requiresConfirm: false, level: 'low' };
    }
    const isClick = call.name === 'click' ||
        call.name === 'double_click' ||
        call.name === 'right_click' ||
        call.name === 'middle_click';
    const textParts = [];
    if (typeof call.args.label === 'string')
        textParts.push(call.args.label);
    if (typeof call.args.text === 'string')
        textParts.push(call.args.text);
    const combined = textParts.join(' ').trim();
    // Guard standalone Delete key press.
    if (call.name === 'press_key' && normalizeKey(String(call.args.key ?? '')) === 'delete') {
        if (!config.sessionAllowedCategories.includes('destructive_file')) {
            return {
                requiresConfirm: true,
                level: 'high',
                category: 'destructive_file',
                reason: 'Pressing the Delete key may permanently remove selected items.',
            };
        }
    }
    // Check user-supplied custom confirmation keywords + extracted phrases.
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
    // Check built-in hotkey guards (subset match so extra modifiers cannot bypass).
    if (call.name === 'hotkey' && Array.isArray(call.args.keys)) {
        const keys = call.args.keys.map(String);
        for (const rule of BUILTIN_RISK_RULES) {
            if (!rule.hotkeySets)
                continue;
            if (rule.hotkeySets.some((pat) => hotkeyContainsAll(keys, pat))) {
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
            // Avoid flagging benign git checkout as financial.
            if (rule.category === 'financial' && /\bgit\s+checkout\b/i.test(combined)) {
                continue;
            }
            const matched = rule.patterns.some((re) => re.test(combined)) ||
                (isClick && Boolean(rule.clickOnlyPatterns?.some((re) => re.test(combined))));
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
 * Extracts confirmation phrases from natural-language custom instructions,
 * including comma/or-separated lists like:
 * "Ask before deleting files, sending messages, or exporting."
 */
function extractAskBeforePhrases(instructions) {
    if (!instructions)
        return [];
    const results = new Set();
    const re = /(?:ask before|confirm before|never)\s+([^.;\n]+?)(?=[.;\n]|\bwithout\b|$)/gi;
    let match;
    while ((match = re.exec(instructions)) !== null) {
        const clause = match[1].trim();
        const parts = clause.split(/\s*(?:,\s*or\s+|,\s*|\s+or\s+)\s*/i);
        for (const raw of parts) {
            const clean = raw.replace(/^(?:always|ever|any)\s+/i, '').trim().toLowerCase();
            if (clean.length >= 3 && clean.length <= 40) {
                results.add(clean);
            }
        }
    }
    return Array.from(results);
}
//# sourceMappingURL=safety.js.map