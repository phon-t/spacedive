import type { ToolCall } from '../../shared/types';

export interface LoopActionVerdict {
  warning?: string;
  shouldPause?: boolean;
}

export interface WaitVerdict {
  clampedMs: number;
  warning?: string;
}

const RABBIT_HOLE_RE =
  /(chrome:\/\/(?:gpu|flags|settings\/system|version|inspect|settings\/content)|about:(?:config|debugging)|devtools|disable-gpu|new[- ]profile|\bps\s+aux\b|pgrep\s+chrome|pkill\s+chrome|site\s+(?:data|settings|controls)|clear\s+(?:site\s+)?data|cookies|\binspect\b|\bf12\b|ctrl\+shift\+[ijc])/i;

/**
 * Lightweight runtime guard against agent failure loops:
 * - repeated identical failing/no-change actions
 * - browser-internals debugging rabbit holes (DevTools, chrome://gpu, site data, ps checks)
 * - wait-looping under time pressure (Skribbl/timed quizzes/games)
 */
export class LoopGuard {
  private lastSig = '';
  private repeatCount = 0;
  private noProgressStreak = 0;
  private detourCount = 0;
  private consecutiveWaits = 0;

  reset(): void {
    this.lastSig = '';
    this.repeatCount = 0;
    this.noProgressStreak = 0;
    this.detourCount = 0;
    this.consecutiveWaits = 0;
  }

  private buildSignature(call: ToolCall): string {
    const a = call.args ?? {};
    if (call.name === 'scroll') {
      return `scroll:${Math.round(Number(a.x ?? 500) / 50)}:${Math.round(Number(a.y ?? 500) / 50)}:${Math.sign(Number(a.dy ?? 0))}`;
    }
    if (call.name === 'click' || call.name === 'double_click' || call.name === 'right_click') {
      return `${call.name}:${Math.round(Number(a.x ?? 0) / 15)}:${Math.round(Number(a.y ?? 0) / 15)}`;
    }
    if (call.name === 'type_text') {
      return `type_text:${String(a.text ?? '').slice(0, 60)}`;
    }
    if (call.name === 'hotkey') {
      return `hotkey:${Array.isArray(a.keys) ? a.keys.join('+') : ''}`;
    }
    return `${call.name}:${JSON.stringify(a).slice(0, 80)}`;
  }

  recordWait(requestedMs: number): WaitVerdict {
    this.consecutiveWaits++;
    const baseMax = 2500;
    if (this.consecutiveWaits >= 3) {
      return {
        clampedMs: 200,
        warning:
          'WAIT LIMIT: You have waited 3+ times in a row. Stop waiting and act immediately on what is currently visible (ignore non-blocking ads/popups when a timer is ticking).',
      };
    }
    if (this.consecutiveWaits === 2) {
      return {
        clampedMs: Math.min(800, Math.max(50, requestedMs)),
        warning:
          'Note: This is your 2nd consecutive wait — act immediately on the next step instead of waiting again.',
      };
    }
    return {
      clampedMs: Math.min(baseMax, Math.max(50, requestedMs)),
    };
  }

  recordAction(
    call: ToolCall,
    opts: { ok: boolean; visualChanged?: boolean },
  ): LoopActionVerdict {
    if (call.name === 'wait') {
      return {};
    }
    // Any non-wait action breaks the consecutive wait streak.
    this.consecutiveWaits = 0;

    // Detect browser-internals / debugging detours (including F12 / Ctrl+Shift+I / site data).
    const keyStr = Array.isArray(call.args.keys) ? call.args.keys.join('+') : String(call.args.key ?? '');
    const argText = `${String(call.args.text ?? '')} ${String(call.args.label ?? '')} ${String(call.args.app ?? '')} ${keyStr}`;
    const isDetour = RABBIT_HOLE_RE.test(argText);
    if (isDetour) {
      this.detourCount++;
    }

    const sig = this.buildSignature(call);
    if (sig === this.lastSig) {
      this.repeatCount++;
    } else {
      this.lastSig = sig;
      this.repeatCount = 1;
    }

    // Only real user-facing progress resets noProgressStreak; debugging detours never count as progress!
    const madeProgress = opts.ok && opts.visualChanged !== false && !isDetour;
    if (madeProgress) {
      this.noProgressStreak = 0;
    } else {
      this.noProgressStreak++;
    }

    if (this.detourCount >= 2 && this.noProgressStreak >= 2) {
      return {
        shouldPause: true,
        warning:
          'Paused: Stopped a browser-debugging detour (DevTools / site data / chrome://). Reload once, try an alternative website, or ask the user how to proceed.',
      };
    }

    if (this.detourCount === 1) {
      return {
        warning:
          'STRATEGY CHECK: Avoid debugging browser internals (DevTools, chrome://gpu, site data, terminal checks). Reload once, switch to an alternative site/URL, or ask the user.',
      };
    }

    if (this.noProgressStreak >= 6) {
      return {
        shouldPause: true,
        warning:
          'Paused: 6 consecutive actions made no real progress. Ask the user whether to switch sites, try an alternate approach, or take over.',
      };
    }

    if (this.repeatCount >= 3 && !madeProgress) {
      return {
        shouldPause: true,
        warning: `Paused: "${call.name}" repeated ${this.repeatCount} times with no progress.`,
      };
    }

    if (this.noProgressStreak >= 2) {
      return {
        warning:
          'NO-PROGRESS WARNING: Recent actions failed or caused no visible change. Do NOT repeat the same target — check the active tool, use read_ui_tree/zoom_region, reload, or switch approaches.',
      };
    }

    return {};
  }
}
