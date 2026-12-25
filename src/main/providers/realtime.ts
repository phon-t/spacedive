import WebSocket from 'ws';
import { toGeminiFunctionDeclarations, toRealtimeTools, type ToolSchema } from '../../shared/tools';
import type { CaptureFrame, ModelSpeed, ProviderProfile, ReplyMode, ToolCall } from '../../shared/types';

export interface RealtimeCallbacks {
  onTranscriptUser: (text: string) => void;
  onTranscriptAssistant: (text: string, isFinal: boolean) => void;
  onAudioOutput: (pcm16Base64: string, sampleRate: number) => void;
  onToolCall: (call: ToolCall) => void;
  onSpeechStart?: () => void;
  onError: (err: string) => void;
  onClose: (reason?: string) => void;
}

export interface RealtimeSession {
  readonly inputSampleRate: number;
  connect(): Promise<void>;
  sendAudioChunk(pcm16Base64: string): void;
  commitAudio(): void;
  sendText(text: string): void;
  sendScreenFrame(frame: CaptureFrame): void;
  sendToolResult(callId: string, name: string, output: string): void;
  setReplyMode(mode: ReplyMode): void;
  interrupt(): void;
  close(): void;
}

/**
 * OpenAI Realtime WebSocket adapter (gpt-realtime-2.1 / gpt-realtime-2.1-mini).
 * Supports replyMode ('voice' | 'text'), live audio transcription, guarded response.cancel,
 * handshake timeout, and non-fatal VAD cancel handling.
 */
export class OpenAIRealtimeSession implements RealtimeSession {
  readonly inputSampleRate = 24000;
  private ws: WebSocket | null = null;
  private assistantBuf = '';
  private activeResponseId: string | null = null;
  private replyMode: ReplyMode;

  constructor(
    private readonly profile: ProviderProfile,
    private readonly systemPrompt: string,
    private readonly tools: ToolSchema[],
    private readonly cb: RealtimeCallbacks,
    private readonly modelSpeed: ModelSpeed = 'default',
    initialReplyMode: ReplyMode = 'voice',
  ) {
    this.replyMode = initialReplyMode;
  }

