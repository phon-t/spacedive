import { BUILTIN_MACROS } from '@shared/macros';
import {
  ACTION_SPEED_PROFILES,
  MODEL_SPEED_PROFILES,
  NOTE_COLOR_PRESETS,
} from '@shared/defaults';
import { extractAskBeforePhrases } from '@shared/safety';
import type {
  ActionSpeed,
  ConnectionTestResult,
  DisplayInfo,
  MemoryItem,
  ModelSpeed,
  PermissionStatus,
  ProviderKind,
  ProviderProfile,
  SpaceDiveSettings,
} from '@shared/types';
import {
  Brain,
  CheckCircle2,
  Gauge,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { spaceDive } from '../lib/bridge';

type TabId = 'providers' | 'workflows' | 'speed' | 'safety' | 'instructions' | 'privacy';

export function SettingsApp() {
  const [tab, setTab] = useState<TabId>('providers');
  const [settings, setSettings] = useState<SpaceDiveSettings | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [testState, setTestState] = useState<Record<string, ConnectionTestResult | 'loading'>>({});
  const [memory, setMemory] = useState<MemoryItem[]>([]);
  const [newMemory, setNewMemory] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [savedToast, setSavedToast] = useState('');

  useEffect(() => {
    void spaceDive.getSettings().then((s) => {
      setSettings(s);
      setSelectedProviderId(s.activeProviderId);
      document.documentElement.setAttribute('data-theme', s.theme);
    });
    void spaceDive.getSnapshot().then((snap) => setMemory(snap.memory));
    void spaceDive.getPermissions().then(setPermissions);
    void spaceDive.listDisplays().then(setDisplays);
  }, []);

  if (!settings) return null;

  const flashSaved = (msg = 'Saved') => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast(''), 1400);
  };

  const commit = async (patch: Partial<SpaceDiveSettings>, msg?: string) => {
    const next = await spaceDive.updateSettings(patch);
    setSettings(next);
    document.documentElement.setAttribute('data-theme', next.theme);
    if (msg !== '') flashSaved(msg);
  };

  const selectedProvider =
    settings.providers.find((p) => p.id === selectedProviderId) ?? settings.providers[0];

  const updateProvider = async (id: string, patch: Partial<ProviderProfile>) => {
    const providers = settings.providers.map((p) => (p.id === id ? { ...p, ...patch } : p));
    await commit({ providers }, 'Updated provider');
  };

  const addCustomProvider = async () => {
    const id = `custom_${Date.now()}`;
    const next: ProviderProfile = {
      id,
      name: 'Custom API Model',
      kind: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
      supportsVision: true,
      supportsRealtimeVoice: false,
    };
    await commit({ providers: [...settings.providers, next] }, 'Added provider');
    setSelectedProviderId(id);
  };

  const deleteProvider = async (id: string) => {
    if (settings.providers.length <= 1) return;
    const remaining = settings.providers.filter((p) => p.id !== id);
    const activeProviderId =
      settings.activeProviderId === id ? remaining[0].id : settings.activeProviderId;
    await commit({ providers: remaining, activeProviderId }, 'Removed provider');
    setSelectedProviderId(activeProviderId);
  };

  const handleTest = async (profile: ProviderProfile) => {
    setTestState((prev) => ({ ...prev, [profile.id]: 'loading' }));
    const res = await spaceDive.testProvider(profile);
    setTestState((prev) => ({ ...prev, [profile.id]: res }));
  };

  const extractedRules = extractAskBeforePhrases(settings.customInstructions);

  const navItems: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: 'providers', label: 'Providers & APIs', icon: <KeyRound size={15} /> },
    { id: 'workflows', label: 'Workflows & Macros', icon: <Sparkles size={15} /> },
    { id: 'speed', label: 'Speed & Overlay', icon: <Gauge size={15} /> },
    { id: 'safety', label: 'Safety & Hotkeys', icon: <Shield size={15} /> },
    { id: 'instructions', label: 'Instructions & Memory', icon: <Brain size={15} /> },
    { id: 'privacy', label: 'System & Privacy', icon: <Lock size={15} /> },
  ];

  return (
    <div className="st-layout">
      <aside className="st-sidebar">
        <div className="st-brand">
          <div className="st-brand-mark" />
          <div>
            <div className="st-brand-title">SpaceDive</div>
            <div className="st-brand-sub">Open Computer-Use Agent</div>
          </div>
        </div>

        <nav className="st-nav" aria-label="Settings sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`st-nav-btn ${tab === item.id ? 'active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="st-sidebar-foot">
          <span className="st-license-badge">MIT Open Source</span>
          {savedToast && <span className="st-toast">{savedToast}</span>}
        </div>
      </aside>

      <main className="st-main">
        {/* PROVIDERS TAB */}
        {tab === 'providers' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Providers &amp; Model APIs</h1>
                <p>
                  Connect any cloud or local model — OpenAI, Gemini Live, Anthropic, OpenRouter,
                  Ollama, LM Studio, vLLM, or any OpenAI-compatible HTTP endpoint.
                </p>
              </div>
              <button type="button" className="st-btn accent" onClick={() => void addCustomProvider()}>
                <Plus size={14} /> Add Custom API
              </button>
            </header>

            <div className="st-provider-grid">
              <div className="st-provider-list">
                {settings.providers.map((p) => {
                  const isActive = settings.activeProviderId === p.id;
                  const isSelected = selectedProvider.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`st-provider-row ${isSelected ? 'selected' : ''}`}
                      onClick={() => setSelectedProviderId(p.id)}
                    >
                      <div className="st-provider-row-top">
                        <span className="st-provider-name">{p.name}</span>
                        {isActive && <span className="st-active-dot">Active</span>}
                      </div>
                      <span className="st-provider-meta mono">{p.model}</span>
                    </button>
                  );
                })}
              </div>

              <div className="st-provider-editor">
                <div className="st-editor-head">
                  <h2>{selectedProvider.name}</h2>
                  <div className="st-editor-actions">
                    {settings.activeProviderId !== selectedProvider.id && (
                      <button
                        type="button"
                        className="st-btn accent"
                        onClick={() =>
                          void commit({ activeProviderId: selectedProvider.id }, 'Active model switched')
                        }
                      >
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      className="st-btn ghost"
                      onClick={() => void handleTest(selectedProvider)}
                    >
                      <RefreshCw size={13} /> Test
                    </button>
                    {settings.providers.length > 1 && (
                      <button
                        type="button"
                        className="st-btn ghost danger"
                        onClick={() => void deleteProvider(selectedProvider.id)}
                        title="Delete provider"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {testState[selectedProvider.id] && (
                  <div
                    className={`st-test-banner ${
                      testState[selectedProvider.id] === 'loading'
                        ? 'loading'
                        : (testState[selectedProvider.id] as ConnectionTestResult).ok
                          ? 'ok'
                          : 'err'
                    }`}
                  >
                    {testState[selectedProvider.id] === 'loading' ? (
                      'Testing connection…'
                    ) : (testState[selectedProvider.id] as ConnectionTestResult).ok ? (
                      <>
                        <CheckCircle2 size={14} />
                        <span>
                          {(testState[selectedProvider.id] as ConnectionTestResult).message} (
                          {(testState[selectedProvider.id] as ConnectionTestResult).latencyMs}ms)
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle size={14} />
                        <span>
                          {(testState[selectedProvider.id] as ConnectionTestResult).message}
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div className="st-form-grid">
                  <label className="st-field">
                    <span>Display Name</span>
                    <input
                      type="text"
                      value={selectedProvider.name}
                      onChange={(e) => void updateProvider(selectedProvider.id, { name: e.target.value })}
                    />
                  </label>

                  <label className="st-field">
                    <span>Protocol</span>
                    <select
                      value={selectedProvider.kind}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, {
                          kind: e.target.value as ProviderKind,
                          supportsRealtimeVoice:
                            e.target.value === 'openai-realtime' || e.target.value === 'gemini-live',
                        })
                      }
                    >
                      <option value="openai-compatible">OpenAI-Compatible (REST)</option>
                      <option value="openai-realtime">OpenAI Realtime (Live WS)</option>
                      <option value="gemini-live">Google Gemini Live (WS)</option>
                      <option value="gemini">Google Gemini (REST)</option>
                      <option value="anthropic">Anthropic Messages API</option>
                    </select>
                  </label>

                  <label className="st-field span-2">
                    <span>Base URL</span>
                    <input
                      type="url"
                      className="mono"
                      value={selectedProvider.baseUrl}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, { baseUrl: e.target.value })
                      }
                    />
                  </label>

                  <label className="st-field span-2">
                    <span>API Key</span>
                    <input
                      type="password"
                      className="mono"
                      placeholder="Stored locally only (leave blank for local Ollama)"
                      value={selectedProvider.apiKey}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, { apiKey: e.target.value })
                      }
                    />
                  </label>

                  <label className="st-field">
                    <span>Default Model</span>
                    <input
                      type="text"
                      className="mono"
                      value={selectedProvider.model}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, { model: e.target.value })
                      }
                    />
                  </label>

                  <label className="st-field">
                    <span>Fastest Tier Model (optional)</span>
                    <input
                      type="text"
                      className="mono"
                      placeholder="e.g. gpt-4.1-nano"
                      value={selectedProvider.fastestModel ?? ''}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, { fastestModel: e.target.value })
                      }
                    />
                  </label>

                  <label className="st-toggle span-2">
                    <input
                      type="checkbox"
                      checked={selectedProvider.supportsVision}
                      onChange={(e) =>
                        void updateProvider(selectedProvider.id, { supportsVision: e.target.checked })
                      }
                    />
                    <span>Model supports vision (send live screen frames)</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="st-group">
              <h2>Automatic Failover Model</h2>
              <label className="st-field" style={{ maxWidth: 420 }}>
                <span>If the primary API hits a rate limit or timeout, SpaceDive switches automatically to:</span>
                <select
                  value={settings.fallbackProviderId ?? ''}
                  onChange={(e) =>
                    void commit({ fallbackProviderId: e.target.value || undefined }, 'Failover updated')
                  }
                >
                  <option value="">None (stop on error)</option>
                  {settings.providers
                    .filter((p) => p.id !== settings.activeProviderId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {p.model}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </section>
        )}

        {/* WORKFLOWS & MACROS TAB */}
        {tab === 'workflows' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Workflows &amp; Macros</h1>
                <p>One-click reusable desktop routines accessible from the HUD Macros tab or slash commands.</p>
              </div>
            </header>
            <div className="st-option-cards two">
              {BUILTIN_MACROS.map((m) => (
                <div key={m.id} className="st-option-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{m.title}</strong>
                    <span className="st-chip subtle mono">{m.shortcut ?? m.mode}</span>
                  </div>
                  <span>{m.description}</span>
                  <code className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
                    {m.prompt}
                  </code>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* SPEED & OVERLAY TAB */}
        {tab === 'speed' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Speed &amp; On-Screen Overlay</h1>
                <p>Tune execution pacing independently from model speed, and customize note appearance.</p>
              </div>
            </header>

            <div className="st-group">
              <h2>Action Speed</h2>
              <div className="st-option-cards">
                {(['deliberate', 'balanced', 'fast'] as ActionSpeed[]).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    className={`st-option-card ${settings.actionSpeed === sp ? 'active' : ''}`}
                    onClick={() => void commit({ actionSpeed: sp })}
                  >
                    <strong>{ACTION_SPEED_PROFILES[sp].label}</strong>
                    <span>{ACTION_SPEED_PROFILES[sp].description}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="st-group">
              <h2>Model Speed</h2>
              <div className="st-option-cards two">
                {(['default', 'fastest'] as ModelSpeed[]).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    className={`st-option-card ${settings.modelSpeed === sp ? 'active' : ''}`}
                    onClick={() => void commit({ modelSpeed: sp })}
                  >
                    <strong>{MODEL_SPEED_PROFILES[sp].label}</strong>
                    <span>{MODEL_SPEED_PROFILES[sp].description}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="st-group">
              <h2>On-Screen Note Colors</h2>
              <div className="st-preset-row">
                {NOTE_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    className="st-swatch-btn"
                    onClick={() =>
                      void commit({
                        overlayStyle: {
                          ...settings.overlayStyle,
                          noteBackground: preset.background,
                          noteTextColor: preset.textColor,
                          accentColor: preset.accentColor,
                        },
                      })
                    }
                  >
                    <span
                      className="st-swatch"
                      style={{ background: preset.background, borderColor: preset.accentColor }}
                    />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>
              <div
                className="st-note-preview"
                style={{
                  background: settings.overlayStyle.noteBackground,
                  color: settings.overlayStyle.noteTextColor,
                  borderColor: settings.overlayStyle.accentColor,
                }}
              >
                Click the Export button here — hover the note&apos;s corner × anytime to dismiss.
              </div>
            </div>

            <div className="st-group st-inline-row">
              <label className="st-field">
                <span>Theme</span>
                <select
                  value={settings.theme}
                  onChange={(e) =>
                    void commit({ theme: e.target.value as 'dark' | 'light' })
                  }
                >
                  <option value="dark">Graphite Dark</option>
                  <option value="light">Clean Light</option>
                </select>
              </label>

              <label className="st-toggle">
                <input
                  type="checkbox"
                  checked={settings.frameDiffEnabled !== false}
                  onChange={(e) => void commit({ frameDiffEnabled: e.target.checked })}
                />
                <span>Skip unchanged screen frames (cuts API cost &amp; latency)</span>
              </label>

              <label className="st-toggle">
                <input
                  type="checkbox"
                  checked={settings.dryRun}
                  onChange={(e) => void commit({ dryRun: e.target.checked })}
                />
                <span>Dry-run mode (simulate cursor &amp; actions without clicking real apps)</span>
              </label>
            </div>
          </section>
        )}

        {/* SAFETY & HOTKEYS TAB */}
        {tab === 'safety' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Safety Review Gate &amp; Shortcuts</h1>
                <p>Keep human control absolute across every app and action.</p>
              </div>
            </header>

            <div className="st-group">
              <label className="st-toggle">
                <input
                  type="checkbox"
                  checked={settings.safety.confirmHighRisk}
                  onChange={(e) =>
                    void commit({
                      safety: { ...settings.safety, confirmHighRisk: e.target.checked },
                    })
                  }
                />
                <span>Pause for review before destructive, messaging, payment, or export actions</span>
              </label>
              <label className="st-toggle">
                <input
                  type="checkbox"
                  checked={settings.safety.humanInputPriority}
                  onChange={(e) =>
                    void commit({
                      safety: { ...settings.safety, humanInputPriority: e.target.checked },
                    })
                  }
                />
                <span>Human input priority (auto-pause if you move the mouse)</span>
              </label>

              <label className="st-field" style={{ maxWidth: 260, marginTop: 10 }}>
                <span>Review auto-deny timeout (seconds, 0 = wait)</span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={settings.safety.confirmTimeoutSec}
                  onChange={(e) =>
                    void commit({
                      safety: {
                        ...settings.safety,
                        confirmTimeoutSec: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                />
              </label>
            </div>

            <div className="st-group">
              <h2>Custom Confirmation Keywords</h2>
              <div className="st-chip-input">
                <input
                  type="text"
                  placeholder="e.g. render, invoice, force push"
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newKeyword.trim()) {
                      void commit({
                        safety: {
                          ...settings.safety,
                          customConfirmKeywords: [
                            ...settings.safety.customConfirmKeywords,
                            newKeyword.trim(),
                          ],
                        },
                      });
                      setNewKeyword('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="st-btn accent"
                  onClick={() => {
                    if (!newKeyword.trim()) return;
                    void commit({
                      safety: {
                        ...settings.safety,
                        customConfirmKeywords: [
                          ...settings.safety.customConfirmKeywords,
                          newKeyword.trim(),
                        ],
                      },
                    });
                    setNewKeyword('');
                  }}
                >
                  Add
                </button>
              </div>
              <div className="st-chips">
                {settings.safety.customConfirmKeywords.map((kw) => (
                  <span key={kw} className="st-chip">
                    {kw}
                    <button
                      type="button"
                      onClick={() =>
                        void commit({
                          safety: {
                            ...settings.safety,
                            customConfirmKeywords: settings.safety.customConfirmKeywords.filter(
                              (k) => k !== kw,
                            ),
                          },
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="st-group">
              <h2>Global Shortcuts</h2>
              <div className="st-form-grid">
                <label className="st-field">
                  <span>Open / Stop Session</span>
                  <input
                    type="text"
                    className="mono"
                    value={settings.hotkeys.toggleSession}
                    onChange={(e) =>
                      void commit({
                        hotkeys: { ...settings.hotkeys, toggleSession: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="st-field">
                  <span>Switch Voice / Text</span>
                  <input
                    type="text"
                    className="mono"
                    value={settings.hotkeys.switchInputMode}
                    onChange={(e) =>
                      void commit({
                        hotkeys: { ...settings.hotkeys, switchInputMode: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="st-field">
                  <span>Mute / Unmute Mic</span>
                  <input
                    type="text"
                    className="mono"
                    value={settings.hotkeys.toggleMute}
                    onChange={(e) =>
                      void commit({
                        hotkeys: { ...settings.hotkeys, toggleMute: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="st-field">
                  <span>Clear Overlay</span>
                  <input
                    type="text"
                    className="mono"
                    value={settings.hotkeys.clearOverlay}
                    onChange={(e) =>
                      void commit({
                        hotkeys: { ...settings.hotkeys, clearOverlay: e.target.value },
                      })
                    }
                  />
                </label>
              </div>
              <p className="st-hint">Emergency kill switch: tap <kbd>Esc</kbd> twice within 1 second anytime.</p>
            </div>
          </section>
        )}

        {/* INSTRUCTIONS & MEMORY TAB */}
        {tab === 'instructions' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Custom Instructions &amp; Memory</h1>
                <p>Tell SpaceDive how you work. Phrases like &ldquo;Ask before exporting&rdquo; automatically activate the safety gate.</p>
              </div>
            </header>

            <div className="st-group">
              <textarea
                rows={5}
                className="st-textarea"
                value={settings.customInstructions}
                onChange={(e) => void commit({ customInstructions: e.target.value }, '')}
                placeholder="e.g. I edit in DaVinci Resolve. Ask before deleting clips. Never export without asking."
              />
              {extractedRules.length > 0 && (
                <div className="st-extracted">
                  <span>Auto-detected safety phrases:</span>
                  {extractedRules.map((r) => (
                    <span key={r} className="st-chip subtle">
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="st-group">
              <div className="st-editor-head">
                <h2>Saved Memory ({memory.length})</h2>
                <button
                  type="button"
                  className="st-btn ghost danger"
                  onClick={async () => {
                    const next = await spaceDive.resetMemory();
                    setMemory(next);
                    flashSaved('Memory cleared');
                  }}
                >
                  Reset Memory
                </button>
              </div>
              <div className="st-chip-input">
                <input
                  type="text"
                  placeholder="Add a durable preference…"
                  value={newMemory}
                  onChange={(e) => setNewMemory(e.target.value)}
                />
                <button
                  type="button"
                  className="st-btn accent"
                  onClick={async () => {
                    if (!newMemory.trim()) return;
                    setMemory(await spaceDive.addMemory(newMemory));
                    setNewMemory('');
                  }}
                >
                  Save
                </button>
              </div>
              <ul className="st-memory-list">
                {memory.map((m) => (
                  <li key={m.id}>
                    <span>{m.text}</span>
                    <button
                      type="button"
                      className="st-btn ghost danger"
                      onClick={async () => setMemory(await spaceDive.deleteMemory(m.id))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* SYSTEM & PRIVACY TAB */}
        {tab === 'privacy' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>System Diagnostics &amp; Privacy</h1>
                <p>Screenshots and microphone audio stay strictly in transient RAM and are never saved to disk.</p>
              </div>
            </header>

            {permissions && (
              <div className="st-group">
                <h2>Platform Status</h2>
                <div className="st-diag-grid">
                  <div>
                    <span className="st-diag-label">OS</span>
                    <strong className="mono">{permissions.platform}</strong>
                  </div>
                  <div>
                    <span className="st-diag-label">Display Server</span>
                    <strong className="mono">{permissions.displayServer}</strong>
                  </div>
                  <div>
                    <span className="st-diag-label">Input Backend</span>
                    <strong className="mono">{permissions.inputBackend}</strong>
                  </div>
                  <div>
                    <span className="st-diag-label">Screen Capture</span>
                    <strong className="mono">{permissions.screenRecording}</strong>
                  </div>
                  <div>
                    <span className="st-diag-label">Accessibility</span>
                    <strong className="mono">{permissions.accessibility}</strong>
                  </div>
                  <div>
                    <span className="st-diag-label">Microphone</span>
                    <strong className="mono">{permissions.microphone}</strong>
                  </div>
                </div>
                {permissions.notes.length > 0 && (
                  <ul className="st-notes-list">
                    {permissions.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
                {permissions.platform !== 'linux' && (
                  <div className="st-editor-actions" style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      className="st-btn ghost"
                      onClick={() => void spaceDive.openPermissionSettings('screen')}
                    >
                      Open Screen Settings
                    </button>
                    <button
                      type="button"
                      className="st-btn ghost"
                      onClick={() => void spaceDive.openPermissionSettings('accessibility')}
                    >
                      Open Accessibility
                    </button>
                    <button
                      type="button"
                      className="st-btn ghost"
                      onClick={() => void spaceDive.openPermissionSettings('mic')}
                    >
                      Open Microphone
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="st-group">
              <h2>Display &amp; Capture Protection</h2>
              <label className="st-field" style={{ maxWidth: 340 }}>
                <span>Target Display</span>
                <select
                  value={settings.preferredDisplayId ?? ''}
                  onChange={(e) =>
                    void commit({ preferredDisplayId: e.target.value || undefined })
                  }
                >
                  <option value="">Primary Display (Automatic)</option>
                  {displays.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({d.width}×{d.height})
                    </option>
                  ))}
                </select>
              </label>

              <label className="st-toggle" style={{ marginTop: 12 }}>
                <input
                  type="checkbox"
                  checked={settings.privacy.excludeOverlayFromCapture}
                  onChange={(e) =>
                    void commit({
                      privacy: {
                        ...settings.privacy,
                        excludeOverlayFromCapture: e.target.checked,
                      },
                    })
                  }
                />
                <span>Exclude SpaceDive HUD &amp; overlay from screen captures</span>
              </label>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
