import type { ProviderProfile } from './types';

const KNOWN_HOSTS: Array<[RegExp, string]> = [
  [/api\.openai\.com$/i, 'OpenAI'],
  [/api\.anthropic\.com$/i, 'Anthropic'],
  [/generativelanguage\.googleapis\.com$/i, 'Gemini'],
  [/openrouter\.ai$/i, 'OpenRouter'],
  [/api\.x\.ai$/i, 'xAI'],
  [/api\.deepseek\.com$/i, 'DeepSeek'],
  [/api\.groq\.com$/i, 'Groq'],
  [/api\.mistral\.ai$/i, 'Mistral'],
  [/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i, 'Local'],
];

function extractHostLabel(baseUrl: string): string | null {
  try {
    const parsed = new URL(baseUrl.trim());
    const host = parsed.hostname;
    if (!host) return null;
    for (const [re, label] of KNOWN_HOSTS) {
      if (re.test(host)) return label;
    }
    return host.replace(/^api\./i, '').replace(/\/.*$/, '');
  } catch {
    return null;
  }
}

/**
 * Returns an honest short display label for the HUD and status lines.
 * If the user pointed a preset slot (e.g. "OpenRouter") at a completely different
 * host (e.g. "api.example-gateway.com"), auto-labels by hostname so the HUD never lies.
 */
export function deriveProviderDisplayLabel(profile: Pick<ProviderProfile, 'name' | 'baseUrl'>): string {
  const hostLabel = extractHostLabel(profile.baseUrl);
  const shortName = profile.name.split(' ')[0].trim();
  if (!hostLabel) return shortName || profile.name;

  // If the base URL matches a known different provider than the slot name, trust the URL host.
  const nameLower = profile.name.toLowerCase();
  const knownMatch = KNOWN_HOSTS.find(([, label]) => label === hostLabel);
  if (knownMatch && hostLabel !== 'Local' && !nameLower.includes(hostLabel.toLowerCase())) {
    return hostLabel;
  }
  if (
    !knownMatch &&
    (nameLower.includes('openrouter') ||
      nameLower.includes('openai') ||
      nameLower.includes('anthropic') ||
      nameLower.includes('gemini'))
  ) {
    return hostLabel;
  }
  return shortName || hostLabel;
}
