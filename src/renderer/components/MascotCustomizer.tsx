import type { MascotConfig, MascotEyeStyle, MascotPaletteId } from '@shared/types';
import { Flame, Pause, Play, Zap } from 'lucide-react';
import { useState } from 'react';
import { FlameSkullCanvas, MASCOT_SWATCHES, resolveMascotPalette } from './FlameSkullCanvas';
import './mascot.css';

interface MascotCustomizerProps {
  config: MascotConfig;
  onChange: (patch: Partial<MascotConfig>, debounce?: boolean) => void;
  compact?: boolean;
}

export function MascotCustomizer({ config, onChange, compact = false }: MascotCustomizerProps) {
  const [flareNonce, setFlareNonce] = useState(0);
  const activePal = resolveMascotPalette(config);
  const badgeLabel = config.flameOff ? 'Core Only · Flame Off' : activePal.name;
  const badgeDot = config.flameOff
    ? '#ffffff'
    : config.palette === 'custom'
      ? `hsl(${Math.round(config.hue)} 90% 60%)`
      : (MASCOT_SWATCHES.find((s) => s.id === config.palette)?.accentHex ?? '#f43f5e');

  return (
    <div className={`mc-card ${compact ? 'compact' : ''}`}>
      <div className="mc-stage-wrap" role="region" aria-label="Interactive Flame Skull preview">
        <FlameSkullCanvas
          config={config}
          variant="stage"
          interactive
          flareNonce={flareNonce}
        />
        <div className="mc-stage-hud">
          <span className="mc-stage-badge">
            <span className="mc-stage-badge-dot" style={{ background: badgeDot }} />
            <span>{badgeLabel}</span>
          </span>
          <span>Move cursor · Click to flare</span>
        </div>
      </div>

      <div className="mc-panel">
        <div className="mc-row">
          <div className="mc-palette-group">
            <div className="mc-swatches" role="group" aria-label="Flame colors">
              {MASCOT_SWATCHES.map((sw) => {
                const isActive = !config.flameOff && config.palette === sw.id;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    title={sw.name}
                    aria-label={`Flame palette: ${sw.name}`}
                    className={`mc-swatch ${isActive ? 'active' : ''} ${config.flameOff ? 'dimmed' : ''}`}
                    style={{ background: sw.cssGradient }}
                    onClick={() =>
                      onChange({
                        palette: sw.id as MascotPaletteId,
                        hue: sw.hue,
                        flameOff: false,
                      })
                    }
                  />
                );
              })}
            </div>

            <label className="mc-hue-wrap" title="Custom flame hue">
              <span>Hue</span>
              <input
                type="range"
                className="mc-hue-slider"
                min={0}
                max={360}
                step={1}
                disabled={config.flameOff}
                value={Math.round(config.hue)}
                aria-label="Custom flame hue"
                onChange={(e) =>
                  onChange({ palette: 'custom', hue: Number(e.target.value), flameOff: false }, true)
                }
              />
            </label>
          </div>

          <div className="mc-actions">
            <button
              type="button"
              className="mc-btn"
              onClick={() => setFlareNonce((n) => n + 1)}
              title="Trigger flame flare"
            >
              <Zap size={12} strokeWidth={2} /> Flare
            </button>
            <button
              type="button"
              className="mc-btn"
              onClick={() => onChange({ paused: !config.paused })}
              title={config.paused ? 'Resume animation' : 'Pause animation'}
            >
              {config.paused ? <Play size={12} strokeWidth={2} /> : <Pause size={12} strokeWidth={2} />}
              <span>{config.paused ? 'Resume' : 'Pause'}</span>
            </button>
          </div>
        </div>

        <div className="mc-controls-grid">
          <label className="mc-field">
            <span className="mc-field-head">
              <span>Intensity</span>
              <strong>{config.flameOff ? 'Core low' : `${Math.round(config.intensity * 100)}%`}</strong>
            </span>
            <input
              type="range"
              min={0.4}
              max={1.6}
              step={0.05}
              disabled={config.flameOff}
              value={config.intensity}
              aria-label="Flame intensity"
              onChange={(e) => onChange({ intensity: Number(e.target.value) }, true)}
            />
          </label>

          <div className="mc-field">
            <span className="mc-field-head">
              <span>Eye Style</span>
            </span>
            <div className="mc-seg" role="tablist" aria-label="Mascot eye style">
              {(['oval', 'spikey'] as MascotEyeStyle[]).map((eye) => (
                <button
                  key={eye}
                  type="button"
                  role="tab"
                  aria-selected={config.eyeStyle === eye}
                  className={config.eyeStyle === eye ? 'active' : ''}
                  onClick={() => onChange({ eyeStyle: eye })}
                >
                  {eye === 'oval' ? 'Oval' : 'Spikey'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className={`mc-core-toggle ${config.flameOff ? 'active' : ''}`}
          role="switch"
          aria-checked={config.flameOff}
          tabIndex={0}
          onClick={() => onChange({ flameOff: !config.flameOff })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onChange({ flameOff: !config.flameOff });
            }
          }}
        >
          <div className="mc-core-copy">
            <strong>
              <Flame size={13} strokeWidth={1.9} />
              <span>Flame off — core only</span>
            </strong>
            <span>Lowers intensity and hides outer flames &amp; sparks, keeping only the crisp small white core flame.</span>
          </div>
          <span className={`mc-switch ${config.flameOff ? 'on' : ''}`} aria-hidden="true">
            <span className="mc-switch-thumb" />
          </span>
        </div>
      </div>
    </div>
  );
}
