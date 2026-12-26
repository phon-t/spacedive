import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, chmodSync, copyFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { UpdateCheckResult, UpdateProgress } from '../shared/types';
import { providerFetch } from './providers/base';

const REPO_OWNER = 'phon-t';
const REPO_NAME = 'spacedive';
const RELEASES_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
  body?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

export function normalizeVersion(raw: string): number[] {
  const clean = raw.trim().replace(/^v/i, '').split('-')[0];
  return clean.split('.').map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = normalizeVersion(latest);
  const b = normalizeVersion(current);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

export function selectPlatformAsset(
  assets: GitHubAsset[],
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): GitHubAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;

  if (platform === 'win32') {
    const setup = assets.find((a) => /setup.*\.exe$/i.test(a.name));
    if (setup) return setup;
    const portable = assets.find((a) => /\.exe$/i.test(a.name));
    return portable ?? null;
  }

  if (platform === 'darwin') {
    const archTag = arch === 'arm64' ? /arm64/i : /(x64|amd64|x86_64)/i;
    return (
      assets.find((a) => /\.dmg$/i.test(a.name) && archTag.test(a.name)) ??
      assets.find((a) => /\.dmg$/i.test(a.name)) ??
      assets.find((a) => /\.zip$/i.test(a.name)) ??
      null
    );
  }

  // Linux
  const isArm = arch === 'arm64';
  const archTag = isArm ? /arm64|aarch64/i : /(x64|x86_64|amd64)/i;
  return (
    assets.find((a) => /\.AppImage$/i.test(a.name) && archTag.test(a.name)) ??
    assets.find((a) => /\.AppImage$/i.test(a.name)) ??
    assets.find((a) => /\.deb$/i.test(a.name)) ??
    null
  );
}

export function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of content.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (m) {
      map.set(m[2].trim(), m[1].toLowerCase());
    }
  }
  return map;
}

export class SpaceDiveUpdater {
  private lastResult: UpdateCheckResult | null = null;
  private lastReleaseAssets: GitHubAsset[] = [];
  private busy = false;

  constructor(
    private readonly currentVersion: string,
    private readonly onProgress: (p: UpdateProgress) => void,
    private readonly onQuitForUpdate: () => void,
  ) {}

