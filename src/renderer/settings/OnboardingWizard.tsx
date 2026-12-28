import {
  ACCENT_PRESETS,
  CURSOR_LOOK_PRESETS,
  DEFAULT_SETTINGS,
} from '@shared/defaults';
import type {
  AccentPreset,
  ActionSpeed,
  ConnectionTestResult,
  CursorLook,
  CursorShape,
  CursorSize,
  CursorStyle,
  PointerMode,
  ProviderProfile,
  ReplyMode,
  SessionMode,
  SpaceDiveSettings,
  ThemeMode,
} from '@shared/types';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { FlameSkullCanvas } from '../components/FlameSkullCanvas';
import { OpticalOrb } from '../components/OpticalOrb';
import { spaceDive } from '../lib/bridge';
import { CursorPreviewPad } from '../overlay/VirtualCursor';
import './onboarding.css';

interface OnboardingWizardProps {
  settings: SpaceDiveSettings;
  onUpdate: (patch: Partial<SpaceDiveSettings>) => Promise<void>;
  onComplete: () => Promise<void>;
}

const SHAPES: Array<{ id: CursorShape; label: string }> = [
  { id: 'skydive', label: 'Skydive' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'dot', label: 'Dot' },
  { id: 'crosshair', label: 'Crosshair' },
  { id: 'ring', label: 'Ring' },
];

const SIZES: Array<{ id: CursorSize; label: string }> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
  { id: 'xl', label: 'XL' },
];

const FEATURED_PROVIDER_IDS = [
  'openai-compat-default',
  'anthropic-default',
  'gemini-rest',
  'openrouter-default',
  'ollama-local',
  'lmstudio-local',
];

