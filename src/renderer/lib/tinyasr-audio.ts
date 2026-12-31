import { TINYASR_PRE_ROLL_MS, TINYASR_SAMPLE_RATE } from '@shared/tinyasr';

/**
 * Linear-interpolation resampler converting mono Float32 PCM from any device
 * sample rate (e.g. 24 kHz, 44.1 kHz, 48 kHz) to 16 kHz [-1, 1] for TinyASR.
 */
export function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate = TINYASR_SAMPLE_RATE,
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || fromRate === toRate) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = input[i];
      out[i] = s < -1 ? -1 : s > 1 ? 1 : s;
    }
    return out;
  }

  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = input[Math.min(idx, input.length - 1)];
    const b = input[Math.min(idx + 1, input.length - 1)];
    const s = a + (b - a) * frac;
    out[i] = s < -1 ? -1 : s > 1 ? 1 : s;
  }
  return out;
}

/**
 * Fixed-duration pre-roll ring buffer (~300 ms at 16 kHz = 4,800 samples)
 * so the first syllable of speech is never clipped by VAD or session start.
 */
export class PreRollRingBuffer {
  private readonly buffer: Float32Array;
  private writePos = 0;
  private filled = 0;

  constructor(durationMs = TINYASR_PRE_ROLL_MS, sampleRate = TINYASR_SAMPLE_RATE) {
    const capacity = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
    this.buffer = new Float32Array(capacity);
  }

  get capacity(): number {
    return this.buffer.length;
  }

  get length(): number {
    return this.filled;
  }

  push(chunk: Float32Array): void {
    const cap = this.buffer.length;
    if (chunk.length >= cap) {
      this.buffer.set(chunk.subarray(chunk.length - cap));
      this.writePos = 0;
      this.filled = cap;
      return;
    }
    const firstPart = Math.min(chunk.length, cap - this.writePos);
    this.buffer.set(chunk.subarray(0, firstPart), this.writePos);
    if (firstPart < chunk.length) {
      this.buffer.set(chunk.subarray(firstPart), 0);
    }
    this.writePos = (this.writePos + chunk.length) % cap;
    this.filled = Math.min(cap, this.filled + chunk.length);
  }

  drain(): Float32Array {
    if (this.filled === 0) return new Float32Array(0);
    const out = new Float32Array(this.filled);
    if (this.filled < this.buffer.length) {
      out.set(this.buffer.subarray(0, this.filled));
    } else {
      const tailLen = this.buffer.length - this.writePos;
      out.set(this.buffer.subarray(this.writePos), 0);
      out.set(this.buffer.subarray(0, this.writePos), tailLen);
    }
    this.clear();
    return out;
  }

  clear(): void {
    this.writePos = 0;
    this.filled = 0;
  }
}