  getCurrentVersion(): string {
    return this.currentVersion;
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    this.onProgress({ phase: 'checking', percent: 0, message: 'Checking GitHub Releases…' });
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      let res: Response;
      try {
        res = await providerFetch(RELEASES_API_URL, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `SpaceDive/${this.currentVersion}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const result: UpdateCheckResult = {
          status: 'error',
          currentVersion: this.currentVersion,
          error: `GitHub returned HTTP ${res.status}`,
        };
        this.lastResult = result;
        this.onProgress({ phase: 'error', percent: 0, message: result.error! });
        return result;
      }

      const rel = (await res.json()) as GitHubRelease;
      const latestTag = String(rel.tag_name ?? '').trim();
      const latestClean = latestTag.replace(/^v/i, '');
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      this.lastReleaseAssets = assets;
      const picked = selectPlatformAsset(assets);
      const newer = isNewerVersion(latestClean, this.currentVersion);

      const result: UpdateCheckResult = {
        status: newer ? 'available' : 'up-to-date',
        currentVersion: this.currentVersion,
        latestVersion: latestClean || undefined,
        releaseUrl: rel.html_url,
        releaseNotes: typeof rel.body === 'string' ? rel.body.slice(0, 2000) : undefined,
        assetName: picked?.name,
        assetSize: picked?.size,
        downloadUrl: picked?.browser_download_url,
        publishedAt: rel.published_at,
      };
      this.lastResult = result;
      this.onProgress({
        phase: 'idle',
        percent: 0,
        message: newer
          ? `Update ${latestTag} available`
          : `You are on the latest version (v${this.currentVersion})`,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const result: UpdateCheckResult = {
        status: 'error',
        currentVersion: this.currentVersion,
        error: msg.slice(0, 180),
      };
      this.lastResult = result;
      this.onProgress({ phase: 'error', percent: 0, message: result.error! });
      return result;
    }
  }

  async downloadAndInstall(): Promise<{ ok: boolean; message: string }> {
    if (this.busy) {
      return { ok: false, message: 'An update is already in progress.' };
    }
    this.busy = true;
    try {
      const info =
        this.lastResult?.status === 'available' && this.lastResult.downloadUrl
          ? this.lastResult
          : await this.checkForUpdates();

      if (info.status !== 'available') {
        return {
          ok: info.status === 'up-to-date',
          message:
            info.status === 'up-to-date'
              ? `Already on the latest version (v${this.currentVersion}).`
              : info.error || 'Could not check for updates.',
        };
      }

      if (!info.downloadUrl || !info.assetName) {
        return {
          ok: false,
          message: 'No matching installer asset found for your platform. Opening releases page.',
        };
      }

      const workDir = join(tmpdir(), 'spacedive-update');
      mkdirSync(workDir, { recursive: true });
      const targetPath = join(workDir, basename(info.assetName));

      this.onProgress({
        phase: 'downloading',
        percent: 2,
        message: `Downloading ${info.assetName}…`,
        downloadedBytes: 0,
        totalBytes: info.assetSize,
      });

      const res = await providerFetch(info.downloadUrl, {
        method: 'GET',
        headers: { 'User-Agent': `SpaceDive/${this.currentVersion}` },
      });
      if (!res.ok || !res.body) {
        throw new Error(`Download failed (HTTP ${res.status})`);
      }

      const total = Number(res.headers.get('content-length') || info.assetSize || 0);
      const reader = res.body.getReader();
      const ws = createWriteStream(targetPath);
      const hash = createHash('sha256');
      let received = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            ws.write(Buffer.from(value));
            hash.update(value);
            received += value.byteLength;
            const pct = total > 0 ? Math.min(96, Math.round((received / total) * 95)) : 50;
            this.onProgress({
              phase: 'downloading',
              percent: pct,
              message: `Downloading ${info.assetName} (${pct}%)…`,
              downloadedBytes: received,
              totalBytes: total || undefined,
            });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          ws.on('finish', () => resolve());
          ws.on('error', reject);
          ws.end();
        });
      }

      // Verify SHA-256 against SHA256SUMS.txt if published with the release.
      const sumsAsset = this.lastReleaseAssets.find((a) => /^SHA256SUMS(\.txt)?$/i.test(a.name));
      if (sumsAsset?.browser_download_url) {
        this.onProgress({ phase: 'verifying', percent: 97, message: 'Verifying checksum…' });
        try {
          const sumRes = await providerFetch(sumsAsset.browser_download_url, {
            method: 'GET',
            headers: { 'User-Agent': `SpaceDive/${this.currentVersion}` },
          });
          if (sumRes.ok) {
            const sums = parseSha256Sums(await sumRes.text());
            const expected = sums.get(info.assetName);
            const actual = hash.digest('hex').toLowerCase();
            if (expected && expected !== actual) {
              try {
                if (existsSync(targetPath)) unlinkSync(targetPath);
              } catch {
                // ignore
              }
              throw new Error('Downloaded file checksum mismatch! Update cancelled for safety.');
            }
          }
        } catch (err) {
          if (err instanceof Error && /checksum mismatch/i.test(err.message)) {
            throw err;
          }
          // Non-fatal if checksum file itself could not be fetched
        }
      }

      this.onProgress({
        phase: 'installing',
        percent: 99,
        message: 'Installing update & restarting SpaceDive…',
      });

      this.launchPlatformInstaller(targetPath, info.assetName);

      this.onProgress({
        phase: 'done',
        percent: 100,
        message: 'Restarting SpaceDive to finish installing…',
      });
      setTimeout(() => this.onQuitForUpdate(), 450);
      return { ok: true, message: `Installing SpaceDive v${info.latestVersion}…` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onProgress({ phase: 'error', percent: 0, message: msg.slice(0, 180) });
      return { ok: false, message: msg.slice(0, 180) };
    } finally {
      this.busy = false;
    }
  }

  private launchPlatformInstaller(filePath: string, assetName: string): void {
    if (process.platform === 'win32') {
      const isSetup = /setup.*\.exe$/i.test(assetName);
      if (isSetup) {
        // Launch NSIS installer with clean silent update (/S) and auto-relaunch.
        const child = spawn(filePath, ['/S', '--updated'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return;
      }

      // Portable EXE self-replace helper: waits for current PID to exit, swaps exe, relaunches.
      const currentExe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      const helperScript = join(tmpdir(), 'spacedive-update', 'apply-update.ps1');
      const ps = `
$pidToWait = ${process.pid}
$src = $env:SD_UPD_SRC
$dst = $env:SD_UPD_DST
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 300
}
try {
  if (Test-Path "$dst.old") { Remove-Item "$dst.old" -Force -ErrorAction SilentlyContinue }
  if (Test-Path $dst) { Move-Item -Path $dst -Destination "$dst.old" -Force }
  Copy-Item -Path $src -Destination $dst -Force
  Start-Process -FilePath $dst | Out-Null
  Remove-Item "$dst.old" -Force -ErrorAction SilentlyContinue
} catch {
  if (Test-Path "$dst.old" -and -not (Test-Path $dst)) {
    Move-Item -Path "$dst.old" -Destination $dst -Force -ErrorAction SilentlyContinue
  }
  Start-Process -FilePath $src | Out-Null
}
`;
      writeFileSync(helperScript, ps, 'utf8');
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helperScript],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: {
            ...process.env,
            SD_UPD_SRC: filePath,
            SD_UPD_DST: currentExe,
          },
        },
      );
      child.unref();
      return;
    }

    if (process.platform === 'linux') {
      const appImagePath = process.env.APPIMAGE;
      if (appImagePath && /\.AppImage$/i.test(assetName)) {
        chmodSync(filePath, 0o755);
        const backup = `${appImagePath}.old`;
        try {
          copyFileSync(appImagePath, backup);
          copyFileSync(filePath, appImagePath);
          chmodSync(appImagePath, 0o755);
          if (existsSync(backup)) unlinkSync(backup);
        } catch {
          // Fall back to launching the downloaded AppImage directly
          const child = spawn(filePath, [], { detached: true, stdio: 'ignore' });
          child.unref();
          return;
        }
        const child = spawn(appImagePath, [], { detached: true, stdio: 'ignore' });
        child.unref();
        return;
      }
      const child = spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' });
      child.unref();
      return;
    }

    if (process.platform === 'darwin') {
      const child = spawn('open', [filePath], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  }
}

export function readPackageVersion(pkgPath: string): string {
  try {
    const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