  private buildSessionUpdate() {
    const modalities = this.replyMode === 'voice' ? ['audio'] : ['text'];
    return {
      type: 'session.update',
      session: {
        type: 'realtime',
        instructions: this.systemPrompt,
        output_modalities: modalities,
        tools: toRealtimeTools(this.tools),
        tool_choice: 'auto',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: this.inputSampleRate },
            transcription: { model: 'gpt-4o-mini-transcribe' },
            turn_detection: { type: 'server_vad', interrupt_response: true },
          },
          output: {
            format: { type: 'audio/pcm', rate: 24000 },
            voice: this.profile.voice || 'marin',
          },
        },
      },
    };
  }

  async connect(): Promise<void> {
    const key = this.profile.apiKey?.trim();
    if (!key) {
      throw new Error('OpenAI Realtime requires an API key.');
    }
    const model =
      this.modelSpeed === 'fastest' && this.profile.fastestModel?.trim()
        ? this.profile.fastestModel.trim()
        : this.profile.model.trim();
    const wsBase = this.profile.baseUrl.trim().replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/realtime?model=${encodeURIComponent(model)}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error('OpenAI Realtime WebSocket handshake timed out (12s).'));
        }
      }, 12000);

      const ws = new WebSocket(url, {
        headers: {
          Authorization: `Bearer ${key}`,
          ...(this.profile.headers ?? {}),
        },
      });
      this.ws = ws;

      const onOpen = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          this.send(this.buildSessionUpdate());
          resolve();
        }
      };

      const onErr = (err: Error) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          this.cb.onError(err.message);
        }
      };

      ws.once('open', onOpen);
      ws.on('error', onErr);
      ws.on('message', (data) => this.handleMessage(String(data)));
      ws.on('close', (code, reason) => {
        clearTimeout(timer);
        const r = reason?.toString() || '';
        if (!settled) {
          settled = true;
          reject(new Error(`Realtime socket closed (${code})${r ? `: ${r}` : ''}`));
          return;
        }
        this.cb.onClose(code !== 1000 ? `Closed (${code})${r ? `: ${r}` : ''}` : undefined);
      });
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
    if (type === 'response.created') {
      const r = ev.response as { id?: string } | undefined;
      this.activeResponseId = r?.id ?? 'active';
    } else if (type === 'response.done') {
      this.activeResponseId = null;
    } else if (type === 'input_audio_buffer.speech_started') {
      this.cb.onSpeechStart?.();
    } else if (type === 'conversation.item.input_audio_transcription.completed') {
      const txt = String(ev.transcript ?? '').trim();
      if (txt) this.cb.onTranscriptUser(txt);
    } else if (type === 'response.output_audio.delta' || type === 'response.audio.delta') {
      const delta = typeof ev.delta === 'string' ? ev.delta : '';
      if (delta && this.replyMode === 'voice') this.cb.onAudioOutput(delta, 24000);
    } else if (
      type === 'response.output_audio_transcript.delta' ||
      type === 'response.audio_transcript.delta' ||
      type === 'response.output_text.delta' ||
      type === 'response.text.delta'
    ) {
      this.assistantBuf += String(ev.delta ?? '');
      this.cb.onTranscriptAssistant(this.assistantBuf, false);
    } else if (
      type === 'response.output_audio_transcript.done' ||
      type === 'response.audio_transcript.done' ||
      type === 'response.output_text.done' ||
      type === 'response.text.done'
    ) {
      const finalTxt = String(ev.transcript ?? ev.text ?? this.assistantBuf).trim();
      this.assistantBuf = '';
      if (finalTxt) this.cb.onTranscriptAssistant(finalTxt, true);
    } else if (type === 'response.function_call_arguments.done') {
      const name = String(ev.name ?? '');
      const callId = String(ev.call_id ?? `rt_${Date.now()}`);
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(String(ev.arguments ?? '{}')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        return;
      }
      if (name) this.cb.onToolCall({ id: callId, name, args });
    } else if (type === 'error') {
      const errObj = ev.error as { code?: string; message?: string } | undefined;
      // Benign race if server VAD already cancelled the response before our interrupt arrived.
      if (errObj?.code === 'response_cancel_not_active') return;
      this.cb.onError(errObj?.message ?? 'Realtime session error');
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  setReplyMode(mode: ReplyMode): void {
    this.replyMode = mode;
    this.send(this.buildSessionUpdate());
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
    if (this.activeResponseId) {
      this.send({ type: 'response.cancel' });
      this.activeResponseId = null;
    }
    this.assistantBuf = '';
  }

  close(): void {
    try {
      this.ws?.close(1000, 'Session closed');
    } catch {
      // ignore
    }
    this.ws = null;
    this.activeResponseId = null;
  }
}

/**
 * Google Gemini Live WebSocket adapter (gemini-live-1 / gemini-4-live).
 * Waits for setupComplete, uses 16 kHz input PCM, parses output sample rate dynamically,
 * forwards custom headers, supports text vs audio replyMode, and surfaces errors/closes.
 */
export class GeminiLiveSession implements RealtimeSession {
  readonly inputSampleRate = 16000;
  private ws: WebSocket | null = null;
  private assistantBuf = '';
  private replyMode: ReplyMode;

  constructor(
    private readonly profile: ProviderProfile,
    private readonly systemPrompt: string,
    private readonly tools: ToolSchema[],
    private readonly cb: RealtimeCallbacks,
    private readonly modelSpeed: ModelSpeed = 'default',
    initialReplyMode: ReplyMode = 'voice',
  ) {
    this.replyMode = initialReplyMode;
  }

