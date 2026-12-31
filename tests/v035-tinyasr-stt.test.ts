import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { TinyAsrPackManager } from '../src/main/tinyasr/pack-manager';
import { PreRollRingBuffer, resampleFloat32 } from '../src/renderer/lib/tinyasr-audio';
import { TinyAsrWorkerEngine, type TinyAsrWasmExports } from '../src/renderer/lib/tinyasr-worker-core';
import { resolveSpeechRoute, TINYASR_AUX_FILES, TINYASR_PACKS } from '../src/shared/tinyasr';

const ROOT = process.cwd();
const tmpDirs: string[] = [];

function makeTempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'spacedive-tinyasr-'));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

/** Minimal fake WASM allocator + C-ABI simulator matching tinyasr.wasm exports. */
function makeFakeWasm(opts: {
  pushEventQueue?: Array<Array<Record<string, unknown>>>;
  finishEvents?: Array<Record<string, unknown>>;
  failLoadMessage?: string;
} = {}) {
  const memory = new WebAssembly.Memory({ initial: 4 });
  const encoder = new TextEncoder();
  let heapPtr = 64;
  let sessionFreed = 0;
  let lastContext = '';
  const pushQueue = [...(opts.pushEventQueue ?? [])];

  const writeCStr = (str: string): number => {
    const bytes = encoder.encode(`${str}\0`);
    const p = heapPtr;
    heapPtr = (heapPtr + bytes.length + 7) & ~7;
    new Uint8Array(memory.buffer).set(bytes, p);
    return p;
  };
  const readCStr = (ptr: number): string => {
    const mem = new Uint8Array(memory.buffer);
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end++;
    return new TextDecoder().decode(mem.subarray(ptr, end));
  };

  const exports: TinyAsrWasmExports = {
    memory,
    tinyasr_alloc(size: number) {
      const p = heapPtr;
      heapPtr = (heapPtr + Math.max(8, size) + 7) & ~7;
      return p;
    },
    tinyasr_dealloc() {
      // bump arena in fake WASM
    },
    tinyasr_load(_mp, _ml, _vp, _vl, errPtr) {
      if (opts.failLoadMessage) {
        const bytes = encoder.encode(`${opts.failLoadMessage}\0`);
        new Uint8Array(memory.buffer).set(bytes, errPtr);
        return 0;
      }
      return 101;
    },
    tinyasr_clock: () => 42,
    tinyasr_session_new: () => 202,
    tinyasr_session_set_context(_s, ctxPtr) {
      lastContext = readCStr(ctxPtr);
      return 0;
    },
    tinyasr_session_push() {
      const ev = pushQueue.shift() ?? [];
      return writeCStr(JSON.stringify(ev));
    },
    tinyasr_session_finish() {
      return writeCStr(JSON.stringify(opts.finishEvents ?? []));
    },
    tinyasr_session_free() {
      sessionFreed++;
    },
  };

  return {
    exports,
    getSessionFreed: () => sessionFreed,
    getLastContext: () => lastContext,
  };
}