export function OnboardingWizard({
  settings,
  onUpdate,
  onComplete,
}: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | 'loading' | null>(null);

  const totalSteps = 4;
  const cursorStyle: CursorStyle = settings.cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!;
  const accentPreset: AccentPreset = settings.accentPreset ?? 'monochrome';
  const mascot = settings.mascot ?? DEFAULT_SETTINGS.mascot!;
  const emblem = settings.hudAppearance?.emblem ?? 'orb';

  const featuredProviders = FEATURED_PROVIDER_IDS.map((id) =>
    settings.providers.find((p) => p.id === id),
  ).filter((p): p is ProviderProfile => Boolean(p));

  const activeProvider =
    settings.providers.find((p) => p.id === settings.activeProviderId) ??
    featuredProviders[0] ??
    settings.providers[0];

  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(
    activeProvider.baseUrl.trim(),
  );

  const patchProvider = (patch: Partial<ProviderProfile>) => {
    const nextProviders = settings.providers.map((p) =>
      p.id === activeProvider.id ? { ...p, ...patch } : p,
    );
    setTestResult(null);
    void onUpdate({ providers: nextProviders });
  };

  const patchCursor = (patch: Partial<CursorStyle>) => {
    void onUpdate({ cursorStyle: { ...cursorStyle, ...patch } });
  };

  const handleTest = async () => {
    setTestResult('loading');
    const res = await spaceDive.testProvider(activeProvider);
    setTestResult(res);
    if (res.ok && res.detectedModels?.length && !activeProvider.model.trim()) {
      patchProvider({ model: res.detectedModels[0] });
    }
  };

  return (
    <div className="ob-shell">
      <div className="ob-card" role="dialog" aria-label="SpaceDive first-run setup">
        <header className="ob-head">
          <div className="ob-brand">
            <span style={{ width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} aria-hidden="true">
              {emblem === 'mascot' ? (
                <FlameSkullCanvas config={mascot} variant="avatar" />
              ) : (
                <OpticalOrb state="idle" size={20} />
              )}
            </span>
            <span>SpaceDive Setup</span>
          </div>
          <button
            type="button"
            className="ob-skip-btn"
            onClick={() => void onComplete()}
          >
            Skip setup
          </button>
        </header>

        <div className="ob-steps" aria-label={`Step ${step + 1} of ${totalSteps}`}>
          {['Look', 'AI Model', 'Behavior', 'Pointer'].map((label, i) => (
            <button
              key={label}
              type="button"
              className={`ob-step-pill ${i === step ? 'active' : i < step ? 'done' : ''}`}
              onClick={() => setStep(i)}
            >
              <span className="ob-step-num">{i < step ? <Check size={10} /> : i + 1}</span>
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="ob-body">
          {step === 0 && (
            <div className="ob-pane">
              <h1>Welcome to SpaceDive</h1>
              <p className="ob-sub">
                Pick how SpaceDive looks and behaves. You can adjust everything later via the gear
                icon on the floating bar or <kbd>Ctrl/⌘ + ,</kbd>.
              </p>

              <div className="ob-field">
                <span className="ob-label">Appearance</span>
                <div className="ob-seg-row cols-3">
                  {(
                    [
                      ['system', 'System Auto'],
                      ['dark', 'Graphite Dark'],
                      ['light', 'Warm Paper'],
                    ] as Array<[ThemeMode, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={settings.theme === val ? 'active' : ''}
                      onClick={() => void onUpdate({ theme: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-field">
                <span className="ob-label">Accent</span>
                <div className="ob-accent-row">
                  {ACCENT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`ob-accent-chip ${accentPreset === preset.id ? 'active' : ''}`}
                      onClick={() => void onUpdate({ accentPreset: preset.id })}
                    >
                      <span
                        className="ob-swatch"
                        style={{
                          background: settings.theme === 'light' ? preset.light : preset.dark,
                        }}
                      />
                      <span>{preset.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-field">
                <span className="ob-label">Default mode</span>
                <div className="ob-seg-row cols-2">
                  {(
                    [
                      ['act', 'Act', 'Controls mouse & keyboard to finish tasks'],
                      ['teach', 'Teach', 'Draws pointers & notes only — zero clicks'],
                    ] as Array<[SessionMode, string, string]>
                  ).map(([val, title, desc]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ob-choice-card ${settings.mode === val ? 'active' : ''}`}
                      onClick={() => void onUpdate({ mode: val })}
                    >
                      <strong>{title}</strong>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="ob-pane">
              <h1>Connect an AI Provider</h1>
              <p className="ob-sub">
                Choose any cloud API or local server (Ollama / LM Studio). Keys are saved locally
                with restricted permissions.
              </p>

              <div className="ob-provider-grid">
                {featuredProviders.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`ob-prov-btn ${activeProvider.id === p.id ? 'active' : ''}`}
                    onClick={() => {
                      setTestResult(null);
                      void onUpdate({ activeProviderId: p.id });
                    }}
                  >
                    <strong>{p.name.split(' (')[0]}</strong>
                    <span className="mono">{p.model || 'Local / pick model'}</span>
                  </button>
                ))}
              </div>

              <div className="ob-form">
                <label className="ob-input-group">
                  <span className="ob-label">Base URL</span>
                  <input
                    type="url"
                    className="mono"
                    value={activeProvider.baseUrl}
                    onChange={(e) => patchProvider({ baseUrl: e.target.value })}
                  />
                </label>

                <label className="ob-input-group">
                  <span className="ob-label">
                    API Key {isLocal && <em>(optional for localhost)</em>}
                  </span>
                  <div className="ob-key-row">
                    <input
                      type={showKey ? 'text' : 'password'}
                      className="mono"
                      placeholder={isLocal ? 'Not required for local models' : 'Paste API key…'}
                      value={activeProvider.apiKey}
                      onChange={(e) =>
                        patchProvider({ apiKey: e.target.value, apiKeyFromEnv: false })
                      }
                    />
                    <button
                      type="button"
                      className="ob-icon-btn"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>

                <div className="ob-row-2">
                  <label className="ob-input-group">
                    <span className="ob-label">Model</span>
                    <input
                      type="text"
                      className="mono"
                      value={activeProvider.model}
                      onChange={(e) => patchProvider({ model: e.target.value })}
                      placeholder="Model ID"
                    />
                  </label>
                  <div className="ob-test-col">
                    <button
                      type="button"
                      className="ob-btn ghost"
                      onClick={() => void handleTest()}
                      disabled={testResult === 'loading'}
                    >
                      <RefreshCw size={12} />
                      <span>{testResult === 'loading' ? 'Testing…' : 'Test connection'}</span>
                    </button>
                  </div>
                </div>

                {testResult && testResult !== 'loading' && (
                  <div className={`ob-test-msg ${testResult.ok ? 'ok' : 'err'}`}>
                    {testResult.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                    <span>{testResult.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="ob-pane">
              <h1>Replies, Speed &amp; Safety</h1>
              <p className="ob-sub">
                Start quietly in Text mode with confirmation prompts enabled, or switch to live
                voice anytime.
              </p>

              <div className="ob-field">
                <span className="ob-label">Reply mode</span>
                <div className="ob-seg-row cols-2">
                  {(
                    [
                      ['text', 'On-screen text', 'Silent HUD & optional floating notes'],
                      ['voice', 'Spoken voice', 'Native Realtime audio or OS TTS'],
                    ] as Array<[ReplyMode, string, string]>
                  ).map(([val, title, desc]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ob-choice-card ${settings.replyMode === val ? 'active' : ''}`}
                      onClick={() =>
                        void onUpdate({
                          replyMode: val,
                          autoSpeakReplies: val === 'voice',
                        })
                      }
                    >
                      <strong>{title}</strong>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-field">
                <span className="ob-label">Action speed</span>
                <div className="ob-seg-row cols-3">
                  {(
                    [
                      ['deliberate', 'Deliberate'],
                      ['balanced', 'Balanced'],
                      ['fast', 'Fast'],
                    ] as Array<[ActionSpeed, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={settings.actionSpeed === val ? 'active' : ''}
                      onClick={() => void onUpdate({ actionSpeed: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-toggles">
                <label className="ob-toggle">
                  <input
                    type="checkbox"
                    checked={settings.safety.confirmHighRisk}
                    onChange={(e) =>
                      void onUpdate({
                        safety: { ...settings.safety, confirmHighRisk: e.target.checked },
                      })
                    }
                  />
                  <span>Ask before destructive, send, payment, or export actions</span>
                </label>

                <label className="ob-toggle">
                  <input
                    type="checkbox"
                    checked={settings.dryRun}
                    onChange={(e) => void onUpdate({ dryRun: e.target.checked })}
                  />
                  <span>Start in dry-run mode (ghost simulated cursor, zero real clicks)</span>
                </label>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="ob-pane">
              <h1>Customize Virtual Pointer</h1>
              <p className="ob-sub">
                SpaceDive glides its own independent pointer on screen while leaving your physical
                mouse parked. Click inside the pad to test it live.
              </p>

              <CursorPreviewPad style={cursorStyle} compact />

              <div className="ob-field">
                <span className="ob-label">Pointer Independence</span>
                <div className="ob-seg-row cols-2">
                  {(
                    [
                      ['parked', 'Independent (Parked)', 'Your mouse stays where you left it'],
                      ['system', 'System Cursor', 'Moves your OS cursor directly'],
                    ] as Array<[PointerMode, string, string]>
                  ).map(([val, title, desc]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ob-choice-card ${(cursorStyle.pointerMode ?? 'parked') === val ? 'active' : ''}`}
                      onClick={() => patchCursor({ pointerMode: val })}
                    >
                      <strong>{title}</strong>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-field">
                <span className="ob-label">Shape</span>
                <div className="ob-seg-row cols-5">
                  {SHAPES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={cursorStyle.shape === s.id ? 'active' : ''}
                      onClick={() => patchCursor({ shape: s.id })}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-row-2">
                <div className="ob-field">
                  <span className="ob-label">Size</span>
                  <div className="ob-seg-row cols-4">
                    {SIZES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={cursorStyle.size === s.id ? 'active' : ''}
                        onClick={() => patchCursor({ size: s.id })}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ob-field">
                  <span className="ob-label">Look</span>
                  <div className="ob-look-row">
                    {CURSOR_LOOK_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.name}
                        aria-label={p.name}
                        className={`ob-look-dot ${cursorStyle.look === p.id ? 'active' : ''}`}
                        style={{ background: p.fill, borderColor: p.stroke }}
                        onClick={() => patchCursor({ look: p.id as CursorLook })}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="ob-check-row">
                <label className="ob-toggle sm">
                  <input
                    type="checkbox"
                    checked={cursorStyle.showLabel}
                    onChange={(e) => patchCursor({ showLabel: e.target.checked })}
                  />
                  <span>Label</span>
                </label>
                <label className="ob-toggle sm">
                  <input
                    type="checkbox"
                    checked={cursorStyle.showRipple}
                    onChange={(e) => patchCursor({ showRipple: e.target.checked })}
                  />
                  <span>Click ripple</span>
                </label>
                <label className="ob-toggle sm">
                  <input
                    type="checkbox"
                    checked={cursorStyle.showTrail}
                    onChange={(e) => patchCursor({ showTrail: e.target.checked })}
                  />
                  <span>Motion trail</span>
                </label>
              </div>
            </div>
          )}
        </div>

        <footer className="ob-foot">
          <button
            type="button"
            className="ob-btn ghost"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            <ArrowLeft size={13} /> Back
          </button>

          {step < totalSteps - 1 ? (
            <button
              type="button"
              className="ob-btn primary"
              onClick={() => setStep((s) => Math.min(totalSteps - 1, s + 1))}
            >
              Continue <ArrowRight size={13} />
            </button>
          ) : (
            <button
              type="button"
              className="ob-btn primary"
              onClick={() => void onComplete()}
            >
              Start using SpaceDive <Check size={13} />
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
