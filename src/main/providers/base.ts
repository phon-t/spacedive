import type {
  CaptureFrame,
  ModelSpeed,
  ProviderProfile,
  ToolCall,
  ToolResult,
} from '../../shared/types';
import type { ToolSchema } from '../../shared/tools';

export interface AgentTurnMessage {
  role: 'user' | 'assistant' | 'tool';
  text?: string;
  image?: CaptureFrame;
  toolCalls?: ToolCall[];
  toolResults?: ToolResult[];
  /** Preserves provider-specific fields (Gemini thoughtSignature, Anthropic thinking, DeepSeek reasoning_content). */
  rawAssistant?: unknown;
  /** Provider ID that produced rawAssistant so cross-provider failover strips incompatible blobs. */
  rawProviderKind?: ProviderProfile['kind'];
}

export interface AgentTurnRequest {
  systemPrompt: string;
  messages: AgentTurnMessage[];
  tools: ToolSchema[];
  modelSpeed: ModelSpeed;
  signal: AbortSignal;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AgentTurnResponse {
  text: string;
  toolCalls: ToolCall[];
  rawAssistant?: unknown;
  usage?: TokenUsage;
}

export interface TurnCostResult {
  costUsd: number;
  known: boolean;
  isFree: boolean;
}

export function calculateTurnCost(
  profile: ProviderProfile,
  model: string,
  usage?: TokenUsage,
): TurnCostResult {
  const inPrice = profile.inputPricePer1M;
  const outPrice = profile.outputPricePer1M;
  if (inPrice === 0 && outPrice === 0) {
    return { costUsd: 0, known: true, isFree: true };
  }
  if (isLocalEndpoint(profile.baseUrl) || /:free\b/i.test(model) || /\bfree\b/i.test(model)) {
    return { costUsd: 0, known: true, isFree: true };
  }
  if (
    typeof inPrice === 'number' &&
    typeof outPrice === 'number' &&
    Number.isFinite(inPrice) &&
    Number.isFinite(outPrice) &&
    inPrice >= 0 &&
    outPrice >= 0 &&
    usage &&
    Number.isFinite(usage.inputTokens) &&
    Number.isFinite(usage.outputTokens)
  ) {
    const costUsd = (usage.inputTokens / 1_000_000) * inPrice + (usage.outputTokens / 1_000_000) * outPrice;
    return { costUsd, known: true, isFree: costUsd === 0 };
  }
  return { costUsd: 0, known: false, isFree: false };
}

export interface TurnModelAdapter {
  readonly profile: ProviderProfile;
  runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse>;
}

export function pickModel(profile: ProviderProfile, speed: ModelSpeed): string {
  const base = profile.companionModel?.trim() || profile.model.trim();
  if (speed === 'fastest' && profile.fastestModel?.trim() && !profile.companionModel) {
    return profile.fastestModel.trim();
  }
  return base;
}

/**
 * Safely joins a user-entered base URL with an API path while preserving query
 * strings (e.g. Azure ?api-version=...) and stripping duplicate suffixes.
 */
export function joinUrl(base: string, path: string): string {
  const trimmed = base.trim();
  if (!trimmed) {
    throw new Error('Base URL is empty. Configure it in Settings → Providers & APIs.');
  }
  const [urlPart, queryPart] = trimmed.split('?');
  let cleanBase = urlPart.replace(/\/+$/, '');
  const cleanPath = path.replace(/^\/+/, '');

  // Strip accidentally pasted endpoint suffixes.
  cleanBase = cleanBase
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/models$/i, '');

  // Avoid double /v1/v1 or /v1beta/v1beta.
  const firstSeg = cleanPath.split('/')[0];
  if (firstSeg && cleanBase.toLowerCase().endsWith(`/${firstSeg.toLowerCase()}`)) {
    cleanBase = cleanBase.slice(0, -(firstSeg.length + 1));
  }

  const joined = `${cleanBase}/${cleanPath}`;
  return queryPart ? `${joined}?${queryPart}` : joined;
}

export function extractErrorMessage(raw: string, status: number, fallback: string): string {
  const text = raw.trim();
  if (!text) return `HTTP ${status}: ${fallback}`;
  try {
    const parsed = JSON.parse(text) as {
      error?: { message?: string; status?: string; code?: string | number } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error) {
      return `HTTP ${status}: ${parsed.error}`;
    }
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return `HTTP ${status}: ${parsed.error.message}`;
    }
    if (parsed.message) {
      return `HTTP ${status}: ${parsed.message}`;
    }
  } catch {
    // Plain text / HTML response
  }
  return `HTTP ${status}: ${text.slice(0, 260)}`;
}

export async function parseJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(`Provider returned an empty response (HTTP ${res.status}).`);
  }
  try {
    const parsed = JSON.parse(text) as T & { error?: { message?: string } | string };
    // Catch OpenRouter-style HTTP 200 error payloads.
    if (parsed && typeof parsed === 'object' && 'error' in parsed && parsed.error) {
      const msg =
        typeof parsed.error === 'string'
          ? parsed.error
          : parsed.error.message || 'Unknown provider error';
      throw new Error(msg);
    }
    return parsed;
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error(`Invalid JSON from provider (HTTP ${res.status}): ${text.slice(0, 180)}`);
    }
    throw err;
  }
}

export function combineAbortWithTimeout(signal: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);

  const onAbort = () => controller.abort(signal.reason);
  if (signal.aborted) {
    controller.abort(signal.reason);
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    },
  };
}

export function isLocalEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(baseUrl.trim());
}

/**
 * Generates deterministic 9-char alphanumeric tool call IDs so strict providers
 * like Mistral accept cross-provider failover histories.
 */
export function normalizeToolCallId(id: string): string {
  const alnum = id.replace(/[^a-zA-Z0-9]/g, '');
  if (alnum.length === 9) return alnum;
  if (alnum.length > 9) return alnum.slice(-9);
  return (alnum + 'sd0000000').slice(0, 9);
}
