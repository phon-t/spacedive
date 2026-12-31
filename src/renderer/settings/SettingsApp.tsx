import {
  ACCENT_PRESETS,
  ACTION_SPEED_PROFILES,
  CURSOR_LOOK_PRESETS,
  DEFAULT_SETTINGS,
  MODEL_SPEED_PROFILES,
  NOTE_COLOR_PRESETS,
} from '@shared/defaults';
import { BUILTIN_MACROS } from '@shared/macros';
import { extractAskBeforePhrases } from '@shared/safety';
import type {
  AccentPreset,
  ActionSpeed,
  ConnectionTestResult,
  CursorLook,
  CursorShape,
  CursorSize,
  CursorStyle,
  DiagnosticsInfo,
  DisplayInfo,
  HudAppearance,
  HudCornerStyle,
  HudEmblem,
  HudWidthPreset,
  MascotConfig,
  MemoryItem,
  ModelSpeed,
  PermissionStatus,
  PointerMode,
  ProviderKind,
  ProviderProfile,
  ReplyMode,
  SpaceDiveSettings,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgress,
} from '@shared/types';
import {
  Activity,
  Brain,
  CheckCircle2,
  Command,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  Gauge,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FlameSkullCanvas } from '../components/FlameSkullCanvas';
import { MascotCustomizer } from '../components/MascotCustomizer';
import { OpticalOrb } from '../components/OpticalOrb';
import { TinyAsrSettingsSection } from './TinyAsrSettingsSection';
import { spaceDive } from '../lib/bridge';
import { applyTheme } from '../lib/theme';
import { CursorPreviewPad } from '../overlay/VirtualCursor';
import { OnboardingWizard } from './OnboardingWizard';

type TabId = 'providers' | 'mascot' | 'appearance' | 'workflows' | 'speed' | 'safety' | 'instructions' | 'diagnostics' | 'privacy';

const CURSOR_SHAPES: Array<{ id: CursorShape; label: string }> = [
  { id: 'skydive', label: 'Skydive' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'dot', label: 'Dot' },
  { id: 'crosshair', label: 'Crosshair' },
  { id: 'ring', label: 'Ring' },
];

const CURSOR_SIZES: Array<{ id: CursorSize; label: string }> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
  { id: 'xl', label: 'XL' },
];

function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(url.trim());
}

