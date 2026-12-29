import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MAX_LOG_BYTES = 512 * 1024;

export interface CrashBreadcrumb {
  timestamp: string;
  pid: number;
  reason: string;
  exitCode?: number;
  signal?: string;
  detail?: string;
}

export class CrashLogger {
  private readonly logPath: string;
  private readonly lockPath: string;
  private readonly breadcrumbPath: string;
  private readonly relaunchStampPath: string;
  private lastRecoveryNotice?: string;

  constructor(userDataDir: string) {
    this.logPath = join(userDataDir, 'spacedive-crash.log');
    this.lockPath = join(userDataDir, 'spacedive-running.lock');
    this.breadcrumbPath = join(userDataDir, 'last-crash.json');
    this.relaunchStampPath = join(userDataDir, 'last-relaunch.json');
  }

  getPath(): string {
    return this.logPath;
  }

  getLastRecoveryNotice(): string | undefined {
    return this.lastRecoveryNotice;
  }

  log(level: 'INFO' | 'WARN' | 'ERROR' | 'FATAL', event: string, detail?: unknown): void {
    try {
      mkdirSync(dirname(this.logPath), { recursive: true });
      if (existsSync(this.logPath)) {
        const size = statSync(this.logPath).size;
        if (size > MAX_LOG_BYTES) {
          renameSync(this.logPath, `${this.logPath}.prev`);
        }
      }
      const ts = new Date().toISOString();
      const extra =
        detail === undefined
          ? ''
          : detail instanceof Error
            ? ` | ${detail.name}: ${detail.message}\n${detail.stack ?? ''}`
            : ` | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
      appendFileSync(this.logPath, `[${ts}] [${level}] [pid=${process.pid}] ${event}${extra}\n`, 'utf8');
    } catch {
      // Never throw from crash logger
    }
  }

  /** Reads the most recent crash log entries for the in-app Diagnostics viewer & Export Logs. */
  readTail(maxChars = 24_000): string {
    try {
      if (!existsSync(this.logPath)) return '';
      const raw = readFileSync(this.logPath, 'utf8');
      if (raw.length <= maxChars) return raw;
      return raw.slice(-maxChars);
    } catch {
      return '';
    }
  }

  clearLog(): void {
    try {
      mkdirSync(dirname(this.logPath), { recursive: true });
      writeFileSync(this.logPath, '', 'utf8');
      if (existsSync(this.breadcrumbPath)) unlinkSync(this.breadcrumbPath);
      this.lastRecoveryNotice = undefined;
    } catch {
      // Ignore write failures
    }
  }

  recordCrashBreadcrumb(reason: string, opts?: { exitCode?: number; signal?: string; detail?: unknown }): void {
    try {
      mkdirSync(dirname(this.breadcrumbPath), { recursive: true });
      const detailStr =
        opts?.detail === undefined
          ? undefined
          : opts.detail instanceof Error
            ? `${opts.detail.name}: ${opts.detail.message}`
            : typeof opts.detail === 'string'
              ? opts.detail
              : JSON.stringify(opts.detail);
      const crumb: CrashBreadcrumb = {
        timestamp: new Date().toISOString(),
        pid: process.pid,
        reason,
        exitCode: opts?.exitCode,
        signal: opts?.signal,
        detail: detailStr?.slice(0, 600),
      };
      writeFileSync(this.breadcrumbPath, JSON.stringify(crumb, null, 2), 'utf8');
    } catch {
      // Never throw
    }
  }

  /**
   * Detects if the previous SpaceDive run terminated unexpectedly (OOM, native crash, GPU death,
   * or killed without clean shutdown), logs the breadcrumb, and writes a fresh running sentinel.
   */
  markStartup(): CrashBreadcrumb | null {
    let previous: CrashBreadcrumb | null = null;
    try {
      mkdirSync(dirname(this.lockPath), { recursive: true });
      if (existsSync(this.breadcrumbPath)) {
        try {
          previous = JSON.parse(readFileSync(this.breadcrumbPath, 'utf8')) as CrashBreadcrumb;
        } catch {
          previous = {
            timestamp: new Date().toISOString(),
            pid: 0,
            reason: 'previous-crash',
          };
        }
        try {
          unlinkSync(this.breadcrumbPath);
        } catch {
          // Ignore
        }
      } else if (existsSync(this.lockPath)) {
        let prevLock: { pid?: number; startedAt?: string } = {};
        try {
          prevLock = JSON.parse(readFileSync(this.lockPath, 'utf8')) as { pid?: number; startedAt?: string };
        } catch {
          // Ignore parse errors
        }
        previous = {
          timestamp: new Date().toISOString(),
          pid: prevLock.pid ?? 0,
          reason: 'unclean-previous-exit',
          detail: `Previous SpaceDive process (pid=${prevLock.pid ?? 'unknown'}, started ${prevLock.startedAt ?? 'unknown'}) exited unexpectedly (possible OOM, GPU crash, or OS kill).`,
        };
      }

      if (previous) {
        this.log('FATAL', 'recovered-from-crash-or-unclean-exit', previous);
        const detail = previous.detail ? ` (${previous.detail.slice(0, 140)})` : '';
        this.lastRecoveryNotice = `SpaceDive recovered from an unexpected exit: ${previous.reason}${detail}. See Settings → Diagnostics for crash logs.`;
      }

      writeFileSync(
        this.lockPath,
        JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
        'utf8',
      );
    } catch {
      // Never throw during startup
    }
    return previous;
  }

  /** Removes the running sentinel on intentional clean quit so next launch knows it was clean. */
  markCleanExit(): void {
    try {
      if (existsSync(this.lockPath)) unlinkSync(this.lockPath);
    } catch {
      // Ignore cleanup errors
    }
  }

  /** Allows at most 1 automatic relaunch within a 60s window so fatal crashes revive cleanly without boot-looping. */
  shouldAutoRelaunch(now = Date.now()): boolean {
    try {
      if (existsSync(this.relaunchStampPath)) {
        const parsed = JSON.parse(readFileSync(this.relaunchStampPath, 'utf8')) as { at?: number };
        if (typeof parsed.at === 'number' && now - parsed.at < 60_000) {
          return false;
        }
      }
      mkdirSync(dirname(this.relaunchStampPath), { recursive: true });
      writeFileSync(this.relaunchStampPath, JSON.stringify({ at: now, pid: process.pid }), 'utf8');
      return true;
    } catch {
      return false;
    }
  }
}

export function attachProcessCrashHandlers(
  logger: CrashLogger,
  opts?: { onFatalCrash?: (err: unknown) => void },
): void {
  process.on('uncaughtException', (err) => {
    logger.log('FATAL', 'uncaughtException', err);
    logger.recordCrashBreadcrumb('uncaughtException', { detail: err });
    console.error('[SpaceDive crash-logger] uncaughtException:', err);
    opts?.onFatalCrash?.(err);
  });

  process.on('unhandledRejection', (reason) => {
    logger.log('ERROR', 'unhandledRejection', reason);
    console.error('[SpaceDive crash-logger] unhandledRejection:', reason);
  });

  process.on('exit', (code) => {
    logger.log(code === 0 ? 'INFO' : 'FATAL', `process.exit(code=${code})`);
    if (code !== 0) {
      logger.recordCrashBreadcrumb('non-zero-exit', { exitCode: code });
    }
  });

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      logger.log('INFO', `signal:${sig}`);
    });
  }
}

export interface WindowRecoveryTracker {
  canRecover(name: string, now?: number): boolean;
  recordRecovery(name: string, now?: number): number;
  record(name: string, now?: number): { allowed: boolean; countInWindow: number };
}

/**
 * Circuit breaker allowing up to 3 automatic window recoveries per 60s
 * so crashed HUD/Overlay renderers revive seamlessly without infinite crash loops.
 */
export function createWindowRecoveryTracker(maxPerMinute = 3): WindowRecoveryTracker {
  const history = new Map<string, number[]>();
  return {
    canRecover(name: string, now = Date.now()): boolean {
      const list = (history.get(name) ?? []).filter((t) => now - t < 60_000);
      history.set(name, list);
      return list.length < maxPerMinute;
    },
    recordRecovery(name: string, now = Date.now()): number {
      const list = (history.get(name) ?? []).filter((t) => now - t < 60_000);
      list.push(now);
      history.set(name, list);
      return list.length;
    },
    record(name: string, now = Date.now()): { allowed: boolean; countInWindow: number } {
      const list = (history.get(name) ?? []).filter((t) => now - t < 60_000);
      if (list.length >= maxPerMinute) {
        history.set(name, list);
        return { allowed: false, countInWindow: list.length };
      }
      list.push(now);
      history.set(name, list);
      return { allowed: true, countInWindow: list.length };
    },
  };
}

