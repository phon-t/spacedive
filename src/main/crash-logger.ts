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
}
