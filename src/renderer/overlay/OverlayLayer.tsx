import { DEFAULT_SETTINGS } from '@shared/defaults';
import type { ActionCursorState, CursorStyle, OverlayAnnotation } from '@shared/types';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MarkdownText } from '../components/MarkdownText';
import { resolveCursorColors, VirtualCursorGlyph } from './VirtualCursor';

interface OverlayLayerProps {
  annotations: OverlayAnnotation[];
  cursor: ActionCursorState;
  cursorStyle?: CursorStyle;
  onDismiss: (id: string) => void;
  onHoverInteractive?: (interactive: boolean) => void;
}

export function OverlayLayer({
  annotations,
  cursor,
  cursorStyle,
  onDismiss,
  onHoverInteractive,
}: OverlayLayerProps) {
  const hoveredSetRef = useRef<Set<string>>(new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [trail, setTrail] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const activeCursorStyle = cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!;

  useEffect(() => {
    if (!cursor.visible || !activeCursorStyle.showTrail) {
      setTrail([]);
      return;
    }
    setTrail((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(last.x - cursor.x, last.y - cursor.y) < 0.015) return prev;
      return [...prev.slice(-5), { id: Date.now() + Math.random(), x: cursor.x, y: cursor.y }];
    });
  }, [cursor.visible, cursor.x, cursor.y, activeCursorStyle.showTrail]);

  // Sync interactive click-through whenever hovered annotation disappears or is cleared.
  useEffect(() => {
    const liveIds = new Set(annotations.map((a) => a.id));
    for (const id of Array.from(hoveredSetRef.current)) {
      if (!liveIds.has(id)) hoveredSetRef.current.delete(id);
    }
    if (hoveredSetRef.current.size === 0) {
      setHoveredId(null);
      onHoverInteractive?.(false);
    }
  }, [annotations, onHoverInteractive]);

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

  return (
    <div className="sd-overlay-root">
      <svg className="sd-overlay-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        <defs>
          <marker
            id="sd-arrow-head"
            markerWidth="9"
            markerHeight="9"
            refX="7"
            refY="3.5"
            orient="auto"
            markerUnits="strokeWidth"
          >
            <polygon points="0 0, 8 3.5, 0 7" fill="context-stroke" />
          </marker>
        </defs>

        {annotations.map((ann) => {
          const stroke = ann.color || '#f4f4f5';
          const sw = ann.strokeWidth || 3;

          if (ann.kind === 'rect' && ann.x2 !== undefined && ann.y2 !== undefined) {
            const x = Math.min(ann.x, ann.x2) * 1000;
            const y = Math.min(ann.y, ann.y2) * 1000;
            const w = Math.abs(ann.x2 - ann.x) * 1000;
            const h = Math.abs(ann.y2 - ann.y) * 1000;
            return (
              <rect
                key={ann.id}
                className="sd-ann-enter"
                x={x}
                y={y}
                width={w}
                height={h}
                rx="4"
                fill={stroke}
                fillOpacity="0.08"
                stroke={stroke}
                strokeWidth={sw}
                vectorEffect="non-scaling-stroke"
              />
            );
          }

          if (ann.kind === 'arrow' && ann.x2 !== undefined && ann.y2 !== undefined) {
            return (
              <line
                key={ann.id}
                className="sd-ann-enter"
                x1={ann.x * 1000}
                y1={ann.y * 1000}
                x2={ann.x2 * 1000}
                y2={ann.y2 * 1000}
                stroke={stroke}
                strokeWidth={sw}
                vectorEffect="non-scaling-stroke"
                markerEnd="url(#sd-arrow-head)"
              />
            );
          }

          if (ann.kind === 'path' && ann.points && ann.points.length > 1) {
            const d = ann.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * 1000} ${p.y * 1000}`)
              .join(' ');
            return (
              <path
                key={ann.id}
                className="sd-ann-enter"
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          }

          return null;
        })}
      </svg>

      {annotations.map((ann) => {
        const isHovered = hoveredId === ann.id;
        // Exact unclamped coordinates so pointers, circles, and spotlights match UI targets precisely.
        const left = `${Math.max(0, Math.min(100, ann.x * 100))}%`;
        const top = `${Math.max(0, Math.min(100, ann.y * 100))}%`;

        if (ann.kind === 'spotlight') {
          const diamVmin = Math.max(10, Math.min(54, (ann.radius ?? 0.075) * 200));
          const stroke = ann.color || '#f4f4f5';
          return (
            <div
              key={ann.id}
              className="sd-spotlight-wrap sd-ann-enter"
              style={{
                left,
                top,
                width: `${diamVmin}vmin`,
                height: `${diamVmin}vmin`,
                borderColor: stroke,
              }}
            >
              <span className="sd-spotlight-ring" style={{ borderColor: stroke }} />
              {ann.label && (
                <span
                  className="sd-circle-tag"
                  style={{ borderColor: stroke }}
                  onMouseEnter={() => handleEnter(ann.id)}
                  onMouseLeave={() => handleLeave(ann.id)}
                >
                  {ann.label}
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
              {!ann.label && (
                <button
                  type="button"
                  className="sd-dismiss-btn always-subtle"
                  onMouseEnter={() => handleEnter(ann.id)}
                  onMouseLeave={() => handleLeave(ann.id)}
                  onClick={() => onDismiss(ann.id)}
                  aria-label="Dismiss spotlight"
                >
                  <X size={11} strokeWidth={2.5} />
                </button>
              )}
            </div>
          );
        }

        if (ann.kind === 'circle') {
          const diamVmin = Math.max(7, Math.min(48, (ann.radius ?? 0.05) * 200));
          const stroke = ann.color || '#f4f4f5';
          return (
            <div
              key={ann.id}
              className="sd-circle-wrap sd-ann-enter"
              style={{
                left,
                top,
                width: `${diamVmin}vmin`,
                height: `${diamVmin}vmin`,
                borderColor: stroke,
                borderWidth: `${ann.strokeWidth || 3}px`,
                backgroundColor: `${stroke}16`,
              }}
            >
              <span
                className="sd-circle-tag"
                style={{ borderColor: stroke }}
                onMouseEnter={() => handleEnter(ann.id)}
                onMouseLeave={() => handleLeave(ann.id)}
              >
                {ann.label || 'Highlight'}
                <button
                  type="button"
                  className="sd-inline-x"
                  onClick={() => onDismiss(ann.id)}
                  aria-label={`Remove ${ann.label || 'circle'}`}
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              </span>
            </div>
          );
        }

        if (ann.kind === 'note') {
          const isSpeech = Boolean(ann.isSpeech);
          // Speech banners center horizontally near upper viewport; regular notes flip away from right/bottom edges.
          const tx = isSpeech ? '-50%' : ann.x > 0.72 ? '-100%' : '0%';
          const ty = isSpeech ? '0%' : ann.y > 0.78 ? '-100%' : '0%';
          const fontMap: Record<string, string> = {
            sans: "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Inter', system-ui, sans-serif)",
            serif: "Georgia, 'Times New Roman', ui-serif, serif",
            mono: "var(--font-mono, 'SF Mono', 'JetBrains Mono', ui-monospace, monospace)",
            handwriting: "'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
          };
          const weightMap: Record<string, number> = {
            normal: 400,
            medium: 500,
            semibold: 600,
            bold: 700,
          };
          const fontFamily =
            typeof ann.fontFamily === 'string' && ann.fontFamily in fontMap
              ? fontMap[ann.fontFamily]
              : typeof ann.fontFamily === 'string' && ann.fontFamily.trim()
                ? ann.fontFamily
                : undefined;
          const fontWeight =
            typeof ann.fontWeight === 'number'
              ? ann.fontWeight
              : typeof ann.fontWeight === 'string'
                ? (weightMap[ann.fontWeight] ?? 500)
                : undefined;

          return (
            <div
              key={ann.id}
              className={`sd-note sd-ann-enter ${isSpeech ? 'sd-speech-note' : ''}`}
              role={isSpeech ? 'status' : undefined}
              style={{
                left,
                top,
                transform: `translate(${tx}, ${ty})`,
                background: isSpeech ? (ann.background || '#ffffff') : (ann.background || '#ffffff'),
                color: isSpeech ? (ann.textColor || '#111827') : (ann.textColor || '#111827'),
                borderColor: isSpeech ? 'rgba(0, 0, 0, 0.14)' : 'rgba(0, 0, 0, 0.12)',
                fontSize: ann.fontSize ? `${ann.fontSize}px` : undefined,
                fontFamily,
                fontWeight,
                maxWidth: ann.maxWidth ? `${ann.maxWidth}px` : undefined,
                padding: ann.padding ? `${ann.padding}px ${Math.round(ann.padding * 1.3)}px` : undefined,
                opacity: ann.opacity,
              }}
              onMouseEnter={() => handleEnter(ann.id)}
              onMouseLeave={() => handleLeave(ann.id)}
            >
              <button
                type="button"
                className={`sd-dismiss-btn ${isHovered ? 'visible' : ''}`}
                onClick={() => onDismiss(ann.id)}
                aria-label="Dismiss note"
                title="Dismiss note"
              >
                <X size={11} strokeWidth={2.5} />
              </button>
              <MarkdownText text={ann.text ?? ''} typewriter={isSpeech || Boolean(ann.text && ann.text.length > 0)} className="sd-note-text" />
            </div>
          );
        }

        if (ann.kind === 'pointer') {
          return (
            <div
              key={ann.id}
              className="sd-pointer-beacon sd-ann-enter"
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
                <X size={11} strokeWidth={2.5} />
              </button>
            </div>
          );
        }

        // Rect, arrow, and freehand path all receive a clean dismiss tag so none get stranded.
        return (
          <div
            key={`${ann.id}_lbl`}
            className="sd-shape-anchor"
            style={{ left, top }}
            onMouseEnter={() => handleEnter(ann.id)}
            onMouseLeave={() => handleLeave(ann.id)}
          >
            <span className="sd-circle-tag static" style={{ borderColor: ann.color || '#f4f4f5' }}>
              {ann.label || ann.kind}
              <button
                type="button"
                className="sd-inline-x"
                onClick={() => onDismiss(ann.id)}
                aria-label={`Remove ${ann.label || ann.kind}`}
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </span>
          </div>
        );
      })}

      {cursor.visible &&
        activeCursorStyle.showTrail &&
        trail.map((pt, idx) => {
          const colors = resolveCursorColors(activeCursorStyle, cursor.mode, cursor.simulated);
          return (
            <span
              key={pt.id}
              className="sd-cursor-trail-dot"
              style={{
                left: `${pt.x * 100}%`,
                top: `${pt.y * 100}%`,
                opacity: ((idx + 1) / trail.length) * (cursor.simulated ? 0.22 : 0.36),
                background: colors.fill,
              }}
            />
          );
        })}

      {cursor.visible && (
        <div
          className="sd-ai-cursor"
          style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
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
