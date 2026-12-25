import type { ConnectionTestResult, ProviderProfile } from '../../shared/types';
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
    case 'gemini-live':
      return new GeminiAdapter(profile);
    case 'openai-compatible':
    case 'openai-realtime':
    default:
      return new OpenAICompatibleAdapter(profile);
  }
}

export function createRealtimeSession(
  profile: ProviderProfile,
  systemPrompt: string,
  tools: ToolSchema[],
  callbacks: RealtimeCallbacks,
): RealtimeSession | null {
  if (profile.kind === 'openai-realtime') {
    return new OpenAIRealtimeSession(profile, systemPrompt, tools, callbacks);
  }
  if (profile.kind === 'gemini-live') {
    return new GeminiLiveSession(profile, systemPrompt, tools, callbacks);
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
  return testOpenAICompatible(profile);
}
