import { CURSOR_LOOK_PRESETS, CURSOR_SIZE_PX, DEFAULT_SETTINGS } from '@shared/defaults';
import type { CursorStyle, SessionMode } from '@shared/types';
import { useEffect, useState } from 'react';

export function resolveCursorColors(
  style: CursorStyle,
  mode: SessionMode,
  simulated?: boolean,
): { fill: string; stroke: string; halo: string; dash?: string } {
  if (simulated) {
    return {
      fill: 'rgba(244, 244, 245, 0.22)',
      stroke: '#f4f4f5',
      halo: 'rgba(244, 244, 245, 0.14)',
      dash: '3 2',
    };
  }
  if (style.look === 'custom' && style.customColor) {
    const hex = style.customColor.trim();
    const isLight = isLightHex(hex);
    return {
      fill: hex,
      stroke: isLight ? '#18181b' : '#f4f4f5',
      halo: hexWithAlpha(hex, 0.24),
    };
  }
  const preset = CURSOR_LOOK_PRESETS.find((p) => p.id === style.look);
  if (preset) {
    return { fill: preset.fill, stroke: preset.stroke, halo: preset.halo };
  }
  return mode === 'teach'
    ? { fill: '#d97706', stroke: '#1c1917', halo: 'rgba(217,119,6,0.24)' }
    : { fill: '#18181b', stroke: '#f4f4f5', halo: 'rgba(24,24,27,0.22)' };
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(24,24,27,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export interface VirtualCursorGlyphProps {
  style: CursorStyle;
  mode?: SessionMode;
  simulated?: boolean;
  clicking?: boolean;
  label?: string;
}

export function VirtualCursorGlyph({
  style,
  mode = 'act',
  simulated = false,
  clicking = false,
  label,
}: VirtualCursorGlyphProps) {
  const size = CURSOR_SIZE_PX[style.size] ?? 24;
  const colors = resolveCursorColors(style, mode, simulated);
  const sw = Math.max(1.25, size * 0.075);

  const renderShape = () => {
    switch (style.shape) {
      case 'arrow':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <path
              d="M4 3L19.5 11.4L11.8 13.2L8.4 20.5L4 3Z"
              fill={colors.fill}
              stroke={colors.stroke}
              strokeWidth={sw * 0.9}
              strokeDasharray={colors.dash}
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'dot':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9.5" fill={colors.halo} />
            <circle
              cx="12"
              cy="12"
              r="5.5"
              fill={colors.fill}
              stroke={colors.stroke}
              strokeWidth={sw * 0.95}
              strokeDasharray={colors.dash}
            />
          </svg>
        );
      case 'crosshair':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <circle
              cx="12"
              cy="12"
              r="6.5"
              stroke={colors.stroke}
              strokeWidth={sw * 0.85}
              opacity={0.7}
            />
            <path
              d="M12 2.5V8M12 16V21.5M2.5 12H8M16 12H21.5"
              stroke={colors.fill}
              strokeWidth={sw * 1.15}
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="2.2" fill={colors.fill} stroke={colors.stroke} strokeWidth="1" />
          </svg>
        );
      case 'ring':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <circle
              cx="12"
              cy="12"
              r="8.5"
              stroke={colors.fill}
              strokeWidth={sw * 1.25}
              strokeDasharray={colors.dash}
            />
            <circle cx="12" cy="12" r="2.2" fill={colors.fill} stroke={colors.stroke} strokeWidth="1" />
          </svg>
        );
      case 'skydive':
      default:
        // Signature sleek rounded geometric pointer with soft halo ring
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <circle cx="6.2" cy="6.2" r="4.6" fill={colors.halo} />
            <path
              d="M5.2 4.1C4.6 3.5 5.2 2.6 6 2.9L19.4 8.6C20.3 9 20.2 10.3 19.2 10.6L13.1 12.6C12.8 12.7 12.6 12.9 12.5 13.2L10.6 19.2C10.3 20.2 9 20.3 8.6 19.4L5.2 4.1Z"
              fill={colors.fill}
              stroke={colors.stroke}
              strokeWidth={sw * 0.9}
              strokeDasharray={colors.dash}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
        );
    }
  };

  const hotspotOffset =
    style.shape === 'dot' || style.shape === 'crosshair' || style.shape === 'ring'
      ? -size / 2
      : -Math.round(size * 0.2);

  const showPill = simulated || (style.showLabel && Boolean(label));

  return (
    <div
      className={`sd-vc-glyph ${clicking ? 'clicking' : ''} ${simulated ? 'simulated' : ''}`}
      style={{ transform: `translate(${hotspotOffset}px, ${hotspotOffset}px)` }}
    >
      {renderShape()}
      {clicking && style.showRipple && (
        <span
          className="sd-click-ripple"
          style={{
            left: `${-hotspotOffset}px`,
            top: `${-hotspotOffset}px`,
            width: `${Math.round(size * 1.15)}px`,
            height: `${Math.round(size * 1.15)}px`,
            borderColor: simulated ? 'rgba(244,244,245,0.55)' : colors.fill,
          }}
        />
      )}
      {showPill && (
        <span
          className={`sd-cursor-pill ${simulated ? 'simulated' : ''}`}
          style={{ left: `${Math.round(size * 0.85)}px`, top: `${Math.round(size * 0.72)}px` }}
        >
          {label || 'Simulated'}
        </span>
      )}
    </div>
  );
}

