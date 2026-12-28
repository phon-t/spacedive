/**
 * Local Privacy Shield (inspired by Benson's zero-leak redactor).
 * Masks API keys, JWTs, PEM private keys, SSNs, and credit-card numbers
 * in UI-tree text and context strings BEFORE anything leaves the machine.
 */

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  // PEM private key blocks
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  // JWT tokens (header.payload.signature)
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  // Common provider API keys (OpenAI, Anthropic, Google, GitHub, Slack, Stripe, AWS)
  {
    pattern: /\b(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // US SSN (xxx-xx-xxxx)
  {
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED_SSN]',
  },
  // Payment card numbers (13–19 digits with optional spaces or hyphens)
  {
    pattern: /\b(?:\d[ -]*?){13,19}\b/g,
    replacement: '[REDACTED_CARD]',
  },
];

export function redactSensitiveText(input: string): string {
  if (!input) return input;
  let out = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
