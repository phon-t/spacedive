import { DEFAULT_SETTINGS } from '@shared/defaults';
import type {
  ActionCursorState,
  ConfirmDecision,
  CursorStyle,
  OverlayAnnotation,
  PendingConfirmation,
} from '@shared/types';
import { Check, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MarkdownText } from '../components/MarkdownText';
import {
  buildArrowGeometry,
  BUILTIN_VECTOR_ICONS,
  pointsToSmoothSvgPath,
  scaleNormalizedSvgPath,
} from './ink-math';
import { resolveCursorColors, VirtualCursorGlyph } from './VirtualCursor';

interface OverlayLayerProps {
  annotations: OverlayAnnotation[];
  cursor: ActionCursorState;
  cursorStyle?: CursorStyle;
  showCanvasLabels?: boolean;
  pendingConfirmation?: PendingConfirmation;
  onResolveConfirmation?: (id: string, decision: ConfirmDecision) => void;
  onDismiss: (id: string) => void;
  onHoverInteractive?: (interactive: boolean) => void;
}

const FONT_MAP: Record<string, string> = {
  sans: "var(--font-sans, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui, sans-serif)",
  serif: "Georgia, 'Times New Roman', ui-serif, serif",
  mono: "var(--font-mono, 'SF Mono', 'JetBrains Mono', ui-monospace, monospace)",
  handwriting: "'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
};

const WEIGHT_MAP: Record<string, number> = {
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
};