  async connect(): Promise<void> {
    const key = this.profile.apiKey?.trim();
    if (!key) {
      throw new Error('Gemini Live requires an API key.');
    }
    const rawModel =
      this.modelSpeed === 'fastest' && this.profile.fastestModel?.trim()
        ? this.profile.fastestModel.trim()
        : this.profile.model.trim();
    const model = rawModel.startsWith('models/') ? rawModel : `models/${rawModel}`;
    const wsBase = this.profile.baseUrl
      .trim()
      .replace(/^http/i, 'ws')
      .replace(/\/v1(alpha|beta)?\/?$/i, '')
      .replace(/\/+$/, '');
    const url = `${wsBase}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error('Gemini Live setup timed out (12s).'));
        }
      }, 12000);

      const ws = new WebSocket(url, {
        headers: { ...(this.profile.headers ?? {}) },
      });
      this.ws = ws;

      const finishSetup = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };

      ws.once('open', () => {
        const generationConfig: Record<string, unknown> = {
          responseModalities: this.replyMode === 'voice' ? ['AUDIO'] : ['TEXT'],
        };
        if (this.replyMode === 'voice') {
          generationConfig.speechConfig = {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: this.profile.voice || 'Aoede' },
            },
          };
        }
        this.send({
          setup: {
            model,
            generationConfig,
            systemInstruction: { parts: [{ text: this.systemPrompt }] },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: toGeminiFunctionDeclarations(this.tools) }],
          },
        });
      });

      ws.on('message', (data) => {
        const raw = String(data);
        if (!settled) {
          try {
            const parsed = JSON.parse(raw) as { setupComplete?: unknown; error?: { message?: string } };
            if (parsed.setupComplete !== undefined) {
              finishSetup();
              return;
            }
            if (parsed.error?.message) {
              settled = true;
              clearTimeout(timer);
              reject(new Error(parsed.error.message));
              return;
            }
          } catch {
            // Fall through
          }
        }
        this.handleMessage(raw);
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          this.cb.onError(err.message);
        }
      });

      ws.on('close', (code, reason) => {
        clearTimeout(timer);
        const r = reason?.toString() || '';
        if (!settled) {
          settled = true;
          reject(new Error(`Gemini Live closed (${code})${r ? `: ${r}` : ''}`));
          return;
        }
        this.cb.onClose(code !== 1000 ? `Closed (${code})${r ? `: ${r}` : ''}` : undefined);
      });
    });
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.error && typeof msg.error === 'object') {
      const e = msg.error as { message?: string };
      this.cb.onError(e.message ?? 'Gemini Live error');
      return;
    }

    const serverContent = msg.serverContent as
      | {
          interrupted?: boolean;
          turnComplete?: boolean;
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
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

    if (serverContent?.inputTranscription?.text?.trim()) {
      this.cb.onTranscriptUser(serverContent.inputTranscription.text.trim());
    }

    if (serverContent?.outputTranscription?.text) {
      this.assistantBuf += serverContent.outputTranscription.text;
      this.cb.onTranscriptAssistant(this.assistantBuf, false);
    }

    for (const part of serverContent?.modelTurn?.parts ?? []) {
      if (part.text) {
        this.assistantBuf += part.text;
        this.cb.onTranscriptAssistant(this.assistantBuf, false);
      }
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
        const rateMatch = /rate=(\d+)/i.exec(part.inlineData.mimeType);
        const rate = rateMatch ? Number(rateMatch[1]) : 24000;
        if (this.replyMode === 'voice') {
          this.cb.onAudioOutput(part.inlineData.data, rate);
        }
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
        args: fc.args && typeof fc.args === 'object' ? fc.args : {},
      });
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  setReplyMode(mode: ReplyMode): void {
    this.replyMode = mode;
  }

  sendAudioChunk(pcm16Base64: string): void {
    this.send({
      realtimeInput: {
        audio: { mimeType: `audio/pcm;rate=${this.inputSampleRate}`, data: pcm16Base64 },
      },
    });
  }

  commitAudio(): void {
    // Gemini Live streams continuously via VAD.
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
        video: { mimeType: frame.mimeType, data: frame.base64 },
      },
    });
  }

  sendToolResult(callId: string, name: string, output: string): void {
    this.send({
      toolResponse: {
        functionResponses: [{ id: callId, name, response: { output } }],
      },
    });
  }

  interrupt(): void {
    this.assistantBuf = '';
  }

  close(): void {
    try {
      this.ws?.close(1000, 'Session closed');
    } catch {
      // ignore
    }
    this.ws = null;
  }
}
