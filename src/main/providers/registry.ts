import type { ConnectionTestResult, ModelSpeed, ProviderProfile, ReplyMode } from '../../shared/types';
import type { ToolSchema } from '../../shared/tools';
import { AnthropicAdapter, testAnthropic } from './anthropic';
import type { TurnModelAdapter } from './base';
import { GeminiAdapter, testGemini } from './gemini';
import { OpenAICompatibleAdapter, testOpenAICompatible } from './openai-compat';
import {
  GeminiLiveSession,
  OpenAIRealtimeSession,
  type RealtimeCallbacks,
  type RealtimeSession,
} from './realtime';

export function isRealtimeProvider(profile: ProviderProfile): boolean {
  return profile.kind === 'openai-realtime' || profile.kind === 'gemini-live';
}

export function createTurnAdapter(profile: ProviderProfile): TurnModelAdapter {
  switch (profile.kind) {
    case 'anthropic':
      return new AnthropicAdapter(profile);
    case 'gemini':
      return new GeminiAdapter(profile);
    case 'gemini-live': {
      // Automatically route REST text turns to companion model (never send Live-only ID to generateContent).
      const companion = profile.companionModel?.trim() || 'gemini-4-hydrogen';
      return new GeminiAdapter({ ...profile, kind: 'gemini', model: companion, companionModel: companion });
    }
    case 'openai-compatible':
      return new OpenAICompatibleAdapter(profile);
    case 'openai-realtime': {
      const companion = profile.companionModel?.trim() || 'gpt-6.2-sol';
      return new OpenAICompatibleAdapter({
        ...profile,
        kind: 'openai-compatible',
        model: companion,
        companionModel: companion,
      });
    }
    default:
      throw new Error(`Unsupported provider protocol: "${String(profile.kind)}"`);
  }
}

export function createRealtimeSession(
  profile: ProviderProfile,
  systemPrompt: string,
  tools: ToolSchema[],
  callbacks: RealtimeCallbacks,
  modelSpeed: ModelSpeed = 'default',
  replyMode: ReplyMode = 'voice',
): RealtimeSession | null {
  if (profile.kind === 'openai-realtime') {
    return new OpenAIRealtimeSession(profile, systemPrompt, tools, callbacks, modelSpeed, replyMode);
  }
  if (profile.kind === 'gemini-live') {
    return new GeminiLiveSession(profile, systemPrompt, tools, callbacks, modelSpeed, replyMode);
  }
  return null;
}

export async function testProviderConnection(profile: ProviderProfile): Promise<ConnectionTestResult> {
  if (profile.kind === 'anthropic') {
    return testAnthropic(profile);
  }
  if (profile.kind === 'gemini' || profile.kind === 'gemini-live') {
    return testGemini(profile);
  }
  if (profile.kind === 'openai-compatible' || profile.kind === 'openai-realtime') {
    return testOpenAICompatible(profile);
  }
  return { ok: false, latencyMs: 0, message: `Unknown protocol: ${String(profile.kind)}` };
}
