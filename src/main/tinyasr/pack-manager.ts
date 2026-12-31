import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  TINYASR_AUX_FILES,
  TINYASR_HF_BASE_URL,
  TINYASR_PACKS,
  type TinyAsrDownloadProgress,
  type TinyAsrInstalledPack,
  type TinyAsrStatus,
} from '../../shared/tinyasr';

export interface PackManagerOptions {
  modelsDir: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  onProgress?: (progress: TinyAsrDownloadProgress) => void;
}

export interface TinyAsrPackBytes {
  packId: string;
  model: Uint8Array;
  vad: Uint8Array;
  para?: Uint8Array;
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function safeUnlink(filePath: string): number {
  try {
    if (!existsSync(filePath)) return 0;
    const size = statSync(filePath).size;
    unlinkSync(filePath);
    return size;
  } catch {
    return 0;
  }
}

export class TinyAsrPackManager {
  private readonly modelsDir: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly onProgress?: (progress: TinyAsrDownloadProgress) => void;
  private activeController: AbortController | null = null;
  private activePackId: string | null = null;

  constructor(opts: PackManagerOptions) {
    this.modelsDir = opts.modelsDir;
    this.baseUrl = (opts.baseUrl ?? TINYASR_HF_BASE_URL).replace(/\/+$/, '');
    this.fetchFn = opts.fetchFn ?? fetch;
    this.onProgress = opts.onProgress;
    mkdirSync(this.modelsDir, { recursive: true });
  }

  getModelsDir(): string {
    return this.modelsDir;
  }

  getPackPath(packId: string): string {
    const def = TINYASR_PACKS.find((p) => p.id === packId);
    if (!def) throw new Error(`Unknown TinyASR pack: ${packId}`);
    return join(this.modelsDir, def.filename);
  }

  getAuxPath(id: 'vad' | 'para'): string {
    return join(this.modelsDir, TINYASR_AUX_FILES[id].filename);
  }

  getStatus(): TinyAsrStatus {
    const installedPacks: TinyAsrInstalledPack[] = [];
    let totalSizeBytes = 0;

    for (const def of TINYASR_PACKS) {
      const fp = join(this.modelsDir, def.filename);
      if (existsSync(fp)) {
        const sizeBytes = statSync(fp).size;
        if (sizeBytes > 0) {
          installedPacks.push({ id: def.id, sizeBytes, verified: true });
          totalSizeBytes += sizeBytes;
        }
      }
    }

    const vadPath = this.getAuxPath('vad');
    const vadDownloaded = existsSync(vadPath) && statSync(vadPath).size > 0;
    const vadSizeBytes = vadDownloaded ? statSync(vadPath).size : 0;
    totalSizeBytes += vadSizeBytes;

    const paraPath = this.getAuxPath('para');
    const paraDownloaded = existsSync(paraPath) && statSync(paraPath).size > 0;
    const paraSizeBytes = paraDownloaded ? statSync(paraPath).size : 0;
    totalSizeBytes += paraSizeBytes;

    return {
      modelsDir: this.modelsDir,
      vadDownloaded,
      vadSizeBytes,
      paraDownloaded,
      paraSizeBytes,
      installedPacks,
      totalSizeBytes,
      activeDownloadPackId: this.activePackId,
    };
  }

  cancelDownload(packId?: string): boolean {
    if (!this.activeController) return false;
    if (packId && this.activePackId !== packId) return false;
    const id = this.activePackId ?? packId ?? 'unknown';
    this.activeController.abort();
    this.activeController = null;
    this.activePackId = null;
    this.onProgress?.({
      packId: id,
      phase: 'cancelled',
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      message: 'Download cancelled.',
    });
    return true;
  }

