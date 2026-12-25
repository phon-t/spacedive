/**
 * Real-time Web Audio microphone capture (PCM16 + RMS waveform levels),
 * tracked PCM16 playback queue with instant stopPlayback(), and Web Speech fallback.
 * Properly closes AudioContexts to avoid Chromium's ~6-context limit leak.
 */
export class AudioEngine {
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private playbackRate = 0;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private playbackTime = 0;
  private active = false;

  async startMic(opts: {
    sampleRate?: number;
    onLevel: (level: number) => void;
    onPcmChunk: (base64: string, sampleRate: number) => void;
  }): Promise<void> {
    if (this.active) return;
    const requestedRate = opts.sampleRate ?? 24000;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const ctx = new AudioContext({ sampleRate: requestedRate });
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);

    // Silence output gain so mic input never feeds back through speakers.
    const silent = ctx.createGain();
    silent.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (!this.active) return;
      const input = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      const pcm = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        sumSq += s * s;
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const rms = Math.sqrt(sumSq / input.length);
      opts.onLevel(Math.min(1, rms * 6));
      opts.onPcmChunk(arrayBufferToBase64(pcm.buffer), ctx.sampleRate);
    };

    source.connect(processor);
    processor.connect(silent);
    silent.connect(ctx.destination);

    this.stream = stream;
    this.captureCtx = ctx;
    this.source = source;
    this.processor = processor;
    this.active = true;
  }

  stopMic(): void {
    this.active = false;
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => undefined);
      this.captureCtx = null;
    }
  }

  playPcm16(base64: string, sampleRate = 24000): void {
    if (!this.playbackCtx || this.playbackCtx.state === 'closed' || this.playbackRate !== sampleRate) {
      if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
        void this.playbackCtx.close().catch(() => undefined);
      }
      this.playbackCtx = new AudioContext({ sampleRate });
      this.playbackRate = sampleRate;
      this.playbackTime = 0;
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => undefined);
    }

    const bytes = base64ToUint8Array(base64);
    if (!bytes || bytes.byteLength < 2) return;
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));

    const buffer = this.playbackCtx.createBuffer(1, samples.length, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      channel[i] = samples[i] / 0x8000;
    }

    const src = this.playbackCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.playbackCtx.destination);
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };

    const now = this.playbackCtx.currentTime;
    const startAt = Math.max(now, this.playbackTime);
    src.start(startAt);
    this.playbackTime = startAt + buffer.duration;
  }

  stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    this.playbackTime = 0;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    this.stopMic();
    this.stopPlayback();
    if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
      void this.playbackCtx.close().catch(() => undefined);
      this.playbackCtx = null;
    }
  }
}

export function speakTextFallback(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore TTS failures
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(''));
}

function base64ToUint8Array(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}
