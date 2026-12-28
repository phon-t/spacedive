import type { SessionState } from '@shared/types';

interface OpticalOrbProps {
  state?: SessionState;
  size?: number;
  micLevel?: number;
  className?: string;
}

/**
 * Precision spatial instrument emblem inspired by OpenAI Skydive & native macOS optics.
 * Pure monochrome smoked-glass aperture ring with restrained functional state indicators
 * (no neon gradients, no gimmicky mascots).
 */
export function OpticalOrb({
  state = 'idle',
  size = 30,
  micLevel = 0,
  className = '',
}: OpticalOrbProps) {
  const isWorking = state === 'thinking' || state === 'acting';
  const isListening = state === 'listening';
  const isConfirm = state === 'awaiting_confirm';
  const isError = state === 'error';
  const isPaused = state === 'paused';

  const pulseScale = isListening ? 1 + Math.min(0.28, micLevel * 0.45) : 1;

  return (
    <span
      className={`sd-optical-orb state-${state} ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <defs>
          <radialGradient id="sd-orb-lens" cx="35%" cy="28%" r="72%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="65%" stopColor="currentColor" stopOpacity="0.06" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
          </radialGradient>
        </defs>

        {/* Outer smoked aperture ring */}
        <circle
          cx="18"
          cy="18"
          r="15.5"
          fill="url(#sd-orb-lens)"
          stroke="currentColor"
          strokeOpacity={isWorking ? 0.24 : 0.2}
          strokeWidth="1.25"
        />

        {/* Rotating precision arc when actively thinking or executing */}
        {isWorking && (
          <circle
            className="sd-orb-arc"
            cx="18"
            cy="18"
            r="15.5"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeDasharray="24 74"
          />
        )}

        {/* Inner iris ring */}
        <circle
          cx="18"
          cy="18"
          r="9.25"
          stroke="currentColor"
          strokeOpacity={isListening ? 0.55 : isWorking ? 0.42 : 0.28}
          strokeWidth="1.2"
          style={{
            transformOrigin: '18px 18px',
            transform: `scale(${pulseScale.toFixed(3)})`,
            transition: 'transform 90ms ease-out',
          }}
        />

        {/* Center optical core dot */}
        <circle
          className="sd-orb-pupil"
          cx="18"
          cy="18"
          r={isListening ? 4.2 : 3.6}
          fill={
            isListening
              ? '#22c55e'
              : isConfirm || isPaused
                ? '#f59e0b'
                : isError
                  ? '#ef4444'
                  : 'currentColor'
          }
        />

        {/* Crisp specular glint */}
        <circle cx="14.2" cy="13.8" r="1.35" fill="#ffffff" fillOpacity="0.5" />
      </svg>
    </span>
  );
}
