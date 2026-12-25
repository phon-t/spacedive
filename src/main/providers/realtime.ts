import WebSocket from 'ws';
import { toGeminiFunctionDeclarations, toRealtimeTools, type ToolSchema } from '../../shared/tools';
import type { CaptureFrame, ProviderProfile, ToolCall } from '../../shared/types';

export interface RealtimeCallbacks {
  onTranscriptUser: (text: string) => void;
  onTranscriptAssistant: (text: string, isFinal: boolean) => void;
  onAudioOutput: (pcm16Base64: string, sampleRate: number) => void;
  onToolCall: (call: ToolCall) => void;
  onSpeechStart?: () => void;
  onError: (err: string) => void;
  onClose: () => void;
}

export interface RealtimeSession {
  connect(): Promise<void>;
  sendAudioChunk(pcm16Base64: string): void;
  commitAudio(): void;
  sendText(text: string): void;
  sendScreenFrame(frame: CaptureFrame): void;
  sendToolResult(callId: string, name: string, output: string): void;
  interrupt(): void;
  close(): void;
}

/**
 * OpenAI Realtime WebSocket adapter (live audio + image + tool calling).
 * Compatible with OpenAI's GA/beta Realtime endpoints and proxies implementing the same protocol.
 */
export class OpenAIRealtimeSession implements RealtimeSession {
  private ws: WebSocket | null = null;
  private assistantBuf = '';

  constructor(
    private readonly profile: ProviderProfile,
    private readonly systemPrompt: string,
    private readonly tools: ToolSchema[],
    private readonly cb: RealtimeCallbacks,
  ) {}

