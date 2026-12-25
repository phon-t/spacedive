import {
  Download,
  Eye,
  EyeOff,
  Film,
  Layers,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import studioSample from '../assets/studio-sample.jpg';

export interface StudioState {
  exposure: number; // 70..140
  contrast: number; // 70..140
  saturation: number; // 50..160
  warmth: number; // 0..45
  maskEnabled: boolean;
  compareOriginal: boolean;
  selectedLayer: string;
  showExportModal: boolean;
  clips: Array<{ id: string; name: string; dur: string }>;
}

interface StudioSandboxProps {
  studio: StudioState;
  onChange: (patch: Partial<StudioState>) => void;
  onAskSpaceDive: (prompt: string) => void;
  onSpotlightTarget: (selector: string, label: string) => void;
}

export function StudioSandbox({
  studio,
  onChange,
  onAskSpaceDive,
  onSpotlightTarget,
}: StudioSandboxProps) {
  const [exportFormat, setExportFormat] = useState<'PNG' | 'TIFF' | 'WEBP'>('PNG');

  const filterCss = studio.compareOriginal
    ? 'none'
    : `brightness(${studio.exposure}%) contrast(${studio.contrast}%) saturate(${studio.saturation}%) sepia(${studio.warmth}%)`;

  return (
    <div className="stx-window">
      {/* Studio Titlebar */}
      <header className="stx-titlebar">
        <div className="stx-traffic">
          <span className="stx-dot r" />
          <span className="stx-dot y" />
          <span className="stx-dot g" />
        </div>
        <div className="stx-doc-title">
          <span className="stx-app-tag">Luma Studio</span>
          <span className="stx-sep">/</span>
          <span>coastal_pavilion_raw.dng</span>
        </div>
        <div className="stx-title-actions">
          <button
            type="button"
            className={`stx-tb-btn ${studio.compareOriginal ? 'active' : ''}`}
            onClick={() => onChange({ compareOriginal: !studio.compareOriginal })}
            title="Compare with original"
          >
            <SplitSquareHorizontal size={13} />
            <span>{studio.compareOriginal ? 'Original' : 'Compare'}</span>
          </button>
          <button
            type="button"
            id="stx-export-btn"
            className="stx-tb-btn primary"
            onClick={() => onAskSpaceDive('Export final coastal_pavilion_raw.png')}
          >
            <Download size={13} />
            <span>Export Final</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <div className="stx-body">
        {/* Left Layers Sidebar */}
        <aside className="stx-panel left">
          <div className="stx-panel-head">
            <Layers size={12} />
            <span>Layers</span>
            <button
              type="button"
              id="stx-mask-btn"
              className={`stx-mini-pill ${studio.maskEnabled ? 'active' : ''}`}
              onClick={() => {
                onChange({ maskEnabled: !studio.maskEnabled });
                if (!studio.maskEnabled) {
                  onSpotlightTarget('#stx-mask-btn', 'Layer Mask active');
                }
              }}
              title="Toggle non-destructive layer mask"
            >
              <Sparkles size={10} />
              <span>Mask</span>
            </button>
          </div>

          <div className="stx-layers">
            {[
              { id: 'grade', name: 'Golden Grade', kind: 'Adjustment' },
              { id: 'highlights', name: 'Glass Specular', kind: 'Luminance' },
              { id: 'photo', name: 'Coastal Pavilion', kind: 'RAW · 42MP' },
            ].map((layer) => (
              <button
                key={layer.id}
                type="button"
                className={`stx-layer-row ${studio.selectedLayer === layer.id ? 'active' : ''}`}
                onClick={() => onChange({ selectedLayer: layer.id })}
              >
                <span className="stx-layer-eye">
                  {layer.id === 'photo' || studio.selectedLayer === layer.id ? (
                    <Eye size={11} />
                  ) : (
                    <EyeOff size={11} />
                  )}
                </span>
                <span className="stx-layer-info">
                  <strong>{layer.name}</strong>
                  <small>{layer.kind}</small>
                </span>
              </button>
            ))}
          </div>

          {/* Right inside sidebar: live Color Grade Sliders */}
          <div className="stx-panel-head" style={{ marginTop: 14 }}>
            <SlidersHorizontal size={12} />
            <span>Color Grade</span>
            <button
              type="button"
              className="stx-icon-tiny"
              onClick={() =>
                onChange({ exposure: 100, contrast: 100, saturation: 100, warmth: 0, maskEnabled: false })
              }
              title="Reset adjustments"
            >
              <RotateCcw size={11} />
            </button>
          </div>

          <div className="stx-sliders" id="stx-grade-panel">
            <label className="stx-slider-row">
              <div>
                <span>Exposure</span>
                <span className="mono">{studio.exposure}%</span>
              </div>
              <input
                type="range"
                min={70}
                max={140}
                value={studio.exposure}
                onChange={(e) => onChange({ exposure: Number(e.target.value) })}
              />
            </label>
            <label className="stx-slider-row">
              <div>
                <span>Contrast</span>
                <span className="mono">{studio.contrast}%</span>
              </div>
              <input
                type="range"
                min={70}
                max={140}
                value={studio.contrast}
                onChange={(e) => onChange({ contrast: Number(e.target.value) })}
              />
            </label>
            <label className="stx-slider-row">
              <div>
                <span>Saturation</span>
                <span className="mono">{studio.saturation}%</span>
              </div>
              <input
                type="range"
                min={40}
                max={160}
                value={studio.saturation}
                onChange={(e) => onChange({ saturation: Number(e.target.value) })}
              />
            </label>
            <label className="stx-slider-row">
              <div>
                <span>Warmth</span>
                <span className="mono">+{studio.warmth}</span>
              </div>
              <input
                type="range"
                min={0}
                max={45}
                value={studio.warmth}
                onChange={(e) => onChange({ warmth: Number(e.target.value) })}
              />
            </label>
          </div>
        </aside>

        {/* Live Photo Canvas */}
        <div className="stx-stage">
          <div className="stx-canvas-frame">
            <img
              src={studioSample}
              alt="Minimalist coastal glass pavilion architectural sample photo"
              className="stx-photo"
              style={{ filter: filterCss }}
            />
            {studio.maskEnabled && <div className="stx-mask-vignette" />}
            <div className="stx-canvas-badge mono">
              {studio.compareOriginal ? 'ORIGINAL' : `${studio.exposure}% EXP · +${studio.warmth} WARM`}
              {studio.maskEnabled ? ' · MASK ON' : ''}
            </div>
          </div>

          {/* Bottom Timeline Strip */}
          <div className="stx-timeline">
            <div className="stx-tl-head">
              <span className="stx-tl-title">
                <Film size={12} /> Timeline ({studio.clips.length} clips)
              </span>
              <button
                type="button"
                id="stx-delete-btn"
                className="stx-danger-btn"
                onClick={() => onAskSpaceDive('Delete permanently selected timeline clip')}
              >
                <Trash2 size={11} />
                <span>Delete Clip</span>
              </button>
            </div>
            <div className="stx-clips">
              {studio.clips.map((c, idx) => (
                <div key={c.id} className={`stx-clip ${idx === 0 ? 'active' : ''}`}>
                  <strong>{c.name}</strong>
                  <span className="mono">{c.dur}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Export Modal (when approved) */}
      {studio.showExportModal && (
        <div className="stx-modal-backdrop" onClick={() => onChange({ showExportModal: false })}>
          <div className="stx-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Export Complete</h3>
            <p>
              Approved via SpaceDive Safety Gate. Ready to save{' '}
              <span className="mono">coastal_pavilion_raw.{exportFormat.toLowerCase()}</span>.
            </p>
            <div className="stx-format-row">
              {(['PNG', 'TIFF', 'WEBP'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  className={exportFormat === fmt ? 'active' : ''}
                  onClick={() => setExportFormat(fmt)}
                >
                  {fmt}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="stx-tb-btn primary"
              onClick={() => onChange({ showExportModal: false })}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