  async downloadFile(opts: {
    packId: string;
    filename: string;
    expectedSha256: string;
    expectedSizeBytes: number;
    signal: AbortSignal;
    progressBase?: number;
    progressTotal?: number;
  }): Promise<string> {
    mkdirSync(this.modelsDir, { recursive: true });
    const targetPath = join(this.modelsDir, opts.filename);
    const partPath = `${targetPath}.part`;

    // Already downloaded? Verify SHA-256 before trusting it.
    if (existsSync(targetPath)) {
      const existingHash = await sha256File(targetPath);
      if (existingHash === opts.expectedSha256) {
        return targetPath;
      }
      safeUnlink(targetPath);
    }

    let existingBytes = existsSync(partPath) ? statSync(partPath).size : 0;
    if (existingBytes >= opts.expectedSizeBytes && opts.expectedSizeBytes > 0) {
      // Check if completed .part matches SHA-256, otherwise restart cleanly.
      const partHash = await sha256File(partPath);
      if (partHash === opts.expectedSha256) {
        renameSync(partPath, targetPath);
        return targetPath;
      }
      safeUnlink(partPath);
      existingBytes = 0;
    }

    const url = `${this.baseUrl}/${opts.filename}`;
    const headers: Record<string, string> = {};
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
    }

    const res = await this.fetchFn(url, { headers, signal: opts.signal });
    if (!res.ok) {
      throw new Error(`Failed to download ${opts.filename}: HTTP ${res.status}`);
    }

    const isResumed = existingBytes > 0 && res.status === 206;
    if (existingBytes > 0 && !isResumed) {
      // Server ignored Range header — restart cleanly from 0.
      safeUnlink(partPath);
      existingBytes = 0;
    }

    const baseOffset = opts.progressBase ?? 0;
    const totalTarget = opts.progressTotal ?? opts.expectedSizeBytes;
    let downloadedForFile = existingBytes;