  async connect(): Promise<void> {
    if (!this.profile.apiKey.trim()) {
      throw new Error('OpenAI Realtime requires an API key.');
    }
    const wsBase = this.profile.baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/realtime?model=${encodeURIComponent(this.profile.model)}`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url, {
        headers: {
          Authorization: `Bearer ${this.profile.apiKey.trim()}`,
          ...(this.profile.headers ?? {}),
        },
      });
      this.ws = ws;

      const onOpen = () => {
        ws.removeListener('error', onErr);
        this.send({
          type: 'session.update',
          session: {
            type: 'realtime',
            instructions: this.systemPrompt,
            tools: toRealtimeTools(this.tools),
            tool_choice: 'auto',
            audio: {
              input: {
                format: { type: 'audio/pcm', rate: 24000 },
                turn_detection: { type: 'server_vad', interrupt_response: true },
              },
              output: {
                format: { type: 'audio/pcm', rate: 24000 },
                voice: this.profile.voice || 'marin',
              },
            },
          },
        });
        resolve();
      };
      const onErr = (err: Error) => reject(err);
      ws.once('open', onOpen);
      ws.once('error', onErr);

      ws.on('message', (data) => this.handleMessage(String(data)));
      ws.on('error', (err) => this.cb.onError(err.message));
      ws.on('close', () => this.cb.onClose());
    });
  }

  private handleMessage(raw: string): void {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(ev.type ?? '');
    if (type === 'input_audio_buffer.speech_started') {
      this.cb.onSpeechStart?.();
    } else if (type === 'conversation.item.input_audio_transcription.completed') {
      const txt = String(ev.transcript ?? '').trim();
      if (txt) this.cb.onTranscriptUser(txt);
    } else if (type === 'response.output_audio.delta' || type === 'response.audio.delta') {
      const delta = typeof ev.delta === 'string' ? ev.delta : '';
      if (delta) this.cb.onAudioOutput(delta, 24000);
    } else if (type === 'response.output_audio_transcript.delta' || type === 'response.audio_transcript.delta') {
      this.assistantBuf += String(ev.delta ?? '');
      this.cb.onTranscriptAssistant(this.assistantBuf, false);
    } else if (type === 'response.output_audio_transcript.done' || type === 'response.audio_transcript.done') {
      const finalTxt = String(ev.transcript ?? this.assistantBuf).trim();
      this.assistantBuf = '';
      if (finalTxt) this.cb.onTranscriptAssistant(finalTxt, true);
    } else if (type === 'response.function_call_arguments.done') {
      const name = String(ev.name ?? '');
      const callId = String(ev.call_id ?? `rt_${Date.now()}`);
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(String(ev.arguments ?? '{}')) as Record<string, unknown>;
      } catch {
        args = {};
      }
      if (name) this.cb.onToolCall({ id: callId, name, args });
    } else if (type === 'error') {
      const errObj = ev.error as { message?: string } | undefined;
      this.cb.onError(errObj?.message ?? 'Realtime session error');
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  sendAudioChunk(pcm16Base64: string): void {
    this.send({ type: 'input_audio_buffer.append', audio: pcm16Base64 });
  }

  commitAudio(): void {
    this.send({ type: 'input_audio_buffer.commit' });
    this.send({ type: 'response.create' });
  }

  sendText(text: string): void {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }],
      },
    });
    this.send({ type: 'response.create' });
  }

  sendScreenFrame(frame: CaptureFrame): void {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_image',
            image_url: `data:${frame.mimeType};base64,${frame.base64}`,
          },
        ],
      },
    });
  }

  sendToolResult(callId: string, _name: string, output: string): void {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output,
      },
    });
    this.send({ type: 'response.create' });
  }

  interrupt(): void {
    this.send({ type: 'response.cancel' });
    this.send({ type: 'output_audio_buffer.clear' });
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }
}

/**
 * Google Gemini Live WebSocket adapter (native bidirectional audio + live screen frames + tools).
 */
export class GeminiLiveSession implements RealtimeSession {
  private ws: WebSocket | null = null;
  private assistantBuf = '';

  constructor(
    private readonly profile: ProviderProfile,
    private readonly systemPrompt: string,
    private readonly tools: ToolSchema[],
    private readonly cb: RealtimeCallbacks,
  ) {}

  async connect(): Promise<void> {
    if (!this.profile.apiKey.trim()) {
      throw new Error('Gemini Live requires an API key.');
    }
    const wsBase = this.profile.baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(this.profile.apiKey.trim())}`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.once('open', () => {
        this.send({
          setup: {
            model: this.profile.model.startsWith('models/')
              ? this.profile.model
              : `models/${this.profile.model}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: this.profile.voice || 'Aoede' },
                },
              },
            },
            systemInstruction: { parts: [{ text: this.systemPrompt }] },
            tools: [{ functionDeclarations: toGeminiFunctionDeclarations(this.tools) }],
          },
        });
        resolve();
      });
      ws.once('error', reject);
      ws.on('message', (data) => this.handleMessage(String(data)));
      ws.on('error', (err) => this.cb.onError(err.message));
      ws.on('close', () => this.cb.onClose());
    });
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const serverContent = msg.serverContent as
      | {
          interrupted?: boolean;
          turnComplete?: boolean;
          modelTurn?: {
            parts?: Array<{
              text?: string;
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }
      | undefined;

    if (serverContent?.interrupted) {
      this.assistantBuf = '';
      this.cb.onSpeechStart?.();
    }

    for (const part of serverContent?.modelTurn?.parts ?? []) {
      if (part.text) {
        this.assistantBuf += part.text;
        this.cb.onTranscriptAssistant(this.assistantBuf, false);
      }
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
        this.cb.onAudioOutput(part.inlineData.data, 24000);
      }
    }

    if (serverContent?.turnComplete && this.assistantBuf.trim()) {
      this.cb.onTranscriptAssistant(this.assistantBuf.trim(), true);
      this.assistantBuf = '';
    }

    const toolCall = msg.toolCall as
      | { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> }
      | undefined;

    for (const fc of toolCall?.functionCalls ?? []) {
      if (!fc.name) continue;
      this.cb.onToolCall({
        id: fc.id || `gl_${Date.now()}`,
        name: fc.name,
        args: fc.args ?? {},
      });
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  sendAudioChunk(pcm16Base64: string): void {
    this.send({
      realtimeInput: {
        mediaChunks: [{ mimeType: 'audio/pcm;rate=16000', data: pcm16Base64 }],
      },
    });
  }

  commitAudio(): void {
    // Gemini Live streams continuously via VAD; no manual commit required.
  }

  sendText(text: string): void {
    this.send({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      },
    });
  }

  sendScreenFrame(frame: CaptureFrame): void {
    this.send({
      realtimeInput: {
        mediaChunks: [{ mimeType: frame.mimeType, data: frame.base64 }],
      },
    });
  }

  sendToolResult(callId: string, name: string, output: string): void {
    this.send({
      toolResponse: {
        functionResponses: [
          { id: callId, name, response: { output } },
        ],
      },
    });
  }

  interrupt(): void {
    this.assistantBuf = '';
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }
}
