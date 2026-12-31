/**
 * Pure, testable TinyASR WASM C-ABI session controller.
 * Works identically with the real `tinyasr.wasm` exports inside a Web Worker
 * and with fake WASM exports inside Vitest unit tests.
 */

export interface TinyAsrWasmExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(ptr: number, size: number): void;
  tinyasr_load(
    modelPtr: number,
    modelLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errCap: number,
  ): number;
  tinyasr_set_para?(
    modelsPtr: number,
    paraPtr: number,
    paraLen: number,
    errPtr: number,
    errCap: number,
  ): number;
  tinyasr_free?(modelsPtr: number): void;
  tinyasr_clock(): number;
  tinyasr_session_new(
    modelsPtr: number,
    langPtr: number,
    clock: number,
    beam: number,
    lowCpu: number,
    errPtr: number,
    errCap: number,
  ): number;
  tinyasr_session_set_context?(sessionPtr: number, ctxPtr: number): number;
  tinyasr_session_push(sessionPtr: number, pcmPtr: number, nSamples: number): number;
  tinyasr_session_finish(sessionPtr: number): number;
  tinyasr_session_free(sessionPtr: number): void;
  tinyasr_version?(): number;
}

export interface TinyAsrEvent {
  type: 'commit' | 'partial' | 'eou' | 'replace' | string;
  text?: string;
  open?: string;
  tail?: string;
  p?: number;
  words?: Array<{ w?: string; text?: string; t0?: number; t1?: number }>;
}

export interface TinyAsrEngineCallbacks {
  onPartial?: (text: string) => void;
  onCommit?: (fullCommitted: string, delta: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
}

const DEFAULT_BEAM = 4;

export class TinyAsrWorkerEngine {
  private readonly x: TinyAsrWasmExports;
  private readonly callbacks: TinyAsrEngineCallbacks;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private readonly models = new Map<string, number>();

  private vad: Uint8Array | null = null;
  private para: Uint8Array | null = null;
  private activeSession = 0;
  private activePackId: string | null = null;
  private committedText = '';
  private partialText = '';
  private finalSubmitted = false;

  constructor(exports: TinyAsrWasmExports, callbacks: TinyAsrEngineCallbacks = {}) {
    this.x = exports;
    this.callbacks = callbacks;
  }

  private u8(): Uint8Array {
    return new Uint8Array(this.x.memory.buffer);
  }

  private putBytes(bytes: Uint8Array): [number, number] {
    const ptr = this.x.tinyasr_alloc(bytes.length);
    this.u8().set(bytes, ptr);
    return [ptr, bytes.length];
  }

  private putCStr(str: string): [number, number] {
    return this.putBytes(this.encoder.encode(`${str}\0`));
  }

  private freePair([ptr, len]: [number, number]): void {
    this.x.tinyasr_dealloc(ptr, len);
  }

  private readCStr(ptr: number): string {
    if (!ptr) return '';
    const mem = this.u8();
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end++;
    return this.decoder.decode(mem.subarray(ptr, end));
  }

  private withPcm<T>(samples: Float32Array, fn: (ptr: number) => T): T {
    const byteLen = samples.length * 4;
    const ptr = this.x.tinyasr_alloc(byteLen);
    new Float32Array(this.x.memory.buffer, ptr, samples.length).set(samples);
    try {
      return fn(ptr);
    } finally {
      this.x.tinyasr_dealloc(ptr, byteLen);
    }
  }

  initAux(vad: Uint8Array, para?: Uint8Array | null): void {
    this.vad = vad;
    this.para = para ?? null;
  }

  isPackLoaded(packId: string): boolean {
    return this.models.has(packId);
  }

  loadPack(packId: string, modelBytes: Uint8Array): void {
    if (this.models.has(packId)) return;
    if (!this.vad || this.vad.byteLength === 0) {
      throw new Error('Silero VAD bytes must be initialized before loading a TinyASR model pack.');
    }
    const mBuf = this.putBytes(modelBytes);
    const vBuf = this.putBytes(this.vad);
    const errPtr = this.x.tinyasr_alloc(256);
    this.u8()[errPtr] = 0;

    let modelHandle = 0;
    try {
      modelHandle = this.x.tinyasr_load(mBuf[0], mBuf[1], vBuf[0], vBuf[1], errPtr, 256);
      const errMsg = this.readCStr(errPtr);
      if (!modelHandle) {
        throw new Error(errMsg || `Failed to load TinyASR pack "${packId}"`);
      }
      if (this.para && this.x.tinyasr_set_para) {
        const pBuf = this.putBytes(this.para);
        const pePtr = this.x.tinyasr_alloc(256);
        this.u8()[pePtr] = 0;
        try {
          this.x.tinyasr_set_para(modelHandle, pBuf[0], pBuf[1], pePtr, 256);
        } finally {
          this.freePair(pBuf);
          this.x.tinyasr_dealloc(pePtr, 256);
        }
      }
      this.models.set(packId, modelHandle);
    } finally {
      this.freePair(mBuf);
      this.freePair(vBuf);
      this.x.tinyasr_dealloc(errPtr, 256);
    }
  }

