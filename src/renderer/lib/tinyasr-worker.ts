import { TINYASR_SAMPLE_RATE } from '@shared/tinyasr';
import { resampleFloat32 } from './tinyasr-audio';
import { TinyAsrWorkerEngine, type TinyAsrWasmExports } from './tinyasr-worker-core';

type WorkerInbound =
  | { type: 'init'; wasmBaseUrl: string; vad: ArrayBuffer; para?: ArrayBuffer | null }
  | { type: 'load'; packId: string; model: ArrayBuffer }
  | { type: 'start'; packId: string; lang: string; contextText?: string; preRoll?: Float32Array; sampleRate?: number }
  | { type: 'audio'; samples: Float32Array; sampleRate: number }
  | { type: 'finish' }
  | { type: 'cancel' };

let engine: TinyAsrWorkerEngine | null = null;
let loadedSimdMode: 'relaxed' | 'standard' = 'standard';

async function loadWasmBytes(baseUrl: string): Promise<{ bytes: ArrayBuffer; mode: 'relaxed' | 'standard' }> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  try {
    const relaxedRes = await fetch(`${cleanBase}/tinyasr-relaxed.wasm`);
    if (relaxedRes.ok) {
      const relaxedBytes = await relaxedRes.arrayBuffer();
      if (WebAssembly.validate(relaxedBytes)) {
        return { bytes: relaxedBytes, mode: 'relaxed' };
      }
    }
  } catch {
    // Fall through to plain WASM build
  }

  const plainRes = await fetch(`${cleanBase}/tinyasr.wasm`);
  if (!plainRes.ok) {
    throw new Error(`Failed to fetch tinyasr.wasm (HTTP ${plainRes.status})`);
  }
  const plainBytes = await plainRes.arrayBuffer();
  return { bytes: plainBytes, mode: 'standard' };
}

self.onmessage = async (ev: MessageEvent<WorkerInbound>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      const { bytes, mode } = await loadWasmBytes(msg.wasmBaseUrl);
      loadedSimdMode = mode;
      const mod = await WebAssembly.compile(bytes);
      const instance = await WebAssembly.instantiate(mod, {
        env: {
          now: () => performance.now() / 1000,
        },
      });
      const exports = instance.exports as unknown as TinyAsrWasmExports;
      engine = new TinyAsrWorkerEngine(exports, {
        onPartial: (text) => self.postMessage({ type: 'partial', text }),
        onCommit: (full, delta) => self.postMessage({ type: 'commit', text: full, delta }),
        onFinal: (text) => self.postMessage({ type: 'final', text }),
        onError: (message) => self.postMessage({ type: 'error', message }),
      });
      engine.initAux(new Uint8Array(msg.vad), msg.para ? new Uint8Array(msg.para) : null);
      self.postMessage({ type: 'ready', simdMode: loadedSimdMode });
    } else if (msg.type === 'load') {
      if (!engine) throw new Error('TinyASR worker is not initialized.');
      const t0 = performance.now();
      engine.loadPack(msg.packId, new Uint8Array(msg.model));
      self.postMessage({ type: 'loaded', packId: msg.packId, ms: Math.round(performance.now() - t0) });
    } else if (msg.type === 'start') {
      if (!engine) throw new Error('TinyASR worker is not initialized.');
      engine.startSession(msg.packId, msg.lang, msg.contextText);
      if (msg.preRoll && msg.preRoll.length > 0) {
        const resampled = resampleFloat32(msg.preRoll, msg.sampleRate ?? TINYASR_SAMPLE_RATE, TINYASR_SAMPLE_RATE);
        engine.pushAudio(resampled);
      }
      self.postMessage({ type: 'started', packId: msg.packId, lang: msg.lang });
    } else if (msg.type === 'audio') {
      if (!engine || !engine.hasActiveSession()) return;
      const resampled = resampleFloat32(msg.samples, msg.sampleRate, TINYASR_SAMPLE_RATE);
      engine.pushAudio(resampled);
    } else if (msg.type === 'finish') {
      if (!engine) return;
      const text = engine.finishSession();
      self.postMessage({ type: 'finished', text });
    } else if (msg.type === 'cancel') {
      engine?.cancelSession();
      self.postMessage({ type: 'cancelled' });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ type: 'error', message });
  }
};
