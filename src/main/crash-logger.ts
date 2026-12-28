import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MAX_LOG_BYTES = 512 * 1024;

export class CrashLogger {
  private readonly logPath: string;

  constructor(userDataDir: string) {
    this.logPath = join(userDataDir, 'spacedive-crash.log');
  }

  getPath(): string {
    return this.logPath;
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
}

export function attachProcessCrashHandlers(logger: CrashLogger): void {
  process.on('uncaughtException', (err) => {
    logger.log('FATAL', 'uncaughtException', err);
    console.error('[SpaceDive crash-logger] uncaughtException:', err);
  });

  process.on('unhandledRejection', (reason) => {
    logger.log('ERROR', 'unhandledRejection', reason);
    console.error('[SpaceDive crash-logger] unhandledRejection:', reason);
  });

  process.on('exit', (code) => {
    logger.log(code === 0 ? 'INFO' : 'WARN', `process.exit(code=${code})`);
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