/**
 * Interactive preview pad used in Onboarding and Settings so users can click
 * anywhere to test their custom cursor shape, size, look, ripple & trail.
 */
export function CursorPreviewPad({
  style,
  compact = false,
}: {
  style: CursorStyle;
  compact?: boolean;
}) {
  const [pos, setPos] = useState({ x: 38, y: 48 });
  const [clicking, setClicking] = useState(false);
  const [trail, setTrail] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => {
      setTick((n) => n + 1);
    }, 2600);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (tick === 0) return;
    const targets = [
      { x: 28, y: 46 },
      { x: 64, y: 38 },
      { x: 52, y: 66 },
    ];
    const next = targets[tick % targets.length];
    if (style.showTrail) {
      setTrail((prev) => [...prev.slice(-4), { id: Date.now() + tick, x: pos.x, y: pos.y }]);
    }
    setPos(next);
    setClicking(true);
    const off = setTimeout(() => setClicking(false), 380);
    return () => clearTimeout(off);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const effectiveStyle = style ?? DEFAULT_SETTINGS.cursorStyle!;
  const colors = resolveCursorColors(effectiveStyle, 'act', false);

  return (
    <div
      className={`sd-cursor-preview-pad ${compact ? 'compact' : ''}`}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = Math.max(8, Math.min(90, ((e.clientX - rect.left) / rect.width) * 100));
        const ny = Math.max(12, Math.min(86, ((e.clientY - rect.top) / rect.height) * 100));
        if (effectiveStyle.showTrail) {
          setTrail((prev) => [...prev.slice(-4), { id: Date.now(), x: pos.x, y: pos.y }]);
        }
        setPos({ x: nx, y: ny });
        setClicking(true);
        setTimeout(() => setClicking(false), 420);
      }}
      title="Click anywhere to preview cursor motion & ripple"
    >
      <div className="sd-cp-grid" aria-hidden="true" />
      <span className="sd-cp-hint">Click anywhere to test</span>
      {effectiveStyle.showTrail &&
        trail.map((pt, i) => (
          <span
            key={pt.id}
            className="sd-cp-trail"
            style={{
              left: `${pt.x}%`,
              top: `${pt.y}%`,
              opacity: (i + 1) * 0.14,
              background: colors.fill,
            }}
          />
        ))}
      <div
        className="sd-cp-cursor-wrap"
        style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
      >
        <VirtualCursorGlyph
          style={effectiveStyle}
          clicking={clicking}
          label="Click Export"
        />
      </div>
    </div>
  );
}