export function OverlayLayer({
  annotations,
  cursor,
  cursorStyle,
  showCanvasLabels = false,
  pendingConfirmation,
  onResolveConfirmation,
  onDismiss,
  onHoverInteractive,
}: OverlayLayerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [vp, setVp] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1440,
    h: typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 900,
  }));
  const hoveredSetRef = useRef<Set<string>>(new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [trail, setTrail] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const activeCursorStyle = cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!;

  // Client-side exact expiry clock so expired notes/marks always disappear on time.
  useEffect(() => {
    const now = Date.now();
    setNowMs(now);
    const nextExpiry = annotations.reduce<number | null>((soonest, a) => {
      if (!a.expiresAt) return soonest;
      if (a.expiresAt <= now) return soonest;
      return soonest === null ? a.expiresAt : Math.min(soonest, a.expiresAt);
    }, null);
    if (nextExpiry === null) return;
    const delay = Math.max(50, nextExpiry - now + 40);
    const timer = window.setTimeout(() => setNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [annotations, nowMs]);

  const visibleAnnotations = annotations.filter((a) => !a.expiresAt || a.expiresAt > nowMs);

  // Track exact 1:1 pixel dimensions so SVG circles, arrows, and Bezier ink strokes never stretch.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setVp((prev) =>
          Math.abs(prev.w - r.width) > 1 || Math.abs(prev.h - r.height) > 1
            ? { w: Math.round(r.width), h: Math.round(r.height) }
            : prev,
        );
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!cursor.visible || !activeCursorStyle.showTrail) {
      setTrail([]);
      return;
    }
    setTrail((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(last.x - cursor.x, last.y - cursor.y) < 0.012) return prev;
      return [...prev.slice(-6), { id: Date.now() + Math.random(), x: cursor.x, y: cursor.y }];
    });
  }, [cursor.visible, cursor.x, cursor.y, activeCursorStyle.showTrail]);

  // Sync interactive click-through whenever hovered annotation or confirmation disappears.
  useEffect(() => {
    const liveIds = new Set(visibleAnnotations.map((a) => a.id));
    if (pendingConfirmation) liveIds.add(`confirm_${pendingConfirmation.id}`);
    for (const id of Array.from(hoveredSetRef.current)) {
      if (!liveIds.has(id)) hoveredSetRef.current.delete(id);
    }
    if (hoveredSetRef.current.size === 0) {
      setHoveredId(null);
      onHoverInteractive?.(false);
    }
  }, [visibleAnnotations, pendingConfirmation, onHoverInteractive]);

  const handleEnter = (id: string) => {
    hoveredSetRef.current.add(id);
    setHoveredId(id);
    onHoverInteractive?.(true);
  };

  const handleLeave = (id: string) => {
    hoveredSetRef.current.delete(id);
    if (hoveredSetRef.current.size === 0) {
      setHoveredId(null);
      onHoverInteractive?.(false);
    }
  };

  const minDim = Math.min(vp.w, vp.h);
  const cursorPxX = Math.round(cursor.x * vp.w);
  const cursorPxY = Math.round(cursor.y * vp.h);
  const cursorGlideMs =
    typeof cursor.glideMs === 'number' && Number.isFinite(cursor.glideMs) ? cursor.glideMs : 75;
  const cursorColors = resolveCursorColors(activeCursorStyle, cursor.mode, cursor.simulated);

  return (
    <div ref={rootRef} className="sd-overlay-root">
      {/* Pixel-True 1:1 Skydive Glass & Ink Vector Canvas */}
      <svg
        className="sd-overlay-svg"
        width={vp.w}
        height={vp.h}
        viewBox={`0 0 ${vp.w} ${vp.h}`}
      >
        <defs>
          <filter id="sd-ink-shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#000000" floodOpacity="0.38" />
          </filter>
        </defs>

        {/* Smooth Drag Trajectory Vector Line */}
        {cursor.visible &&
          cursor.dragging &&
          cursor.dragFromX !== undefined &&
          cursor.dragFromY !== undefined && (
            <g className="sd-drag-vector" filter="url(#sd-ink-shadow)">
              <line
                x1={cursor.dragFromX * vp.w}
                y1={cursor.dragFromY * vp.h}
                x2={cursor.x * vp.w}
                y2={cursor.y * vp.h}
                stroke={cursorColors.stroke}
                strokeWidth="2"
                strokeDasharray="5 5"
                strokeLinecap="round"
                opacity="0.72"
              />
              <circle
                cx={cursor.dragFromX * vp.w}
                cy={cursor.dragFromY * vp.h}
                r="4.5"
                fill={cursorColors.fill}
                stroke={cursorColors.stroke}
                strokeWidth="1.5"
              />
            </g>
          )}

        {visibleAnnotations.map((ann) => {
          const stroke = ann.color || '#f4f4f5';
          const sw = ann.strokeWidth || 2.5;
          const dash = ann.dashed ? `${Math.max(5, sw * 2.5)} ${Math.max(4, sw * 2)}` : undefined;
          const fillColor = ann.fill ?? stroke;
          const fillOp = ann.fill ? (ann.fillOpacity ?? 0.14) : (ann.fillOpacity ?? 0);

          if (ann.kind === 'circle') {
            const cx = ann.x * vp.w;
            const cy = ann.y * vp.h;
            const r = Math.max(14, (ann.radius ?? 0.045) * minDim);
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill={fillColor}
                  fillOpacity={ann.fill ? fillOp : 0.08}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  strokeLinecap="round"
                />
              </g>
            );
          }

          if (ann.kind === 'ellipse') {
            const cx = ann.x * vp.w;
            const cy = ann.y * vp.h;
            const rx = Math.max(10, (ann.rx ?? ann.radius ?? 0.05) * vp.w);
            const ry = Math.max(10, (ann.ry ?? ann.radius ?? 0.04) * vp.h);
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={fillColor}
                  fillOpacity={ann.fill ? fillOp : 0.08}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                />
              </g>
            );
          }

          if (ann.kind === 'rect' && ann.x2 !== undefined && ann.y2 !== undefined) {
            const x = Math.min(ann.x, ann.x2) * vp.w;
            const y = Math.min(ann.y, ann.y2) * vp.h;
            const w = Math.max(4, Math.abs(ann.x2 - ann.x) * vp.w);
            const h = Math.max(4, Math.abs(ann.y2 - ann.y) * vp.h);
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx="10"
                  fill={fillColor}
                  fillOpacity={ann.fill ? fillOp : 0.08}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                />
              </g>
            );
          }

          if (ann.kind === 'line' && ann.x2 !== undefined && ann.y2 !== undefined) {
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <line
                  x1={ann.x * vp.w}
                  y1={ann.y * vp.h}
                  x2={ann.x2 * vp.w}
                  y2={ann.y2 * vp.h}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeDasharray={dash}
                />
              </g>
            );
          }

          if (ann.kind === 'arrow' && ann.x2 !== undefined && ann.y2 !== undefined) {
            const geom = buildArrowGeometry(
              ann.x,
              ann.y,
              ann.x2,
              ann.y2,
              vp.w,
              vp.h,
              sw,
              ann.curved !== false,
            );
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <path
                  d={geom.shaftD}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={dash}
                />
                <polygon points={geom.headPoints} fill={stroke} />
              </g>
            );
          }

          if (ann.kind === 'path' && ann.points && ann.points.length > 1) {
            const d = pointsToSmoothSvgPath(ann.points, vp.w, vp.h, {
              smooth: ann.smooth !== false,
              closed: Boolean(ann.closed),
            });
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <path
                  d={d}
                  fill={ann.fill ? ann.fill : 'none'}
                  fillOpacity={ann.fill ? (ann.fillOpacity ?? 0.16) : 0}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={dash}
                />
              </g>
            );
          }

          if (ann.kind === 'svg_path' && ann.svgPath) {
            const scaled = scaleNormalizedSvgPath(ann.svgPath, vp.w, vp.h);
            if (!scaled) return null;
            return (
              <g key={ann.id} className="sd-svg-enter" filter="url(#sd-ink-shadow)">
                <path
                  d={scaled}
                  fill={ann.fill ? ann.fill : 'none'}
                  fillOpacity={ann.fill ? (ann.fillOpacity ?? 0.16) : 0}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={dash}
                />
              </g>
            );
          }

          return null;
        })}
      </svg>

      {/* Glassmorphic Labels, Scorecards, Spotlights, Vector Icons, Notes & Explicit Callouts */}
      {visibleAnnotations.map((ann) => {
        const isHovered = hoveredId === ann.id;
        const left = `${Math.max(0, Math.min(100, ann.x * 100))}%`;
        const top = `${Math.max(0, Math.min(100, ann.y * 100))}%`;

        if (ann.kind === 'spotlight') {
          const diamPx = Math.max(76, Math.min(minDim * 0.56, (ann.radius ?? 0.075) * 2 * minDim));
          const stroke = ann.color || '#f4f4f5';
          return (
            <div
              key={ann.id}
              className="sd-spotlight-wrap"
              style={{
                left,
                top,
                width: `${Math.round(diamPx)}px`,
                height: `${Math.round(diamPx)}px`,
                borderColor: stroke,
              }}
            >
              <span className="sd-spotlight-ring" style={{ borderColor: stroke }} />
              {ann.label && (
                <span
                  className="sd-glass-tag"
                  onMouseEnter={() => handleEnter(ann.id)}
                  onMouseLeave={() => handleLeave(ann.id)}
                >
                  <span className="sd-glass-tag-dot" style={{ background: stroke }} />
                  <span>{ann.label}</span>
                  <button
                    type="button"
                    className="sd-inline-x"
                    onClick={() => onDismiss(ann.id)}
                    aria-label={`Dismiss spotlight ${ann.label}`}
                  >
                    <X size={10} strokeWidth={2.5} />
                  </button>
                </span>
              )}
            </div>
          );
        }

        if (ann.kind === 'icon' && ann.iconName) {
          const spec = BUILTIN_VECTOR_ICONS[ann.iconName] ?? BUILTIN_VECTOR_ICONS.spark;
          const sizePx = Math.max(44, Math.min(220, Math.round((ann.radius ?? 0.075) * 2 * minDim)));
          const stroke = ann.color || '#ffffff';
          return (
            <div
              key={ann.id}
              className="sd-icon-sticker"
              style={{ left, top }}
              onMouseEnter={() => handleEnter(ann.id)}
              onMouseLeave={() => handleLeave(ann.id)}
            >
              <div className="sd-icon-sticker-glass" style={{ width: sizePx, height: sizePx }}>
                <svg
                  width={Math.round(sizePx * 0.72)}
                  height={Math.round(sizePx * 0.72)}
                  viewBox={spec.viewBox}
                  fill="none"
                >
                  {spec.paths.map((d, idx) => (
                    <path
                      key={idx}
                      d={d}
                      stroke={stroke}
                      strokeWidth={Math.max(2.6, ann.strokeWidth ?? 3.2)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ))}
                </svg>
              </div>
              {ann.label && <span className="sd-icon-sticker-label">{ann.label}</span>}
              <button
                type="button"
                className={`sd-dismiss-btn ${isHovered ? 'visible' : ''}`}
                onClick={() => onDismiss(ann.id)}
                aria-label={`Dismiss ${ann.iconName}`}
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
          );
        }

        if (ann.kind === 'badge') {
          const accent = ann.color || '#22c55e';
          return (
            <div
              key={ann.id}
              className="sd-glass-badge"
              style={{
                left,
                top,
                background: ann.background || undefined,
                color: ann.textColor || undefined,
                fontSize: ann.fontSize ? `${ann.fontSize}px` : undefined,
              }}
              onMouseEnter={() => handleEnter(ann.id)}
              onMouseLeave={() => handleLeave(ann.id)}
            >
              <span className="sd-badge-dot" style={{ background: accent }} />
              <div className="sd-badge-copy">
                <span className="sd-badge-title">{ann.text || ann.label || 'Label'}</span>
                {ann.badgeSubtitle && <span className="sd-badge-sub">{ann.badgeSubtitle}</span>}
              </div>
              {ann.badgeValue !== undefined && (
                <span className="sd-badge-val tabular" style={{ borderColor: `${accent}44` }}>
                  {ann.badgeValue}
                </span>
              )}
              <button
                type="button"
                className={`sd-dismiss-btn ${isHovered ? 'visible' : ''}`}
                onClick={() => onDismiss(ann.id)}
                aria-label="Dismiss badge"
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
          );
        }

        if (ann.kind === 'note') {
          const isSpeech = Boolean(ann.isSpeech);
          const tx = isSpeech ? '-50%' : ann.x > 0.72 ? '-100%' : '0%';
          const ty = isSpeech ? '0%' : ann.y > 0.78 ? '-100%' : '0%';
          const fontFamily =
            typeof ann.fontFamily === 'string' && ann.fontFamily in FONT_MAP
              ? FONT_MAP[ann.fontFamily]
              : typeof ann.fontFamily === 'string' && ann.fontFamily.trim()
                ? ann.fontFamily
                : undefined;
          const fontWeight =
            typeof ann.fontWeight === 'number'
              ? ann.fontWeight
              : typeof ann.fontWeight === 'string'
                ? (WEIGHT_MAP[ann.fontWeight] ?? 500)
                : undefined;

          return (
            <div
              key={ann.id}
              className={`sd-note ${isSpeech ? 'sd-speech-note' : ''}`}
              role={isSpeech ? 'status' : undefined}
              style={{
                left,
                top,
                transform: `translate(${tx}, ${ty})`,
                background: ann.background || '#ffffff',
                color: ann.textColor || '#111827',
                borderColor: isSpeech ? 'rgba(0, 0, 0, 0.12)' : 'rgba(0, 0, 0, 0.1)',
                fontSize: ann.fontSize ? `${ann.fontSize}px` : undefined,
                fontFamily,
                fontWeight,
                textAlign: ann.align,
                maxWidth: ann.maxWidth ? `${ann.maxWidth}px` : undefined,
                padding: ann.padding ? `${ann.padding}px ${Math.round(ann.padding * 1.35)}px` : undefined,
                opacity: ann.opacity,
              }}
              onMouseEnter={() => { if (!isSpeech) handleEnter(ann.id); }}
              onMouseLeave={() => { if (!isSpeech) handleLeave(ann.id); }}
            >
              {!isSpeech && (
                <button
                  type="button"
                  className={`sd-dismiss-btn always-visible ${isHovered ? 'visible' : ''}`}
                  onClick={() => onDismiss(ann.id)}
                  aria-label="Dismiss note"
                  title="Dismiss note"
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              )}
              <MarkdownText
                text={ann.text ?? ''}
                typewriter={isSpeech}
                className="sd-note-text"
              />
            </div>
          );
        }

        if (ann.kind === 'pointer') {
          return (
            <div
              key={ann.id}
              className="sd-pointer-beacon"
              style={{ left, top, color: ann.color || '#f4f4f5' }}
              onMouseEnter={() => handleEnter(ann.id)}
              onMouseLeave={() => handleLeave(ann.id)}
            >
              <span className="sd-pointer-ring" />
              <span className="sd-pointer-dot" />
              {ann.label && <span className="sd-pointer-label">{ann.label}</span>}
              <button
                type="button"
                className={`sd-dismiss-btn ${isHovered ? 'visible' : ''}`}
                onClick={() => onDismiss(ann.id)}
                aria-label="Dismiss pointer"
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
          );
        }

        // Only render a floating callout chip for vector shapes when labels are enabled
        // (draw_canvas portraits set showLabel=false by default so labels never cover faces!).
        if (ann.label && (ann.showLabel !== false || showCanvasLabels)) {
          const anchorX =
            ann.kind === 'circle' || ann.kind === 'ellipse'
              ? ann.x * vp.w
              : ann.x2 !== undefined
                ? ((ann.x + ann.x2) / 2) * vp.w
                : ann.x * vp.w;
          const anchorY =
            ann.kind === 'circle'
              ? Math.max(24, ann.y * vp.h - Math.max(14, (ann.radius ?? 0.045) * minDim) - 18)
              : ann.kind === 'rect' && ann.y2 !== undefined
                ? Math.max(24, Math.min(ann.y, ann.y2) * vp.h - 18)
                : Math.max(24, ann.y * vp.h - 18);

          return (
            <div
              key={`${ann.id}_lbl`}
              className="sd-shape-anchor"
              style={{
                transform: `translate3d(${Math.round(anchorX)}px, ${Math.round(anchorY)}px, 0) translate(-50%, -100%)`,
              }}
              onMouseEnter={() => handleEnter(ann.id)}
              onMouseLeave={() => handleLeave(ann.id)}
            >
              <span className="sd-glass-tag">
                <span className="sd-glass-tag-dot" style={{ background: ann.color || '#f4f4f5' }} />
                <span>{ann.label}</span>
                <button
                  type="button"
                  className="sd-inline-x"
                  onClick={() => onDismiss(ann.id)}
                  aria-label={`Remove ${ann.label}`}
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              </span>
            </div>
          );
        }

        return null;
      })}

      {/* Skydive-Style Anchored Review Confirmation Pill Directly Over Target (X, Y) */}
      {pendingConfirmation &&
        pendingConfirmation.x !== undefined &&
        pendingConfirmation.y !== undefined &&
        onResolveConfirmation && (
          <div
            className="sd-anchored-confirm"
            style={{
              transform: `translate3d(${Math.round(pendingConfirmation.x * vp.w)}px, ${Math.round(pendingConfirmation.y * vp.h)}px, 0)`,
            }}
            onMouseEnter={() => handleEnter(`confirm_${pendingConfirmation.id}`)}
            onMouseLeave={() => handleLeave(`confirm_${pendingConfirmation.id}`)}
          >
            <span className="sd-confirm-target-ring" aria-hidden="true" />
            <div
              className={`sd-confirm-popover ${pendingConfirmation.x > 0.68 ? 'flip-x' : ''} ${pendingConfirmation.y > 0.72 ? 'flip-y' : ''}`}
              role="alertdialog"
              aria-label="Action review pending"
            >
              <div className="sd-confirm-pop-head">
                <ShieldAlert size={13} strokeWidth={2} className="sd-confirm-pop-icon" />
                <span className="sd-confirm-pop-title">{pendingConfirmation.summary}</span>
              </div>
              <div className="sd-confirm-pop-foot">
                <span className="sd-confirm-pop-hint">Say/type &ldquo;allow&rdquo;, &ldquo;allow task&rdquo;, or &ldquo;deny&rdquo;</span>
                <div className="sd-confirm-pop-btns">
                  <button
                    type="button"
                    className="sd-pop-allow"
                    onClick={() => onResolveConfirmation(pendingConfirmation.id, 'approve')}
                  >
                    <Check size={11} strokeWidth={2.5} />
                    <span>Allow</span>
                  </button>
                  {pendingConfirmation.risk.category && (
                    <button
                      type="button"
                      className="sd-pop-deny"
                      onClick={() => onResolveConfirmation(pendingConfirmation.id, 'approve_session')}
                      title="Allow this category for the rest of this task"
                    >
                      Allow task
                    </button>
                  )}
                  <button
                    type="button"
                    className="sd-pop-deny"
                    onClick={() => onResolveConfirmation(pendingConfirmation.id, 'deny')}
                  >
                    Deny
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* Subtle Motion Trail for Dedicated Virtual Agent Cursor */}
      {cursor.visible &&
        activeCursorStyle.showTrail &&
        trail.map((pt, idx) => (
          <span
            key={pt.id}
            className="sd-cursor-trail-dot"
            style={{
              transform: `translate3d(${Math.round(pt.x * vp.w)}px, ${Math.round(pt.y * vp.h)}px, 0) translate(-50%, -50%)`,
              opacity: ((idx + 1) / trail.length) * (cursor.simulated ? 0.16 : 0.28),
              background: cursorColors.fill,
            }}
          />
        ))}

      {/* GPU-Accelerated Independent Virtual Agent Cursor */}
      {cursor.visible && (
        <div
          className={`sd-ai-cursor ${cursor.clicking ? 'clicking' : ''} ${cursor.simulated ? 'simulated' : ''}`}
          style={{
            transform: `translate3d(${cursorPxX}px, ${cursorPxY}px, 0)`,
            transitionDuration: `${cursorGlideMs}ms`,
          }}
        >
          <VirtualCursorGlyph
            style={activeCursorStyle}
            mode={cursor.mode}
            simulated={cursor.simulated}
            clicking={cursor.clicking}
            label={cursor.label}
          />
        </div>
      )}
    </div>
  );
}