export function SettingsApp() {
  const [tab, setTab] = useState<TabId>('providers');
  const [settings, setSettings] = useState<SpaceDiveSettings | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<Record<string, ConnectionTestResult | 'loading'>>({});
  const [memory, setMemory] = useState<MemoryItem[]>([]);
  const [newMemory, setNewMemory] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [appVersion, setAppVersion] = useState<string>('0.2.6');
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const [micStatus, setMicStatus] = useState<string>('Checking…');
  const [workerTestResult, setWorkerTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingWorker, setTestingWorker] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [savedToast, setSavedToast] = useState('');
  const [saveError, setSaveError] = useState<{ message: string; patch: Partial<SpaceDiveSettings> } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<Partial<SpaceDiveSettings> | null>(null);
  const lastSavedRef = useRef<SpaceDiveSettings | null>(null);
  const settingsRef = useRef<SpaceDiveSettings | null>(null);
  settingsRef.current = settings;

  const themeMode = settings?.theme ?? 'system';
  const accentPreset: AccentPreset = settings?.accentPreset ?? 'monochrome';
  useEffect(() => applyTheme(themeMode, accentPreset), [themeMode, accentPreset]);

  const refreshDiagnostics = async () => {
    try {
      if (spaceDive.getDiagnostics) {
        const d = await spaceDive.getDiagnostics();
        setDiagnostics(d);
      }
    } catch {
      // Non-fatal in preview environments
    }
    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter((d) => d.kind === 'audioinput');
        setMicStatus(mics.length > 0 ? `Ready (${mics.length} input${mics.length === 1 ? '' : 's'})` : 'No microphone detected');
      } else {
        setMicStatus('Unavailable in this environment');
      }
    } catch {
      setMicStatus('Permission needed or unavailable');
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const forceWizard = params.get('onboarding') === '1';
    const initialTab = params.get('tab') as TabId | null;
    if (
      initialTab &&
      ['providers', 'mascot', 'appearance', 'workflows', 'speed', 'safety', 'instructions', 'diagnostics', 'privacy'].includes(initialTab)
    ) {
      setTab(initialTab);
    }

    void spaceDive.getSettings().then((s) => {
      lastSavedRef.current = s;
      setSettings(s);
      setSelectedProviderId(s.activeProviderId);
      if (forceWizard || !s.onboardingComplete) {
        setShowWizard(true);
      }
    });
    void spaceDive.getSnapshot().then((snap) => setMemory(snap.memory));
    void spaceDive.getPermissions().then(setPermissions);
    void spaceDive.listDisplays().then(setDisplays);
    void spaceDive.getAppVersion().then(setAppVersion);
    void refreshDiagnostics();

    const offProgress = spaceDive.onUpdateProgress((p) => setUpdateProgress(p));
    const offSettings = spaceDive.onSettings((s) => {
      lastSavedRef.current = s;
      setSettings(s);
    });
    const offSnap = spaceDive.onSnapshot((snap) => setMemory(snap.memory));
    return () => {
      offProgress();
      offSettings();
      offSnap();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  if (!settings) return null;

  const cancelPendingSave = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingPatchRef.current = null;
  };

  const flashSaved = (msg = 'Saved') => {
    setSavedToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setSavedToast(''), 1400);
  };

  const commit = async (patch: Partial<SpaceDiveSettings>, msg = 'Saved'): Promise<boolean> => {
    // Always cancel any stale queued debounced patch so an older snapshot (e.g. pre-delete providers)
    // can never fire later and overwrite this newer write.
    cancelPendingSave();
    try {
      const next = await spaceDive.updateSettings(patch);
      lastSavedRef.current = next;
      setSettings(next);
      setSaveError(null);
      if (msg) flashSaved(msg);
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (lastSavedRef.current) {
        setSettings(lastSavedRef.current);
      }
      setSavedToast('');
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setSaveError({
        message: detail || 'Failed to save settings to disk.',
        patch,
      });
      return false;
    }
  };

  const commitDebounced = (patch: Partial<SpaceDiveSettings>, msg = 'Saved') => {
    const merged: Partial<SpaceDiveSettings> = {
      ...(pendingPatchRef.current ?? {}),
      ...patch,
    };
    pendingPatchRef.current = merged;
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const toSend = pendingPatchRef.current;
      saveTimerRef.current = null;
      pendingPatchRef.current = null;
      if (toSend) {
        void commit(toSend, msg);
      }
    }, 350);
  };

  const selectedProvider =
    settings.providers.find((p) => p.id === selectedProviderId) ?? settings.providers[0];

  const updateProvider = (id: string, patch: Partial<ProviderProfile>, debounce = false) => {
    // Clear stale test status whenever connection parameters change.
    if ('apiKey' in patch || 'baseUrl' in patch || 'model' in patch || 'kind' in patch) {
      setTestState((prev) => {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }
    const baseProviders =
      pendingPatchRef.current?.providers ?? settingsRef.current?.providers ?? settings.providers;
    const providers = baseProviders.map((p) => (p.id === id ? { ...p, ...patch } : p));
    if (debounce) commitDebounced({ providers }, 'Updated');
    else void commit({ providers }, 'Updated');
  };

  const addCustomProvider = async () => {
    cancelPendingSave();
    const cur = settingsRef.current ?? settings;
    const id = `custom_${Date.now()}`;
    const next: ProviderProfile = {
      id,
      name: 'Custom API Model',
      kind: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: '',
      model: '',
      supportsVision: true,
      supportsRealtimeVoice: false,
      setupHint: 'Enter your OpenAI-compatible Base URL and API key, then click Test to fetch models.',
    };
    const ok = await commit({ providers: [...cur.providers, next] }, 'Added provider');
    if (ok) setSelectedProviderId(id);
  };

  const deleteProvider = async (id: string) => {
    // Cancel any pending debounced provider edit BEFORE reading/filtering and committing
    // so an older providers array can never resurrect the deleted provider 350ms later.
    cancelPendingSave();
    const cur = settingsRef.current ?? settings;
    if (cur.providers.length <= 1) return;
    const remaining = cur.providers.filter((p) => p.id !== id);
    const activeProviderId =
      cur.activeProviderId === id ? remaining[0].id : cur.activeProviderId;
    const fallbackProviderId =
      cur.fallbackProviderId === id || cur.fallbackProviderId === activeProviderId
        ? undefined
        : cur.fallbackProviderId;
    const ok = await commit({ providers: remaining, activeProviderId, fallbackProviderId }, 'Removed provider');
    if (ok) setSelectedProviderId(activeProviderId);
  };

  const handleTest = async (profile: ProviderProfile) => {
    setTestState((prev) => ({ ...prev, [profile.id]: 'loading' }));
    const res = await spaceDive.testProvider(profile);
    setTestState((prev) => ({ ...prev, [profile.id]: res }));
  };

  const selectedTest = testState[selectedProvider.id];
  const detectedModels =
    selectedTest && selectedTest !== 'loading' ? (selectedTest.detectedModels ?? []) : [];

  const fallbackProvider = settings.fallbackProviderId
    ? settings.providers.find((p) => p.id === settings.fallbackProviderId)
    : undefined;
  const fallbackWarn =
    fallbackProvider && !fallbackProvider.apiKey.trim() && !isLocalUrl(fallbackProvider.baseUrl)
      ? `Warning: "${fallbackProvider.name}" has no API key configured.`
      : fallbackProvider && fallbackProvider.kind === 'openai-realtime' && !fallbackProvider.companionModel
        ? `Warning: realtime-only failover requires a companion REST model.`
        : '';

  const extractedRules = extractAskBeforePhrases(settings.customInstructions);

  const cursorStyle: CursorStyle = settings.cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!;
  const hudAppearance: HudAppearance = settings.hudAppearance ?? DEFAULT_SETTINGS.hudAppearance!;
  const mascot: MascotConfig = settings.mascot ?? DEFAULT_SETTINGS.mascot!;

  const patchCursor = (patch: Partial<CursorStyle>, debounce = false) => {
    const nextCursor = { ...cursorStyle, ...patch };
    if (debounce) commitDebounced({ cursorStyle: nextCursor }, 'Updated pointer');
    else void commit({ cursorStyle: nextCursor }, 'Updated pointer');
  };

  const patchHud = (patch: Partial<HudAppearance>, debounce = false) => {
    const nextHud = { ...hudAppearance, ...patch };
    if (debounce) commitDebounced({ hudAppearance: nextHud }, 'Updated bar');
    else void commit({ hudAppearance: nextHud }, 'Updated bar');
  };

  const patchMascot = (patch: Partial<MascotConfig>, debounce = false) => {
    const nextMascot = { ...mascot, ...patch };
    if (debounce) commitDebounced({ mascot: nextMascot }, 'Updated mascot');
    else void commit({ mascot: nextMascot }, 'Updated mascot');
  };

  if (showWizard) {
    return (
      <OnboardingWizard
        settings={settings}
        onUpdate={async (patch) => {
          await commit(patch, '');
        }}
        onComplete={async () => {
          await commit({ onboardingComplete: true }, 'Setup complete');
          setShowWizard(false);
        }}
      />
    );
  }

  const navGroups: Array<{ heading: string; items: Array<{ id: TabId; label: string; icon: React.ReactNode }> }> = [
    {
      heading: 'General',
      items: [
        { id: 'providers', label: 'Models & Keys', icon: <KeyRound size={14} strokeWidth={1.75} /> },
        { id: 'mascot', label: 'Fire Mascot', icon: <Flame size={14} strokeWidth={1.75} /> },
        { id: 'appearance', label: 'HUD & Cursor', icon: <SlidersHorizontal size={14} strokeWidth={1.75} /> },
      ],
    },
    {
      heading: 'Behavior',
      items: [
        { id: 'speed', label: 'Speed & Replies', icon: <Gauge size={14} strokeWidth={1.75} /> },
        { id: 'safety', label: 'Safety & Hotkeys', icon: <Shield size={14} strokeWidth={1.75} /> },
        { id: 'instructions', label: 'Instructions', icon: <Brain size={14} strokeWidth={1.75} /> },
        { id: 'workflows', label: 'Workflows', icon: <Command size={14} strokeWidth={1.75} /> },
      ],
    },
    {
      heading: 'System',
      items: [
        { id: 'diagnostics', label: 'Diagnostics', icon: <Activity size={14} strokeWidth={1.75} /> },
        { id: 'privacy', label: 'Privacy & Updates', icon: <Lock size={14} strokeWidth={1.75} /> },
      ],
    },
  ];

  const keyBadge = (p: ProviderProfile) => {
    if (p.apiKeyFromEnv) return { text: 'Env', cls: 'env' };
    if (p.apiKey.trim()) return { text: 'Configured', cls: 'ok' };
    if (isLocalUrl(p.baseUrl)) return { text: 'Local', cls: 'local' };
    return null;
  };

  return (
    <div className="st-layout">
      <aside className="st-sidebar">
        <div className="st-brand">
          <div className="st-brand-mascot" aria-hidden="true">
            {hudAppearance.emblem !== 'orb' ? (
              <FlameSkullCanvas config={mascot} variant="avatar" />
            ) : (
              <OpticalOrb state="idle" size={24} />
            )}
          </div>
          <div className="st-brand-meta">
            <div className="st-brand-title">SpaceDive</div>
            <div className="st-brand-sub">Desktop Agent</div>
          </div>
        </div>

        <nav className="st-nav" aria-label="Settings sections">
          {navGroups.map((group) => (
            <div key={group.heading} className="st-nav-group">
              <div className="st-nav-heading">{group.heading}</div>
              {group.items.map((item) => (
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
            </div>
          ))}
        </nav>

        <div className="st-sidebar-bottom">
          <button
            type="button"
            className="st-nav-btn st-wizard-relaunch"
            onClick={() => setShowWizard(true)}
          >
            <RotateCcw size={13} strokeWidth={1.75} />
            <span>Setup wizard</span>
          </button>
          <div className="st-sidebar-foot">
            <span className="st-license-badge mono">MIT · v{appVersion}</span>
            {saveError ? (
              <span className="st-toast error" role="alert">Save failed</span>
            ) : (
              savedToast && <span className="st-toast">{savedToast}</span>
            )}
          </div>
        </div>
      </aside>

      <main className="st-main">
        {saveError && (
          <div className="st-save-error" role="alert">
            <span><strong>Could not save settings:</strong> {saveError.message}</span>
            <div className="st-save-error-actions">
              <button
                type="button"
                className="st-btn"
                onClick={() => void commit(saveError.patch, 'Saved')}
              >
                Retry
              </button>
              <button
                type="button"
                className="st-btn link"
                onClick={() => setSaveError(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        {/* PROVIDERS TAB */}
        {tab === 'providers' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Providers</h1>
                <p>Configure API keys and models. Click Test to fetch live available models.</p>
              </div>
              <button type="button" className="st-btn accent" onClick={() => void addCustomProvider()}>
                <Plus size={13} strokeWidth={2} /> Add custom
              </button>
            </header>

            <div className="st-provider-grid">
              <div className="st-provider-list">
                {settings.providers.map((p) => {
                  const isActive = settings.activeProviderId === p.id;
                  const isSelected = selectedProvider.id === p.id;
                  const kb = keyBadge(p);
                  return (
                    <div
                      key={p.id}
                      role="button"
                      tabIndex={0}
                      className={`st-provider-row ${isSelected ? 'selected' : ''} ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setSelectedProviderId(p.id);
                        setShowKey(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedProviderId(p.id);
                          setShowKey(false);
                        }
                      }}
                    >
                      <div className="st-provider-row-top">
                        <span className="st-provider-label-wrap">
                          <span
                            className={`st-status-dot ${isActive ? 'active' : kb ? 'ready' : ''}`}
                            aria-hidden="true"
                          />
                          <span className="st-provider-name">{p.name}</span>
                        </span>
                        {isActive ? (
                          <span className="st-active-tag">Active</span>
                        ) : (
                          <button
                            type="button"
                            className="st-use-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedProviderId(p.id);
                              setShowKey(false);
                              void commit({ activeProviderId: p.id }, 'Switched');
                            }}
                            title={`Switch active model to ${p.name}`}
                          >
                            Use
                          </button>
                        )}
                      </div>
                      <div className="st-provider-row-bot">
                        <span className="st-provider-meta mono">{p.model || 'Not set'}</span>
                        {kb && <span className="st-key-meta">{kb.text}</span>}
                      </div>
                    </div>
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
                      className={`st-btn ${settings.activeProviderId === selectedProvider.id ? 'accent' : 'ghost'}`}
                      onClick={() => void handleTest(selectedProvider)}
                    >
                      <RefreshCw size={12} strokeWidth={1.75} /> Test connection
                    </button>
                    {selectedProvider.docsUrl && (
                      <button
                        type="button"
                        className="st-btn link"
                        onClick={() => void spaceDive.openExternal(selectedProvider.docsUrl!)}
                        title="Open API keys / docs page"
                      >
                        Docs <ExternalLink size={11} strokeWidth={1.75} />
                      </button>
                    )}
                    {settings.providers.length > 1 && (
                      <button
                        type="button"
                        className="st-btn ghost danger"
                        onClick={() => void deleteProvider(selectedProvider.id)}
                        title="Delete provider"
                        aria-label="Delete provider"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {selectedProvider.setupHint && (
                  <p className="st-setup-hint">{selectedProvider.setupHint}</p>
                )}

                {selectedTest && (
                  <div
                    className={`st-test-banner ${
                      selectedTest === 'loading'
                        ? 'loading'
                        : selectedTest.ok
                          ? selectedTest.modelFound === false
                            ? 'warn'
                            : 'ok'
                          : 'err'
                    }`}
                  >
                    {selectedTest === 'loading' ? (
                      'Testing connection & fetching available models…'
                    ) : selectedTest.ok ? (
                      <>
                        <CheckCircle2 size={14} />
                        <span>
                          {selectedTest.message} ({selectedTest.latencyMs}ms)
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle size={14} />
                        <span>{selectedTest.message}</span>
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
                      onChange={(e) => updateProvider(selectedProvider.id, { name: e.target.value }, true)}
                    />
                  </label>

                  <label className="st-field">
                    <span>Protocol</span>
                    <select
                      value={selectedProvider.kind}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, {
                          kind: e.target.value as ProviderKind,
                          supportsRealtimeVoice:
                            e.target.value === 'openai-realtime' || e.target.value === 'gemini-live',
                        })
                      }
                    >
                      <option value="openai-compatible">OpenAI-Compatible (REST)</option>
                      <option value="openai-realtime">OpenAI Realtime (Live WS)</option>
                      <option value="gemini">Google Gemini (REST)</option>
                      <option value="gemini-live">Google Gemini Live (WS)</option>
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
                        updateProvider(selectedProvider.id, { baseUrl: e.target.value }, true)
                      }
                    />
                  </label>

                  <label className="st-field span-2">
                    <span>
                      API Key{' '}
                      {selectedProvider.apiKeyFromEnv && (
                        <em className="st-env-tag">Loaded from environment (not saved to disk)</em>
                      )}
                    </span>
                    <div className="st-secret-row">
                      <input
                        type={showKey ? 'text' : 'password'}
                        className="mono"
                        placeholder={
                          isLocalUrl(selectedProvider.baseUrl)
                            ? 'Optional for localhost (Ollama / LM Studio)'
                            : 'Paste your API key here (stored locally with 0600 permissions)'
                        }
                        value={selectedProvider.apiKey}
                        onChange={(e) =>
                          updateProvider(
                            selectedProvider.id,
                            { apiKey: e.target.value, apiKeyFromEnv: false },
                            true,
                          )
                        }
                      />
                      <button
                        type="button"
                        className="st-btn ghost"
                        onClick={() => setShowKey((v) => !v)}
                        aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      >
                        {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </label>

                  <label className="st-field">
                    <span>Default Model</span>
                    <input
                      type="text"
                      list={`models-${selectedProvider.id}`}
                      className="mono"
                      placeholder="Click Test to populate dropdown"
                      value={selectedProvider.model}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, { model: e.target.value }, true)
                      }
                    />
                    {detectedModels.length > 0 && (
                      <datalist id={`models-${selectedProvider.id}`}>
                        {detectedModels.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    )}
                  </label>

                  <label className="st-field">
                    <span>Fastest Tier Model (optional)</span>
                    <input
                      type="text"
                      list={`models-${selectedProvider.id}`}
                      className="mono"
                      placeholder="Optional faster/cheaper model"
                      value={selectedProvider.fastestModel ?? ''}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, { fastestModel: e.target.value }, true)
                      }
                    />
                  </label>

                  {detectedModels.length > 0 && (
                    <div className="st-field span-2">
                      <span>Quick-pick from detected models ({detectedModels.length})</span>
                      <div className="st-chips" style={{ marginTop: 2 }}>
                        {detectedModels.slice(0, 10).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`st-chip clickable mono ${selectedProvider.model === m ? 'active' : ''}`}
                            onClick={() => updateProvider(selectedProvider.id, { model: m })}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <label className="st-toggle span-2">
                    <input
                      type="checkbox"
                      checked={selectedProvider.supportsVision}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, { supportsVision: e.target.checked })
                      }
                    />
                    <span>Model supports vision (send live screen frames)</span>
                  </label>

                  <label className="st-field">
                    <span>Input price ($ / 1M tokens, optional)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="Leave blank if unknown, 0 for free"
                      value={selectedProvider.inputPricePer1M ?? ''}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, {
                          inputPricePer1M:
                            e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </label>

                  <label className="st-field">
                    <span>Output price ($ / 1M tokens, optional)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="Leave blank if unknown, 0 for free"
                      value={selectedProvider.outputPricePer1M ?? ''}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, {
                          outputPricePer1M:
                            e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </label>

                  <label className="st-field">
                    <span>Request timeout (seconds, default 180)</span>
                    <input
                      type="number"
                      min={15}
                      max={900}
                      step={15}
                      placeholder="180"
                      value={selectedProvider.requestTimeoutSec ?? ''}
                      onChange={(e) =>
                        updateProvider(selectedProvider.id, {
                          requestTimeoutSec:
                            e.target.value === ''
                              ? undefined
                              : Math.max(15, Math.min(900, Number(e.target.value))),
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="st-group">
              <h2>Automatic Failover Model</h2>
              <label className="st-field" style={{ maxWidth: 460 }}>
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
                        {p.name} — {p.model || '(no model set)'}
                      </option>
                    ))}
                </select>
              </label>
              {fallbackWarn && <p className="st-warn-text">{fallbackWarn}</p>}
            </div>
          </section>
        )}

        {/* MASCOT CUSTOMIZATION TAB */}
        {tab === 'mascot' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Flame Skull Mascot</h1>
                <p>Customize the animated SpaceDive mascot shown on your floating bar, drag handle, and sidebar. Click the stage to flare.</p>
              </div>
              <button
                type="button"
                className="st-btn ghost"
                onClick={() => patchMascot(DEFAULT_SETTINGS.mascot!)}
              >
                <RotateCcw size={13} strokeWidth={1.75} /> Reset default
              </button>
            </header>

            <MascotCustomizer config={mascot} onChange={patchMascot} />
          </section>
        )}

        {/* APPEARANCE & VIRTUAL CURSOR TAB */}
        {tab === 'appearance' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Appearance &amp; Virtual Cursor</h1>
                <p>Personalize the floating command bar, theme accent, on-screen notes, and SpaceDive&apos;s virtual pointer.</p>
              </div>
              <button
                type="button"
                className="st-btn ghost"
                onClick={() => setShowWizard(true)}
              >
                <RotateCcw size={13} strokeWidth={1.75} /> Run setup wizard
              </button>
            </header>

            <div className="st-group">
              <h2>Virtual Mouse Pointer</h2>
              <CursorPreviewPad style={cursorStyle} />

              <div className="st-cursor-controls">
                <div className="st-field">
                  <span>Pointer Independence</span>
                  <div className="st-option-cards cols-2">
                    {(
                      [
                        ['parked', 'Independent (Parked)', 'Virtual agent cursor glides on screen; OS clicks happen atomically and restore your physical mouse immediately.'],
                        ['system', 'System Cursor', 'Moves your physical OS pointer directly and pauses if you nudge the mouse.'],
                      ] as Array<[PointerMode, string, string]>
                    ).map(([val, title, desc]) => (
                      <button
                        key={val}
                        type="button"
                        className={`st-option-card ${(cursorStyle.pointerMode ?? 'parked') === val ? 'active' : ''}`}
                        onClick={() => patchCursor({ pointerMode: val })}
                      >
                        <strong>{title}</strong>
                        <span>{desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="st-field">
                  <span>Shape</span>
                  <div className="st-seg-group cols-5">
                    {CURSOR_SHAPES.map((s) => (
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

                <div className="st-form-grid">
                  <div className="st-field">
                    <span>Size</span>
                    <div className="st-seg-group cols-4">
                      {CURSOR_SIZES.map((s) => (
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

                  <div className="st-field">
                    <span>Look &amp; Color</span>
                    <div className="st-look-row">
                      {CURSOR_LOOK_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          title={p.name}
                          aria-label={`Cursor look: ${p.name}`}
                          className={`st-look-dot ${cursorStyle.look === p.id ? 'active' : ''}`}
                          style={{ background: p.fill, borderColor: p.stroke }}
                          onClick={() => patchCursor({ look: p.id as CursorLook })}
                        />
                      ))}
                      <label
                        className={`st-color-picker ${cursorStyle.look === 'custom' ? 'active' : ''}`}
                        title="Custom pointer color"
                      >
                        <input
                          type="color"
                          aria-label="Custom cursor color"
                          value={cursorStyle.customColor ?? '#18181b'}
                          onChange={(e) =>
                            patchCursor({ look: 'custom', customColor: e.target.value }, true)
                          }
                        />
                        <span>Custom</span>
                      </label>
                    </div>
                  </div>
                </div>

                <div className="st-check-strip">
                  <label className="st-toggle">
                    <input
                      type="checkbox"
                      checked={cursorStyle.showLabel}
                      onChange={(e) => patchCursor({ showLabel: e.target.checked })}
                    />
                    <span>Show label</span>
                  </label>
                  <label className="st-toggle">
                    <input
                      type="checkbox"
                      checked={cursorStyle.showRipple}
                      onChange={(e) => patchCursor({ showRipple: e.target.checked })}
                    />
                    <span>Click ripple</span>
                  </label>
                  <label className="st-toggle">
                    <input
                      type="checkbox"
                      checked={cursorStyle.showTrail}
                      onChange={(e) => patchCursor({ showTrail: e.target.checked })}
                    />
                    <span>Motion trail</span>
                  </label>
                </div>
                <p className="st-hint">
                  In Dry-run mode, the pointer always switches to a translucent dashed ghost labeled &ldquo;Simulated&rdquo; so it never looks like a real click.
                </p>
              </div>
            </div>

            <div className="st-group">
              <h2>Theme &amp; Accent</h2>
              <div className="st-form-grid">
                <label className="st-field">
                  <span>Color Mode</span>
                  <select
                    value={settings.theme}
                    onChange={(e) => void commit({ theme: e.target.value as ThemeMode })}
                  >
                    <option value="system">System (Auto Dark / Light)</option>
                    <option value="dark">Graphite Dark</option>
                    <option value="light">Warm Paper Light</option>
                  </select>
                </label>

                <div className="st-field full">
                  <span>Accent Tint</span>
                  <div className="st-swatches">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`st-swatch-btn ${accentPreset === preset.id ? 'active' : ''}`}
                        onClick={() => void commit({ accentPreset: preset.id })}
                      >
                        <span
                          className="st-swatch-dot"
                          style={{
                            borderRadius: '999px',
                            background: settings.theme === 'light' ? preset.light : preset.dark,
                            borderColor: 'transparent',
                          }}
                        />
                        <span>{preset.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="st-group">
              <h2>Floating Bar</h2>
              <div className="st-form-grid">
                <div className="st-field full">
                  <span>Floating Emblem</span>
                  <div className="st-seg-group cols-2" style={{ maxWidth: 360 }}>
                    {([
                      ['mascot', 'Fire Mascot (Default)'],
                      ['orb', 'Optical Orb'],
                    ] as Array<[HudEmblem, string]>).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={(hudAppearance.emblem ?? 'mascot') === val ? 'active' : ''}
                        onClick={() => patchHud({ emblem: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="st-field">
                  <span>Bar Width</span>
                  <div className="st-seg-group cols-3">
                    {([
                      ['slim', 'Slim · 368'],
                      ['standard', 'Standard · 408'],
                      ['wide', 'Wide · 456'],
                    ] as Array<[HudWidthPreset, string]>).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={hudAppearance.width === val ? 'active' : ''}
                        onClick={() => patchHud({ width: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="st-field">
                  <span>Corner Style</span>
                  <div className="st-seg-group cols-2">
                    {([
                      ['pill', 'Pill'],
                      ['rounded', 'Rounded'],
                    ] as Array<[HudCornerStyle, string]>).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={hudAppearance.corner === val ? 'active' : ''}
                        onClick={() => patchHud({ corner: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="st-field full" style={{ maxWidth: 360 }}>
                  <span>Bar Opacity ({Math.round(hudAppearance.opacity * 100)}%)</span>
                  <input
                    type="range"
                    min={0.6}
                    max={0.98}
                    step={0.02}
                    value={hudAppearance.opacity}
                    onChange={(e) => patchHud({ opacity: Number(e.target.value) }, true)}
                  />
                </label>

                <label className="st-toggle full">
                  <input
                    type="checkbox"
                    checked={hudAppearance.autoCollapse !== false}
                    onChange={(e) => patchHud({ autoCollapse: e.target.checked })}
                  />
                  <span>Auto-collapse to floating emblem (hover to expand command pill; drag anytime to reposition)</span>
                </label>

                <div className="st-field full" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="st-btn ghost"
                    onClick={() => {
                      void spaceDive.resetHudPosition();
                      flashSaved('Position reset');
                    }}
                  >
                    <RotateCcw size={12} strokeWidth={1.75} /> Reset bar position
                  </button>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Drag the floating emblem or empty command bar space to move it anywhere on screen.
                  </span>
                </div>
              </div>
            </div>

            <div className="st-group">
              <h2>On-Screen Notes &amp; Drawings</h2>
              <div className="st-swatches">
                {NOTE_COLOR_PRESETS.map((preset) => {
                  const isCurrent =
                    settings.overlayStyle.noteBackground.toLowerCase() ===
                    preset.background.toLowerCase();
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      className={`st-swatch-btn ${isCurrent ? 'active' : ''}`}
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
                        className="st-swatch-dot"
                        style={{ background: preset.background, borderColor: preset.accentColor }}
                      />
                      <span>{preset.name}</span>
                    </button>
                  );
                })}
              </div>
              <div
                className="st-note-preview"
                style={{
                  background: settings.overlayStyle.noteBackground,
                  color: settings.overlayStyle.noteTextColor,
                  borderColor: settings.overlayStyle.accentColor,
                  fontSize: settings.overlayStyle.fontSize,
                }}
              >
                Click Export here — hover the note&apos;s corner × anytime to dismiss.
              </div>
              <div className="st-form-grid" style={{ maxWidth: 560, marginTop: 16 }}>
                <label className="st-field">
                  <span>Note Font</span>
                  <select
                    value={settings.overlayStyle.fontFamily ?? 'sans'}
                    onChange={(e) =>
                      void commit({
                        overlayStyle: {
                          ...settings.overlayStyle,
                          fontFamily: e.target.value as 'sans' | 'serif' | 'mono' | 'handwriting',
                        },
                      })
                    }
                  >
                    <option value="sans">Sans-serif (Clean)</option>
                    <option value="serif">Serif (Editorial)</option>
                    <option value="mono">Monospace (Code)</option>
                    <option value="handwriting">Handwriting (Casual)</option>
                  </select>
                </label>
                <label className="st-field">
                  <span>Note Font Size ({settings.overlayStyle.fontSize}px)</span>
                  <input
                    type="range"
                    min={11}
                    max={32}
                    step={1}
                    value={settings.overlayStyle.fontSize}
                    onChange={(e) =>
                      commitDebounced(
                        {
                          overlayStyle: {
                            ...settings.overlayStyle,
                            fontSize: Number(e.target.value),
                          },
                        },
                        '',
                      )
                    }
                  />
                </label>
                <label className="st-field">
                  <span>Drawing Stroke ({settings.overlayStyle.strokeWidth}px)</span>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.5}
                    value={settings.overlayStyle.strokeWidth}
                    onChange={(e) =>
                      commitDebounced(
                        {
                          overlayStyle: {
                            ...settings.overlayStyle,
                            strokeWidth: Number(e.target.value),
                          },
                        },
                        '',
                      )
                    }
                  />
                </label>
              </div>
              <label className="st-toggle" style={{ marginTop: 14 }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.overlayStyle.showCanvasLabels)}
                  onChange={(e) =>
                    void commit({
                      overlayStyle: {
                        ...settings.overlayStyle,
                        showCanvasLabels: e.target.checked,
                      },
                    })
                  }
                />
                <span>Show element labels on draw_canvas illustrations (off by default so portrait faces stay clean)</span>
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
            <div className="st-option-cards cols-2">
              {BUILTIN_MACROS.map((m) => (
                <div key={m.id} className="st-option-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{m.title}</strong>
                    <span className="st-chip mono">{m.shortcut ?? m.mode}</span>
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

        {/* SPEED & REPLIES TAB */}
        {tab === 'speed' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Speed &amp; Replies</h1>
                <p>Control how SpaceDive replies (text vs. voice), cursor pacing, and frame efficiency.</p>
              </div>
            </header>

            <div className="st-group">
              <h2>Reply Mode</h2>
              <div className="st-option-cards cols-2">
                {([
                  { id: 'text', title: 'On-Screen Text (Silent)', desc: 'Replies appear in the HUD & optional on-screen notes without speaking aloud.' },
                  { id: 'voice', title: 'Spoken Voice', desc: 'Speaks replies aloud via Realtime native audio or OS text-to-speech.' },
                ] as Array<{ id: ReplyMode; title: string; desc: string }>).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`st-option-card ${(settings.replyMode ?? 'text') === opt.id ? 'active' : ''}`}
                    onClick={() =>
                      void commit({ replyMode: opt.id, autoSpeakReplies: opt.id === 'voice' })
                    }
                  >
                    <strong>{opt.title}</strong>
                    <span>{opt.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <TinyAsrSettingsSection settings={settings} commit={commit} />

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
              <div className="st-option-cards cols-2">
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

            <div className="st-group" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                <p>Keep human control absolute while avoiding accidental false pauses from mouse jitter.</p>
              </div>
            </header>

            <div className="st-group" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                <span>Human input priority (off by default — pause if you physically move the mouse)</span>
              </label>

              <div className="st-form-grid" style={{ maxWidth: 520, marginTop: 6 }}>
                <label className="st-field">
                  <span>Mouse takeover sensitivity ({settings.safety.mouseTakeoverThresholdPx ?? 72}px)</span>
                  <input
                    type="range"
                    min={40}
                    max={180}
                    step={4}
                    value={settings.safety.mouseTakeoverThresholdPx ?? 72}
                    onChange={(e) =>
                      void commit({
                        safety: {
                          ...settings.safety,
                          mouseTakeoverThresholdPx: Number(e.target.value),
                        },
                      }, '')
                    }
                  />
                </label>

                <label className="st-field">
                  <span>Auto-deny timeout (seconds, 0 = wait)</span>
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

                <label className="st-field">
                  <span>Session reminder (min, 0 = off)</span>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={settings.usage.maxSessionMinutes}
                    onChange={(e) =>
                      void commit({
                        usage: {
                          ...settings.usage,
                          maxSessionMinutes: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                  />
                </label>
              </div>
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
                      const kw = newKeyword.trim();
                      if (!settings.safety.customConfirmKeywords.includes(kw)) {
                        void commit({
                          safety: {
                            ...settings.safety,
                            customConfirmKeywords: [...settings.safety.customConfirmKeywords, kw],
                          },
                        });
                      }
                      setNewKeyword('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="st-btn accent"
                  onClick={() => {
                    const kw = newKeyword.trim();
                    if (!kw || settings.safety.customConfirmKeywords.includes(kw)) return;
                    void commit({
                      safety: {
                        ...settings.safety,
                        customConfirmKeywords: [...settings.safety.customConfirmKeywords, kw],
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
                      aria-label={`Remove keyword ${kw}`}
                      onClick={() =>
                        void commit({
                          safety: {
                            ...settings.safety,
                            customConfirmKeywords: settings.safety.customConfirmKeywords.filter((k) => k !== kw),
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
                      commitDebounced({ hotkeys: { ...settings.hotkeys, toggleSession: e.target.value } })
                    }
                  />
                </label>
                <label className="st-field">
                  <span>Hide / Show Chatbar</span>
                  <input
                    type="text"
                    className="mono"
                    value={settings.hotkeys.toggleHud ?? 'CommandOrControl+Shift+H'}
                    onChange={(e) =>
                      commitDebounced({ hotkeys: { ...settings.hotkeys, toggleHud: e.target.value } })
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
                      commitDebounced({ hotkeys: { ...settings.hotkeys, switchInputMode: e.target.value } })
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
                      commitDebounced({ hotkeys: { ...settings.hotkeys, toggleMute: e.target.value } })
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
                      commitDebounced({ hotkeys: { ...settings.hotkeys, clearOverlay: e.target.value } })
                    }
                  />
                </label>
              </div>
              <p className="st-hint">Emergency kill switch: tap <kbd>Esc</kbd> twice within 1 second anytime while focused on SpaceDive.</p>
            </div>
          </section>
        )}

        {/* INSTRUCTIONS & MEMORY TAB */}
        {tab === 'instructions' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Custom Instructions &amp; Memory</h1>
                <p>Comma-separated phrases like &ldquo;Ask before deleting files, sending messages, or exporting.&rdquo; are all enforced automatically.</p>
              </div>
            </header>

            <div className="st-group">
              <label className="st-field">
                <span>Custom Instructions</span>
                <textarea
                  rows={5}
                  className="st-textarea"
                  value={settings.customInstructions}
                  onChange={(e) => commitDebounced({ customInstructions: e.target.value }, 'Saved')}
                  placeholder="e.g. I edit in DaVinci Resolve. Ask before deleting clips, sending messages, or exporting."
                />
              </label>
              {extractedRules.length > 0 && (
                <div className="st-extracted">
                  <span>Auto-detected safety rules:</span>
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
                  placeholder="Add a durable preference and press Enter…"
                  value={newMemory}
                  onChange={(e) => setNewMemory(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && newMemory.trim()) {
                      setMemory(await spaceDive.addMemory(newMemory));
                      setNewMemory('');
                    }
                  }}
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
                      aria-label={`Delete memory ${m.text}`}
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

        {/* DIAGNOSTICS TAB */}
        {tab === 'diagnostics' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Diagnostics &amp; Crash Logs</h1>
                <p>Live runtime health, input worker status, microphone availability, and exportable crash logs.</p>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => void refreshDiagnostics()}
                >
                  <RefreshCw size={13} strokeWidth={1.75} />
                  Refresh
                </button>
                <button
                  type="button"
                  className="st-btn accent"
                  onClick={() => {
                    const active = settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0];
                    const lines = [
                      `SpaceDive Diagnostics Report`,
                      `Collected: ${new Date().toISOString()}`,
                      `Version: v${diagnostics?.appVersion ?? appVersion}`,
                      `Platform: ${diagnostics?.platform ?? permissions?.platform ?? 'unknown'} (${diagnostics?.arch ?? 'unknown'})`,
                      `Electron: ${diagnostics?.electronVersion ?? 'unknown'}`,
                      `Active Provider: ${diagnostics?.activeProviderName ?? active.name} (${diagnostics?.activeProviderId ?? active.id})`,
                      `Active Model: ${diagnostics?.activeModel ?? (active.companionModel || active.model)}`,
                      `Configured Fallbacks: ${diagnostics?.configuredFallbackCount ?? 0}`,
                      `Input Backend: ${diagnostics?.inputBackend ?? permissions?.inputBackend ?? 'unknown'}`,
                      `Windows Input Worker: ${diagnostics?.inputWorkerStatus ?? 'n/a'} — ${diagnostics?.inputWorkerDetail ?? ''}`,
                      `Microphone: ${micStatus}`,
                      `Crash Log Path: ${diagnostics?.crashLogPath ?? 'n/a'}`,
                      '',
                      '--- CRASH LOG ---',
                      diagnostics?.crashLogTail || '(no crash log entries)',
                    ];
                    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `spacedive-diagnostics-${diagnostics?.appVersion ?? appVersion}.txt`;
                    a.click();
                    URL.revokeObjectURL(url);
                    flashSaved('Exported diagnostics');
                  }}
                >
                  <Download size={13} strokeWidth={1.75} />
                  Export Logs
                </button>
              </div>
            </header>

            {diagnostics?.lastCrashNotice && (
              <div className="st-diag-alert" role="alert">
                {diagnostics.lastCrashNotice}
              </div>
            )}

            <div className="st-group">
              <h2>Runtime &amp; Provider Health</h2>
              <div className="st-diag-grid">
                <div>
                  <span className="st-diag-label">App Version</span>
                  <strong className="mono">v{diagnostics?.appVersion ?? appVersion}</strong>
                </div>
                <div>
                  <span className="st-diag-label">Active Provider</span>
                  <strong>{diagnostics?.activeProviderName ?? selectedProvider.name}</strong>
                </div>
                <div>
                  <span className="st-diag-label">Active Model</span>
                  <strong className="mono">{diagnostics?.activeModel ?? (selectedProvider.companionModel || selectedProvider.model || '—')}</strong>
                </div>
                <div>
                  <span className="st-diag-label">Fallback Chain</span>
                  <strong className="mono">{diagnostics?.configuredFallbackCount ?? 0} backup{(diagnostics?.configuredFallbackCount ?? 0) === 1 ? '' : 's'}</strong>
                </div>
                <div>
                  <span className="st-diag-label">Microphone</span>
                  <strong>{micStatus}</strong>
                </div>
                <div>
                  <span className="st-diag-label">Input Backend</span>
                  <strong className="mono">{diagnostics?.inputBackend ?? permissions?.inputBackend ?? 'auto'}</strong>
                </div>
              </div>
            </div>

            <div className="st-group">
              <div className="st-editor-head">
                <h2>Input Worker (Windows)</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={`st-diag-status ${diagnostics?.inputWorkerStatus ?? 'idle'}`}>
                    {diagnostics?.inputWorkerStatus ?? 'idle'}
                  </span>
                  <button
                    type="button"
                    className="st-btn"
                    disabled={testingWorker}
                    onClick={async () => {
                      if (!spaceDive.testInputWorker) return;
                      setTestingWorker(true);
                      try {
                        const res = await spaceDive.testInputWorker();
                        setWorkerTestResult({ ok: res.ok, message: res.message });
                        await refreshDiagnostics();
                      } finally {
                        setTestingWorker(false);
                      }
                    }}
                  >
                    {testingWorker ? 'Testing…' : 'Test Worker'}
                  </button>
                </div>
              </div>
              <p className="st-hint" style={{ marginTop: 6, marginBottom: 0 }}>
                {workerTestResult?.message ?? diagnostics?.inputWorkerDetail ?? 'Persistent user32 P/Invoke worker executes sub-15ms desktop clicks and smooth strokes.'}
              </p>
            </div>

            <div className="st-group">
              <div className="st-editor-head">
                <h2>Crash Log Viewer</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="st-btn ghost"
                    onClick={() => void refreshDiagnostics()}
                  >
                    Reload
                  </button>
                  <button
                    type="button"
                    className="st-btn ghost danger"
                    onClick={async () => {
                      await spaceDive.clearCrashLog?.();
                      await refreshDiagnostics();
                      flashSaved('Crash log cleared');
                    }}
                  >
                    Clear Log
                  </button>
                </div>
              </div>
              {diagnostics?.crashLogPath && (
                <div className="st-hint mono" style={{ marginTop: 4 }}>
                  {diagnostics.crashLogPath}
                </div>
              )}
              <pre className="st-log-viewer mono" aria-label="Crash log viewer">
                {diagnostics?.crashLogTail?.trim() || 'No crash log entries recorded.'}
              </pre>
            </div>
          </section>
        )}

        {/* SYSTEM & PRIVACY TAB */}
        {tab === 'privacy' && (
          <section className="st-section">
            <header className="st-head">
              <div>
                <h1>Privacy &amp; Updates</h1>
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
              </div>
            )}

            <div className="st-group">
              <h2>Session &amp; Display Protection</h2>
              <label className="st-toggle" style={{ marginBottom: 14 }}>
                <input
                  type="checkbox"
                  checked={settings.privacy.clearSessionOnLaunch !== false}
                  onChange={(e) =>
                    void commit({
                      privacy: {
                        ...settings.privacy,
                        clearSessionOnLaunch: e.target.checked,
                      },
                    })
                  }
                />
                <span>Clean start on launch — clear previous session transcript &amp; history every time SpaceDive starts</span>
              </label>

              <label className="st-field" style={{ maxWidth: 360 }}>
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
                <span>Hide SpaceDive HUD, cursor &amp; overlay from screen shares (Discord, Zoom, Meet, OBS)</span>
              </label>
              <p className="st-hint" style={{ marginTop: 6, marginBottom: 0 }}>
                Off by default so viewers can see SpaceDive during screen sharing. SpaceDive still hides itself briefly when capturing its own screenshots for the AI model.
              </p>
            </div>

            <div className="st-group">
              <h2>App Updates</h2>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    Installed version: <span className="mono">v{appVersion}</span>
                  </div>
                  <div className="st-hint" style={{ marginTop: 3 }}>
                    {updateProgress && updateProgress.phase !== 'idle'
                      ? updateProgress.message
                      : updateInfo?.status === 'available'
                        ? `New version v${updateInfo.latestVersion} is ready to install.`
                        : updateInfo?.status === 'up-to-date'
                          ? `You're up to date (v${appVersion}).`
                          : updateInfo?.status === 'error'
                            ? `Update check failed: ${updateInfo.error}`
                            : 'Check GitHub Releases to download and install updates in one click.'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button
                    type="button"
                    className="st-btn"
                    disabled={checkingUpdate || updateProgress?.phase === 'downloading' || updateProgress?.phase === 'installing'}
                    onClick={() => {
                      setCheckingUpdate(true);
                      void spaceDive
                        .checkForUpdates()
                        .then(setUpdateInfo)
                        .finally(() => setCheckingUpdate(false));
                    }}
                  >
                    <RefreshCw size={13} strokeWidth={1.75} />
                    {checkingUpdate ? 'Checking…' : 'Check for updates'}
                  </button>
                  {updateInfo?.status === 'available' && (
                    <button
                      type="button"
                      className="st-btn primary"
                      disabled={updateProgress?.phase === 'downloading' || updateProgress?.phase === 'verifying' || updateProgress?.phase === 'installing'}
                      onClick={() => void spaceDive.installUpdate()}
                    >
                      <Download size={13} strokeWidth={1.75} />
                      Update to v{updateInfo.latestVersion}
                    </button>
                  )}
                </div>
              </div>
              {updateProgress && (updateProgress.phase === 'downloading' || updateProgress.phase === 'verifying' || updateProgress.phase === 'installing') && (
                <div style={{ marginTop: 10, height: 6, borderRadius: 999, background: 'var(--bg-subtle)', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.max(4, Math.min(100, updateProgress.percent))}%`,
                      background: 'var(--accent)',
                      transition: 'width 0.18s ease',
                    }}
                  />
                </div>
              )}
            </div>

            <div className="st-group">
              <h2>About &amp; Third-Party Licenses</h2>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                <strong>SpaceDive v{appVersion}</strong> is MIT licensed. Offline speech-to-text is powered by{' '}
                <strong>TinyASR</strong> (<span className="mono">dkaraush/tinyasr @ c2e03f26</span>) under the{' '}
                <strong>Apache License 2.0</strong>. Model training data includes <strong>YODAS v3</strong> (CC BY 3.0),
                and voice activity detection uses <strong>Silero VAD</strong> (MIT License). See{' '}
                <span className="mono">THIRD_PARTY_NOTICES.md</span> for full license text.
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