    const ws = createWriteStream(partPath, { flags: isResumed ? 'a' : 'w' });
    try {
      if (res.body) {
        const reader = res.body.getReader();
        while (true) {
          if (opts.signal.aborted) {
            throw new DOMException('Download cancelled', 'AbortError');
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            await new Promise<void>((resolve, reject) => {
              ws.write(value, (err) => (err ? reject(err) : resolve()));
            });
            downloadedForFile += value.byteLength;
            const overall = baseOffset + downloadedForFile;
            const pct = totalTarget > 0 ? Math.min(99, Math.round((overall / totalTarget) * 100)) : 0;
            this.onProgress?.({
              packId: opts.packId,
              phase: 'downloading',
              downloadedBytes: overall,
              totalBytes: totalTarget,
              percent: pct,
            });
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        await new Promise<void>((resolve, reject) => {
          ws.write(buf, (err) => (err ? reject(err) : resolve()));
        });
        downloadedForFile += buf.byteLength;
      }
      await new Promise<void>((resolve, reject) => {
        ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      ws.destroy();
      throw err;
    }

    // Strict SHA-256 verification before promoting .part -> target.
    this.onProgress?.({
      packId: opts.packId,
      phase: 'verifying',
      downloadedBytes: baseOffset + downloadedForFile,
      totalBytes: totalTarget,
      percent: 99,
      message: `Verifying ${opts.filename}…`,
    });

    const actualHash = await sha256File(partPath);
    if (actualHash !== opts.expectedSha256) {
      safeUnlink(partPath);
      safeUnlink(targetPath);
      const errMsg = `SHA-256 verification failed for ${opts.filename} (expected ${opts.expectedSha256.slice(0, 12)}…, got ${actualHash.slice(0, 12)}…). File deleted for safety.`;
      this.onProgress?.({
        packId: opts.packId,
        phase: 'error',
        downloadedBytes: 0,
        totalBytes: totalTarget,
        percent: 0,
        message: errMsg,
      });
      throw new Error(errMsg);
    }

    renameSync(partPath, targetPath);
    return targetPath;
  }

  async downloadPack(packId: string, opts: { includePara?: boolean } = {}): Promise<TinyAsrStatus> {
    if (this.activeController) {
      throw new Error(`Another download (${this.activePackId}) is already in progress.`);
    }
    const def = TINYASR_PACKS.find((p) => p.id === packId);
    if (!def) throw new Error(`Unknown TinyASR pack: ${packId}`);

    const vadDef = TINYASR_AUX_FILES.vad;
    const paraDef = TINYASR_AUX_FILES.para;
    const needVad = !existsSync(this.getAuxPath('vad'));
    const needPara = Boolean(opts.includePara) && !existsSync(this.getAuxPath('para'));

    const totalTarget =
      def.sizeBytes +
      (needVad ? vadDef.sizeBytes : 0) +
      (needPara ? paraDef.sizeBytes : 0);

    const controller = new AbortController();
    this.activeController = controller;
    this.activePackId = packId;

    try {
      let base = 0;
      if (needVad) {
        await this.downloadFile({
          packId,
          filename: vadDef.filename,
          expectedSha256: vadDef.sha256,
          expectedSizeBytes: vadDef.sizeBytes,
          signal: controller.signal,
          progressBase: base,
          progressTotal: totalTarget,
        });
        base += vadDef.sizeBytes;
      }

      await this.downloadFile({
        packId,
        filename: def.filename,
        expectedSha256: def.sha256,
        expectedSizeBytes: def.sizeBytes,
        signal: controller.signal,
        progressBase: base,
        progressTotal: totalTarget,
      });
      base += def.sizeBytes;

      if (needPara) {
        await this.downloadFile({
          packId,
          filename: paraDef.filename,
          expectedSha256: paraDef.sha256,
          expectedSizeBytes: paraDef.sizeBytes,
          signal: controller.signal,
          progressBase: base,
          progressTotal: totalTarget,
        });
      }

      this.onProgress?.({
        packId,
        phase: 'ready',
        downloadedBytes: totalTarget,
        totalBytes: totalTarget,
        percent: 100,
        message: `${def.label} ready for offline speech.`,
      });
      return this.getStatus();
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        this.onProgress?.({
          packId,
          phase: 'cancelled',
          downloadedBytes: 0,
          totalBytes: totalTarget,
          percent: 0,
          message: 'Download cancelled.',
        });
      } else {
        this.onProgress?.({
          packId,
          phase: 'error',
          downloadedBytes: 0,
          totalBytes: totalTarget,
          percent: 0,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      throw err;
    } finally {
      this.activeController = null;
      this.activePackId = null;
    }
  }

  deletePack(packId: string): { freedBytes: number; status: TinyAsrStatus } {
    if (packId === 'para') {
      const freed = safeUnlink(this.getAuxPath('para')) + safeUnlink(`${this.getAuxPath('para')}.part`);
      return { freedBytes: freed, status: this.getStatus() };
    }
    const fp = this.getPackPath(packId);
    const freedBytes = safeUnlink(fp) + safeUnlink(`${fp}.part`);
    return { freedBytes, status: this.getStatus() };
  }

  /**
   * Verifies SHA-256 hashes and decompresses the requested pack + Silero VAD
   * into raw bytes ready for `tinyasr_load` inside the renderer Web Worker.
   */
  async readPackBytes(packId: string, opts: { includePara?: boolean } = {}): Promise<TinyAsrPackBytes> {
    const def = TINYASR_PACKS.find((p) => p.id === packId);
    if (!def) throw new Error(`Unknown TinyASR pack: ${packId}`);

    const packPath = this.getPackPath(packId);
    const vadPath = this.getAuxPath('vad');
    if (!existsSync(packPath)) {
      throw new Error(`TinyASR pack "${def.label}" is not downloaded yet.`);
    }
    if (!existsSync(vadPath)) {
      throw new Error('Silero VAD model is missing. Re-download the TinyASR pack.');
    }

    // Re-verify integrity before decompressing/loading.
    const packHash = await sha256File(packPath);
    if (packHash !== def.sha256) {
      safeUnlink(packPath);
      throw new Error(`Pack "${def.label}" failed SHA-256 check and was deleted. Please re-download it.`);
    }
    const vadHash = await sha256File(vadPath);
    if (vadHash !== TINYASR_AUX_FILES.vad.sha256) {
      safeUnlink(vadPath);
      throw new Error('Silero VAD failed SHA-256 check and was deleted. Please re-download the pack.');
    }

    const model = new Uint8Array(gunzipSync(readFileSync(packPath)));
    const vad = new Uint8Array(gunzipSync(readFileSync(vadPath)));

    let para: Uint8Array | undefined;
    if (opts.includePara) {
      const paraPath = this.getAuxPath('para');
      if (existsSync(paraPath)) {
        const paraHash = await sha256File(paraPath);
        if (paraHash === TINYASR_AUX_FILES.para.sha256) {
          para = new Uint8Array(gunzipSync(readFileSync(paraPath)));
        } else {
          safeUnlink(paraPath);
        }
      }
    }

    return { packId, model, vad, para };
  }
}
