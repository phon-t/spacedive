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
}

export interface AgentTurnRequest {
  systemPrompt: string;
  messages: AgentTurnMessage[];
  tools: ToolSchema[];
  modelSpeed: ModelSpeed;
  signal: AbortSignal;
}

export interface AgentTurnResponse {
  text: string;
  toolCalls: ToolCall[];
  rawAssistant?: unknown;
}

export interface TurnModelAdapter {
  readonly profile: ProviderProfile;
  runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse>;
}

export function pickModel(profile: ProviderProfile, speed: ModelSpeed): string {
  if (speed === 'fastest' && profile.fastestModel?.trim()) {
    return profile.fastestModel.trim();
  }
  return profile.model.trim();
}

export function joinUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, '');
  const p = path.replace(/^\/+/, '');
  return `${b}/${p}`;
}
