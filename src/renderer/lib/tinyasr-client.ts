import { TINYASR_SAMPLE_RATE } from '@shared/tinyasr';
import { PreRollRingBuffer } from './tinyasr-audio';

export interface TinyAsrClientCallbacks {
  onPartial?: (text: string) => void;
  onCommit?: (fullText: string, delta: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
}

export class TinyAsrClient {
  private worker: Worker | null = null;
  private ready = false;
  private loadedPacks = new Set<string>();
  private readonly preRoll = new PreRollRingBuffer(300, TINYASR_SAMPLE_RATE);
  private readonly callbacks: TinyAsrClientCallbacks;
  private initPromise: Promise<void> | null = null;
  private pendingResolve: {
    ready?: () => void;
    readyReject?: (err: Error) => void;
    loaded?: () => void;
    loadedReject?: (err: Error) => void;
    finished?: (text: string) => void;
  } = {};

  constructor(callbacks: TinyAsrClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./tinyasr-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as Record<string, unknown>;
      if (msg.type === 'ready') {
        this.ready = true;
        this.pendingResolve.ready?.();
        this.pendingResolve.ready = undefined;
        this.pendingResolve.readyReject = undefined;
      } else if (msg.type === 'loaded') {
        this.loadedPacks.add(String(msg.packId));
        this.pendingResolve.loaded?.();
        this.pendingResolve.loaded = undefined;
        this.pendingResolve.loadedReject = undefined;
      } else if (msg.type === 'partial') {
        this.callbacks.onPartial?.(String(msg.text ?? ''));
      } else if (msg.type === 'commit') {
        this.callbacks.onCommit?.(String(msg.text ?? ''), String(msg.delta ?? ''));
      } else if (msg.type === 'final') {
        this.callbacks.onFinal?.(String(msg.text ?? ''));
      } else if (msg.type === 'finished') {
        this.pendingResolve.finished?.(String(msg.text ?? ''));
        this.pendingResolve.finished = undefined;
      } else if (msg.type === 'error') {
        const message = String(msg.message ?? 'TinyASR engine error.');
        if (this.pendingResolve.readyReject) {
          this.pendingResolve.readyReject(new Error(message));
          this.pendingResolve.ready = undefined;
          this.pendingResolve.readyReject = undefined;
        } else if (this.pendingResolve.loadedReject) {
          this.pendingResolve.loadedReject(new Error(message));
          this.pendingResolve.loaded = undefined;
          this.pendingResolve.loadedReject = undefined;
        } else {
          this.callbacks.onError?.(message);
        }
      }
    };
    worker.onerror = (err) => {
      const message = err.message || 'TinyASR worker crashed.';
      this.pendingResolve.readyReject?.(new Error(message));
      this.pendingResolve.loadedReject?.(new Error(message));
      this.callbacks.onError?.(message);
    };
    this.worker = worker;
    return worker;
  }

  async ensurePackLoaded(bytes: {
    packId: string;
    model: Uint8Array;
    vad: Uint8Array;
    para?: Uint8Array;
  }): Promise<void> {
    const worker = this.ensureWorker();
    if (!this.ready) {
      if (!this.initPromise) {
        this.initPromise = new Promise<void>((resolve, reject) => {
          this.pendingResolve.ready = resolve;
          this.pendingResolve.readyReject = reject;
          const wasmBaseUrl = new URL('./wasm', window.location.href).toString();
          const vadCopy = bytes.vad.slice().buffer;
          const paraCopy = bytes.para ? bytes.para.slice().buffer : null;
          const transfer: Transferable[] = [vadCopy];
          if (paraCopy) transfer.push(paraCopy);
          worker.postMessage({ type: 'init', wasmBaseUrl, vad: vadCopy, para: paraCopy }, transfer);
        });
      }
      await this.initPromise;
    }

    if (!this.loadedPacks.has(bytes.packId)) {
      await new Promise<void>((resolve, reject) => {
        this.pendingResolve.loaded = resolve;
        this.pendingResolve.loadedReject = reject;
        const modelCopy = bytes.model.slice().buffer;
        worker.postMessage({ type: 'load', packId: bytes.packId, model: modelCopy }, [modelCopy]);
      });
    }
  }

  pushPreRoll(samples: Float32Array): void {
    this.preRoll.push(samples);
  }

  startSession(packId: string, lang: string, contextText?: string, sampleRate = TINYASR_SAMPLE_RATE): void {
    if (!this.worker || !this.ready) return;
    const pre = this.preRoll.drain();
    const transfer: Transferable[] = pre.length > 0 ? [pre.buffer] : [];
    this.worker.postMessage(
      {
        type: 'start',
        packId,
        lang,
        contextText,
        preRoll: pre.length > 0 ? pre : undefined,
        sampleRate,
      },
      transfer,
    );
  }

  pushAudio(samples: Float32Array, sampleRate: number): void {
    if (!this.worker || !this.ready) return;
    // Copy so the caller's AudioContext buffer can be reused safely while transferring ownership.
    const owned = new Float32Array(samples);
    this.worker.postMessage(
      { type: 'audio', samples: owned, sampleRate },
      [owned.buffer],
    );
  }

  finish(): Promise<string> {
    if (!this.worker || !this.ready) return Promise.resolve('');
    return new Promise<string>((resolve) => {
      const timeout = setTimeout(() => {
        this.pendingResolve.finished = undefined;
        resolve('');
      }, 8000);
      this.pendingResolve.finished = (text) => {
        clearTimeout(timeout);
        resolve(text);
      };
      this.worker!.postMessage({ type: 'finish' });
    });
  }

  cancel(): void {
    this.preRoll.clear();
    if (!this.worker) return;
    this.worker.postMessage({ type: 'cancel' });
  }

  dispose(): void {
    this.cancel();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.loadedPacks.clear();
    this.initPromise = null;
  }
}