describe('SpaceDive v0.2.6 — TinyASR offline STT', () => {
  it('1. Worker protocol: chunk -> partial/commit/eou submits final ONCE; partial-only never submits; cancel discards partial', () => {
    const finals: string[] = [];
    const partials: string[] = [];
    const commits: string[] = [];

    const fake = makeFakeWasm({
      pushEventQueue: [
        [{ type: 'partial', open: 'open', tail: 'youtube' }],
        [
          { type: 'commit', text: 'Open YouTube' },
          { type: 'partial', open: 'please', tail: '' },
        ],
        [
          { type: 'commit', text: 'please.' },
          { type: 'eou', p: 0.87 },
        ],
      ],
      finishEvents: [{ type: 'replace', text: 'Open YouTube, please.' }],
    });

    const engine = new TinyAsrWorkerEngine(fake.exports, {
      onPartial: (t) => partials.push(t),
      onCommit: (full) => commits.push(full),
      onFinal: (t) => finals.push(t),
    });

    engine.initAux(new Uint8Array([1, 2, 3]));
    engine.loadPack('en-ru-uk', new Uint8Array([4, 5, 6]));
    engine.startSession('en-ru-uk', 'en', 'Chrome');

    expect(fake.getLastContext()).toBe('Chrome');
    engine.pushAudio(new Float32Array(1600));
    expect(partials[partials.length - 1]).toBe('open youtube');
    expect(finals).toHaveLength(0);

    engine.pushAudio(new Float32Array(1600));
    expect(commits[0]).toBe('Open YouTube');
    expect(finals).toHaveLength(0);

    // EOU p > 0.5 triggers full-context finish pass and submits ONCE
    engine.pushAudio(new Float32Array(1600));
    expect(finals).toEqual(['Open YouTube, please.']);
    expect(fake.getSessionFreed()).toBe(1);

    // Calling finish again after EOU must NOT double-submit
    engine.finishSession();
    expect(finals).toHaveLength(1);

    // Partial-only session: finish() MUST NOT submit uncommitted partial text
    const partialOnlyFinals: string[] = [];
    const fake2 = makeFakeWasm({
      pushEventQueue: [[{ type: 'partial', open: 'hello', tail: 'world' }]],
      finishEvents: [],
    });
    const engine2 = new TinyAsrWorkerEngine(fake2.exports, {
      onFinal: (t) => partialOnlyFinals.push(t),
    });
    engine2.initAux(new Uint8Array([1]));
    engine2.loadPack('en-ru-uk', new Uint8Array([2]));
    engine2.startSession('en-ru-uk', 'en');
    engine2.pushAudio(new Float32Array(800));
    engine2.finishSession();
    expect(partialOnlyFinals).toHaveLength(0);

    // cancelSession() discards partial and frees WASM session immediately
    const fake3 = makeFakeWasm({
      pushEventQueue: [[{ type: 'partial', open: 'draft', tail: 'words' }]],
    });
    const engine3 = new TinyAsrWorkerEngine(fake3.exports);
    engine3.initAux(new Uint8Array([1]));
    engine3.loadPack('en-ru-uk', new Uint8Array([2]));
    engine3.startSession('en-ru-uk', 'en');
    engine3.pushAudio(new Float32Array(800));
    expect(engine3.getState().partialText).toBe('draft words');
    engine3.cancelSession();
    expect(engine3.getState().partialText).toBe('');
    expect(engine3.hasActiveSession()).toBe(false);
    expect(fake3.getSessionFreed()).toBe(1);
  });

  it('2. Resampling 24 kHz / 48 kHz -> 16 kHz Float32 preserves duration and [-1, 1] bounds + PreRollRingBuffer FIFO', () => {
    // 1 second at 24 kHz -> 16,000 samples at 16 kHz
    const in24 = new Float32Array(24000);
    for (let i = 0; i < in24.length; i++) {
      in24[i] = Math.sin((2 * Math.PI * 440 * i) / 24000) * 1.1; // intentionally > 1 to test clamping
    }
    const out24 = resampleFloat32(in24, 24000, 16000);
    expect(out24.length).toBe(16000);
    for (let i = 0; i < out24.length; i++) {
      expect(out24[i]).toBeGreaterThanOrEqual(-1);
      expect(out24[i]).toBeLessThanOrEqual(1);
    }

    // 0.5 seconds at 48 kHz -> 8,000 samples at 16 kHz
    const in48 = new Float32Array(24000);
    in48.fill(0.5);
    const out48 = resampleFloat32(in48, 48000, 16000);
    expect(out48.length).toBe(8000);
    expect(out48[100]).toBeCloseTo(0.5, 4);

    // PreRollRingBuffer wraps cleanly at 300 ms (4,800 samples @ 16 kHz)
    const ring = new PreRollRingBuffer(300, 16000);
    expect(ring.capacity).toBe(4800);
    const chunkA = new Float32Array(3000).fill(0.1);
    const chunkB = new Float32Array(3000).fill(0.9);
    ring.push(chunkA);
    ring.push(chunkB);
    expect(ring.length).toBe(4800);
    const drained = ring.drain();
    expect(drained.length).toBe(4800);
    expect(drained[0]).toBeCloseTo(0.1, 4);
    expect(drained[drained.length - 1]).toBeCloseTo(0.9, 4);
    expect(ring.length).toBe(0);
  });

  it('3. Pack manager: SHA-256 mismatch deletes file; HTTP Range partial resumes cleanly; delete frees disk space', async () => {
    const dir = makeTempDir();
    const payload = gzipSync(Buffer.from('fake-tinyasr-payload'));
    const validSha = createHash('sha256').update(payload).digest('hex');

    // 3a. SHA-256 mismatch deletes .part and target file immediately
    const badManager = new TinyAsrPackManager({
      modelsDir: dir,
      fetchFn: async () => new Response(Buffer.from('corrupted-bytes'), { status: 200 }),
    });
    const controller1 = new AbortController();
    await expect(
      badManager.downloadFile({
        packId: 'en-ru-uk',
        filename: 'test-bad.tzf.gz',
        expectedSha256: validSha,
        expectedSizeBytes: payload.byteLength,
        signal: controller1.signal,
      }),
    ).rejects.toThrow(/SHA-256/i);
    expect(existsSync(join(dir, 'test-bad.tzf.gz'))).toBe(false);
    expect(existsSync(join(dir, 'test-bad.tzf.gz.part'))).toBe(false);

    // 3b. Partial .part resumes via HTTP Range header and promotes cleanly after SHA-256 passes
    const splitAt = Math.floor(payload.byteLength / 2);
    writeFileSync(join(dir, 'test-ok.tzf.gz.part'), payload.subarray(0, splitAt));
    let sawRangeHeader = '';
    const resumeManager = new TinyAsrPackManager({
      modelsDir: dir,
      fetchFn: async (_url, init) => {
        sawRangeHeader = (init?.headers as Record<string, string>)?.Range ?? '';
        return new Response(payload.subarray(splitAt), { status: 206 });
      },
    });
    const controller2 = new AbortController();
    const outPath = await resumeManager.downloadFile({
      packId: 'en-ru-uk',
      filename: 'test-ok.tzf.gz',
      expectedSha256: validSha,
      expectedSizeBytes: payload.byteLength,
      signal: controller2.signal,
    });
    expect(sawRangeHeader).toBe(`bytes=${splitAt}-`);
    expect(existsSync(outPath)).toBe(true);
    expect(existsSync(`${outPath}.part`)).toBe(false);

    // 3c. deletePack removes installed pack and reports freed bytes
    const packDef = TINYASR_PACKS[0];
    writeFileSync(join(dir, packDef.filename), Buffer.from('0123456789'));
    writeFileSync(join(dir, TINYASR_AUX_FILES.vad.filename), Buffer.from('vad'));
    expect(resumeManager.getStatus().installedPacks).toHaveLength(1);
    const del = resumeManager.deletePack(packDef.id);
    expect(del.freedBytes).toBe(10);
    expect(del.status.installedPacks).toHaveLength(0);
  });

  it('4. Fallback order, no silent cloud upload, WASM load error surfacing, and vendored artifacts', () => {
    // 4a. Default when pack is downloaded -> TinyASR offline
    expect(
      resolveSpeechRoute({
        language: 'en',
        installedPackIds: ['en-ru-uk'],
        vadDownloaded: true,
        isRealtimeProvider: false,
        hasCloudSttConfig: true,
      }),
    ).toEqual({ engine: 'tinyasr', packId: 'en-ru-uk', language: 'en' });

    // 4b. TinyASR selected but NO pack -> prompts download, NEVER silently falls back to cloud!
    const needDl = resolveSpeechRoute({
      configuredEngine: 'tinyasr',
      language: 'hi',
      installedPackIds: [],
      vadDownloaded: false,
      isRealtimeProvider: true,
      hasCloudSttConfig: true,
    });
    expect(needDl.engine).toBe('tinyasr-needs-download');
    if (needDl.engine === 'tinyasr-needs-download') {
      expect(needDl.pack.id).toBe('hi-mr-ur');
    }

    // 4c. Realtime path remains untouched when configured or when no TinyASR pack is downloaded
    expect(
      resolveSpeechRoute({
        language: 'en',
        installedPackIds: [],
        vadDownloaded: false,
        isRealtimeProvider: true,
        hasCloudSttConfig: false,
      }),
    ).toEqual({ engine: 'realtime' });

    // 4d. Cloud STT only activates if user configured sttBaseUrl
    expect(
      resolveSpeechRoute({
        language: 'en',
        installedPackIds: [],
        vadDownloaded: false,
        isRealtimeProvider: false,
        hasCloudSttConfig: true,
      }),
    ).toEqual({ engine: 'cloud-stt' });

    // 4e. WASM load failure surfaces explicit error reason
    const failFake = makeFakeWasm({ failLoadMessage: 'bad tzf magic header' });
    const failEngine = new TinyAsrWorkerEngine(failFake.exports);
    failEngine.initAux(new Uint8Array([1]));
    expect(() => failEngine.loadPack('en-ru-uk', new Uint8Array([2]))).toThrow('bad tzf magic header');

    // 4f. Verify real vendored WASM binaries + Apache-2.0 THIRD_PARTY_NOTICES.md are present
    const wasmPath = join(ROOT, 'src/renderer/public/wasm/tinyasr.wasm');
    const wasmRelaxedPath = join(ROOT, 'src/renderer/public/wasm/tinyasr-relaxed.wasm');
    const noticesPath = join(ROOT, 'THIRD_PARTY_NOTICES.md');
    expect(existsSync(wasmPath)).toBe(true);
    expect(existsSync(wasmRelaxedPath)).toBe(true);
    expect(existsSync(noticesPath)).toBe(true);

    const mod = new WebAssembly.Module(readFileSync(wasmPath));
    const exportNames = WebAssembly.Module.exports(mod).map((e) => e.name);
    expect(exportNames).toContain('tinyasr_load');
    expect(exportNames).toContain('tinyasr_session_push');
    expect(exportNames).toContain('tinyasr_session_finish');
    expect(exportNames).toContain('tinyasr_session_set_context');

    const notices = readFileSync(noticesPath, 'utf8');
    expect(notices).toContain('Apache License');
    expect(notices).toContain('YODAS v3');
    expect(notices).toContain('Silero VAD');
    expect(notices).toContain('MIT');
  });
});