  startSession(packId: string, lang: string, contextText?: string, beam = DEFAULT_BEAM): void {
    // Cancel any leftover session silently (discard old partial).
    this.cancelSession();
    const modelHandle = this.models.get(packId);
    if (!modelHandle) {
      throw new Error(`TinyASR pack "${packId}" is not loaded.`);
    }
    const langPair = this.putCStr(lang || 'en');
    const errPtr = this.x.tinyasr_alloc(512);
    this.u8()[errPtr] = 0;
    let session = 0;
    try {
      session = this.x.tinyasr_session_new(
        modelHandle,
        langPair[0],
        this.x.tinyasr_clock(),
        beam,
        0,
        errPtr,
        512,
      );
      const errMsg = this.readCStr(errPtr);
      if (!session) {
        throw new Error(errMsg || 'Could not start TinyASR recognition session.');
      }
      if (contextText && contextText.trim() && this.x.tinyasr_session_set_context) {
        const ctxPair = this.putCStr(contextText.trim().slice(0, 240));
        try {
          this.x.tinyasr_session_set_context(session, ctxPair[0]);
        } finally {
          this.freePair(ctxPair);
        }
      }
      this.activeSession = session;
      this.activePackId = packId;
      this.committedText = '';
      this.partialText = '';
      this.finalSubmitted = false;
    } finally {
      this.freePair(langPair);
      this.x.tinyasr_dealloc(errPtr, 512);
    }
  }

  hasActiveSession(): boolean {
    return this.activeSession !== 0;
  }

  pushAudio(samples: Float32Array): TinyAsrEvent[] {
    if (!this.activeSession || samples.length === 0) return [];
    const jsonPtr = this.withPcm(samples, (p) =>
      this.x.tinyasr_session_push(this.activeSession, p, samples.length),
    );
    const events = this.parseEvents(jsonPtr);
    this.applyEvents(events, false);
    return events;
  }

  finishSession(): string {
    if (!this.activeSession) return '';
    const session = this.activeSession;
    this.activeSession = 0;
    this.activePackId = null;
    try {
      const jsonPtr = this.x.tinyasr_session_finish(session);
      const events = this.parseEvents(jsonPtr);
      this.applyEvents(events, true);
    } finally {
      this.x.tinyasr_session_free(session);
    }

    const finalText = this.committedText.trim();
    this.partialText = '';
    this.callbacks.onPartial?.('');
    // Submit final committed text EXACTLY ONCE — NEVER submit partial-only text!
    if (finalText && !this.finalSubmitted) {
      this.finalSubmitted = true;
      this.callbacks.onFinal?.(finalText);
    }
    return finalText;
  }

  /** Cancels the current session immediately, discards partial/uncommitted text, and frees WASM memory. */
  cancelSession(): void {
    if (this.activeSession) {
      const session = this.activeSession;
      this.activeSession = 0;
      this.activePackId = null;
      this.x.tinyasr_session_free(session);
    }
    this.committedText = '';
    this.partialText = '';
    this.finalSubmitted = false;
    this.callbacks.onPartial?.('');
  }

  dispose(): void {
    this.cancelSession();
    if (this.x.tinyasr_free) {
      for (const handle of this.models.values()) {
        this.x.tinyasr_free(handle);
      }
    }
    this.models.clear();
    this.vad = null;
    this.para = null;
  }

  private parseEvents(jsonPtr: number): TinyAsrEvent[] {
    if (!jsonPtr) return [];
    const raw = this.readCStr(jsonPtr);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as TinyAsrEvent[]) : [];
    } catch {
      return [];
    }
  }

  private applyEvents(events: TinyAsrEvent[], isFinishing: boolean): void {
    let sawEou = false;
    for (const ev of events) {
      if (ev.type === 'replace') {
        const next = (ev.text ?? '').trim();
        if (next) {
          this.committedText = next;
          this.callbacks.onCommit?.(this.committedText, next);
        }
      } else if (ev.type === 'commit') {
        const delta =
          (ev.text ?? '').trim() ||
          (Array.isArray(ev.words)
            ? ev.words
                .map((w) => (w.w ?? w.text ?? '').trim())
                .filter(Boolean)
                .join(' ')
            : '');
        if (delta) {
          this.committedText = this.committedText ? `${this.committedText} ${delta}` : delta;
          this.callbacks.onCommit?.(this.committedText, delta);
        }
      } else if (ev.type === 'partial') {
        const open = (ev.open ?? '').trim();
        const tail = (ev.tail ?? '').trim();
        this.partialText = (ev.text ?? `${open} ${tail}`).trim();
        this.callbacks.onPartial?.(this.partialText);
      } else if (ev.type === 'eou' && typeof ev.p === 'number' && ev.p > 0.5) {
        sawEou = true;
      }
    }

    if (sawEou && !isFinishing && this.activeSession) {
      // End-of-turn detected (p > 0.5): run the full-context finish pass and submit committed text once.
      this.finishSession();
    }
  }

  getState(): {
    activePackId: string | null;
    committedText: string;
    partialText: string;
    finalSubmitted: boolean;
  } {
    return {
      activePackId: this.activePackId,
      committedText: this.committedText,
      partialText: this.partialText,
      finalSubmitted: this.finalSubmitted,
    };
  }
}
