import React, { useEffect, useMemo, useState } from 'react';

interface MarkdownTextProps {
  text: string;
  /** Enable smooth typewriter reveal when the text first mounts or changes. */
  typewriter?: boolean;
  /** Total maximum reveal duration in ms so long messages stay snappy. */
  maxRevealMs?: number;
  className?: string;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Renders safe inline Markdown (**bold**, *italic*, ~~strike~~, `code`, [label](https://...))
 * using pure React elements (no dangerouslySetInnerHTML).
 */
function renderInline(input: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const tokenRe =
    /(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > last) {
      out.push(input.slice(last, match.index));
    }
    const tok = match[0];
    const k = `${keyPrefix}-${idx++}`;
    if (tok.startsWith('**') || tok.startsWith('__')) {
      out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith('~~')) {
      out.push(<del key={k}>{tok.slice(2, -2)}</del>);
    } else if (tok.startsWith('`')) {
      out.push(
        <code key={k} className="sd-md-code">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('[')) {
      const m = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (m) {
        out.push(
          <a key={k} href={m[2]} target="_blank" rel="noreferrer noopener" className="sd-md-link">
            {m[1]}
          </a>,
        );
      } else {
        out.push(tok);
      }
    } else if (tok.startsWith('*') || tok.startsWith('_')) {
      out.push(<em key={k}>{tok.slice(1, -1)}</em>);
    } else {
      out.push(tok);
    }
    last = match.index + tok.length;
  }

  if (last < input.length) {
    out.push(input.slice(last));
  }
  return out;
}

/**
 * Dependency-free, XSS-safe Markdown renderer with optional smooth typewriter effect.
 */
export function MarkdownText({
  text,
  typewriter = false,
  maxRevealMs = 1800,
  className,
}: MarkdownTextProps) {
  const [visibleLen, setVisibleLen] = useState<number>(() =>
    typewriter && !prefersReducedMotion() ? 0 : text.length,
  );

  useEffect(() => {
    if (!typewriter || prefersReducedMotion() || text.length === 0) {
      setVisibleLen(text.length);
      return;
    }

    setVisibleLen(0);
    const total = text.length;
    // Adaptive chunk size keeps short replies crisp (~18ms/char) and caps long replies cleanly.
    const tickMs = 22;
    const totalTicks = Math.max(1, Math.min(Math.ceil(maxRevealMs / tickMs), Math.ceil(total / 1)));
    const charsPerTick = Math.max(1, Math.ceil(total / totalTicks));

    let cur = 0;
    const timer = window.setInterval(() => {
      cur = Math.min(total, cur + charsPerTick);
      setVisibleLen(cur);
      if (cur >= total) {
        window.clearInterval(timer);
      }
    }, tickMs);

    return () => window.clearInterval(timer);
  }, [text, typewriter, maxRevealMs]);

  const shownText = typewriter ? text.slice(0, visibleLen) : text;
  const typing = typewriter && visibleLen < text.length;

  const blocks = useMemo(() => {
    const lines = shownText.split(/\r?\n/);
    const elements: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const buf: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        elements.push(
          <pre key={`b-${key++}`} className="sd-md-pre">
            <code>{buf.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Headings
      const hm = line.match(/^(#{1,3})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        elements.push(
          <div key={`b-${key++}`} className={`sd-md-h sd-md-h${lvl}`}>
            {renderInline(hm[2], `h-${key}`)}
          </div>,
        );
        i++;
        continue;
      }

      // Unordered list
      if (/^\s*[-*•]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
          i++;
        }
        elements.push(
          <ul key={`b-${key++}`} className="sd-md-list">
            {items.map((it, li) => (
              <li key={li}>{renderInline(it, `ul-${key}-${li}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
          i++;
        }
        elements.push(
          <ol key={`b-${key++}`} className="sd-md-list ordered">
            {items.map((it, li) => (
              <li key={li}>{renderInline(it, `ol-${key}-${li}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Blank line spacer
      if (!line.trim()) {
        i++;
        continue;
      }

      // Paragraph line
      elements.push(
        <div key={`b-${key++}`} className="sd-md-p">
          {renderInline(line, `p-${key}`)}
        </div>,
      );
      i++;
    }

    return elements;
  }, [shownText]);

  return (
    <span className={`sd-md-root ${className ?? ''}`}>
      {blocks}
      {typing && <span className="sd-type-caret" aria-hidden="true" />}
    </span>
  );
}
