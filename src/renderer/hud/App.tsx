import { BUILTIN_MACROS } from '@shared/macros';
import { filterSlashCommands } from '@shared/slash';
import type { ActionSpeed, SessionSnapshot } from '@shared/types';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Download,
  Eraser,
  Eye,
  Keyboard,
  MessageSquare,
  Mic,
  MicOff,
  MousePointer2,
  Play,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AudioEngine, speakTextFallback } from '../lib/audio';
import { isElectronEnv, onPreviewAction, spaceDive } from '../lib/bridge';
import { OverlayLayer } from '../overlay/OverlayLayer';
import { StudioSandbox, type StudioState } from './StudioSandbox';

type DrawerTab = 'session' | 'timeline' | 'macros';

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function HudApp() {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  const [expanded, setExpanded] = useState(!isElectronEnv);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('session');
  const [input, setInput] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [escNotice, setEscNotice] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // Interactive Luma Studio state (used only in browser preview sandbox)
  const [studio, setStudio] = useState<StudioState>({
    exposure: 100,
    contrast: 102,
    saturation: 104,
    warmth: 4,
    maskEnabled: false,
    compareOriginal: false,
    selectedLayer: 'grade',
    showExportModal: false,
    clips: [
      { id: 'c1', name: 'pavilion_wide_4k', dur: '00:14' },
      { id: 'c2', name: 'ocean_detail_raw', dur: '00:09' },
      { id: 'c3', name: 'cedar_shadow_pan', dur: '00:12' },
    ],
  });

  const audioRef = useRef<AudioEngine | null>(null);
  const lastEscRef = useRef(0);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void spaceDive.getSnapshot().then(setSnap);
    void spaceDive.getSettings().then((s) => setTheme(s.theme));

    const offSnap = spaceDive.onSnapshot(setSnap);
    const offSettings = spaceDive.onSettings((s) => setTheme(s.theme));
    const offAudio = spaceDive.onAudioOutput((pcm, rate) => {
      if (!audioRef.current) audioRef.current = new AudioEngine();
      audioRef.current.playPcm16(pcm, rate);
    });
    const offSpeak = spaceDive.onSpeakText((txt) => speakTextFallback(txt));
    const offEsc = spaceDive.onTriggerEscape(() => {
      setEscNotice(true);
      setTimeout(() => setEscNotice(false), 1600);
    });
    const offPreview = onPreviewAction((ev) => {
      if (ev.type === 'grade') {
        setStudio((prev) => ({
          ...prev,
          exposure: 112,
          contrast: 116,
          saturation: 118,
          warmth: 18,
          compareOriginal: false,
        }));
      } else if (ev.type === 'export_modal') {
        setStudio((prev) => ({ ...prev, showExportModal: true }));
      } else if (ev.type === 'delete_clip') {
        setStudio((prev) => ({ ...prev, clips: prev.clips.slice(1) }));
      }
    });

    return () => {
      offSnap();
      offSettings();
      offAudio();
      offSpeak();
      offEsc();
      offPreview();
      audioRef.current?.stopMic();
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (expanded && drawerTab === 'session') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [snap?.transcript.length, expanded, drawerTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const now = Date.now();
        if (now - lastEscRef.current <= 1000 && lastEscRef.current > 0) {
          lastEscRef.current = 0;
          void spaceDive.interrupt('Stopped (Esc × 2)');
          setEscNotice(true);
          setTimeout(() => setEscNotice(false), 1600);
        } else {
          lastEscRef.current = now;
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (snap) {
          void spaceDive.setInputMode(snap.inputMode === 'voice' ? 'text' : 'voice');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snap]);

  useEffect(() => {
    if (!snap) return;
    const shouldRecord =
      snap.inputMode === 'voice' && !snap.muted && snap.state !== 'idle' && isElectronEnv;
    if (shouldRecord) {
      if (!audioRef.current) audioRef.current = new AudioEngine();
      void audioRef.current
        .startMic({
          onLevel: setMicLevel,
          onPcmChunk: (b64) => void spaceDive.sendAudioChunk(b64),
        })
        .catch(() => setMicLevel(0));
    } else {
      audioRef.current?.stopMic();
      setMicLevel(0);
    }
  }, [snap?.inputMode, snap?.muted, snap?.state]);

  const toggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    void spaceDive.setHudExpanded(next);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text) return;
    if (text === '/export') {
      setInput('');
      exportSessionReport();
      return;
    }
    setInput('');
    if (!expanded) {
      setExpanded(true);
      void spaceDive.setHudExpanded(true);
    }
    setDrawerTab('session');
    await spaceDive.sendUserText(text, 'text');
  };

  const runMacro = async (prompt: string, mode: 'act' | 'teach') => {
    await spaceDive.setMode(mode);
    setDrawerTab('session');
    await spaceDive.sendUserText(prompt, 'text');
  };

  const exportSessionReport = () => {
    if (!snap) return;
    const md = [
      `# SpaceDive Session Report`,
      `- **Provider:** ${snap.activeProviderName} (\`${snap.activeModel}\`)`,
      `- **Steps:** ${snap.stepCount} · **Elapsed:** ${formatElapsed(snap.elapsedSec)}`,
      `- **Estimated Cost:** \$${(snap.estimatedCostUsd ?? 0).toFixed(4)}`,
      `- **Privacy:** Zero screenshots or audio were persisted.`,
      '',
      '## Transcript',
      ...snap.transcript.map((t) => `- **[${t.role}]** ${t.text}`),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `spacedive-session-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVoiceToggle = async () => {
    if (!snap) return;
    if (snap.state === 'idle') {
      await spaceDive.setInputMode('voice');
      await spaceDive.startSession();
      return;
    }
    if (snap.inputMode === 'voice') {
      await spaceDive.setMuted(!snap.muted);
    } else {
      await spaceDive.setInputMode('voice');
    }
  };

  const handleStop = async () => {
    if (!snap) return;
    if (
      snap.state === 'acting' ||
      snap.state === 'thinking' ||
      snap.state === 'awaiting_confirm'
    ) {
      await spaceDive.interrupt('Stopped by user');
    } else {
      await spaceDive.stopSession('Session ended');
    }
  };

  if (!snap) return null;

  const isBusy = snap.state === 'thinking' || snap.state === 'acting';
  const isListening = snap.state === 'listening' && !snap.muted;
  const waveBars = [0.45, 0.85, 1.0, 0.72, 0.42];
  const slashSuggestions = filterSlashCommands(input);
  const timeline = snap.timeline ?? [];

  const shellContent = (
    <div className={`sd-hud-shell state-${snap.state} ${expanded ? 'expanded' : ''}`}>
      {/* Primary Machined Command Bar */}
      <div className="sd-hud-bar">
        <div
          className={`sd-orb state-${snap.state}`}
          title={`SpaceDive — ${snap.statusLine}`}
          aria-hidden="true"
        >
          <span className="sd-orb-ring" />
          <span className="sd-orb-core" />
        </div>

        {snap.inputMode === 'voice' && !snap.muted ? (
          <button
            type="button"
            className="sd-voice-strip"
            onClick={() => void spaceDive.setInputMode('text')}
            title="Switch to typing (Ctrl/Cmd+D)"
          >
            <span className="sd-waveform">
              {waveBars.map((scale, i) => {
                const h = isListening
                  ? Math.max(4, Math.round(6 + (micLevel > 0.04 ? micLevel : 0.48) * 14 * scale))
                  : 4;
                return (
                  <span
                    key={i}
                    className={`sd-wave-bar ${isListening ? 'live' : ''}`}
                    style={{ height: `${h}px`, animationDelay: `${i * 85}ms` }}
                  />
                );
              })}
            </span>
            <span className="sd-voice-status">
              {escNotice ? 'Stopped (Esc × 2)' : snap.statusLine}
            </span>
          </button>
        ) : (
          <form className="sd-input-form" onSubmit={(e) => void handleSubmit(e)}>
            <input
              ref={inputRef}
              id="spacedive-prompt-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isBusy
                  ? 'Steer or correct SpaceDive…'
                  : 'Ask anything or type "/" for commands…'
              }
              autoComplete="off"
              aria-label="Instruction for SpaceDive"
            />
            {input.trim() && (
              <button type="submit" className="sd-send-btn" aria-label="Send instruction">
                <Send size={13} />
              </button>
            )}
          </form>
        )}

        <div className="sd-bar-actions">
          <button
            type="button"
            className={`sd-mode-chip ${snap.mode === 'teach' ? 'teach' : 'act'}`}
            onClick={() => void spaceDive.setMode(snap.mode === 'act' ? 'teach' : 'act')}
            title="Toggle Act (control) vs Teach (annotations only)"
          >
            {snap.mode === 'act' ? <MousePointer2 size={11} /> : <Eye size={11} />}
            <span>{snap.mode === 'act' ? 'Act' : 'Teach'}</span>
          </button>

          <button
            type="button"
            className={`sd-icon-btn ${isListening ? 'mic-live' : ''}`}
            onClick={() => void handleVoiceToggle()}
            title={snap.muted ? 'Unmute microphone' : 'Toggle voice mode'}
            aria-label={snap.muted ? 'Unmute microphone' : 'Toggle voice mode'}
          >
            {snap.inputMode === 'voice' && !snap.muted ? <Mic size={14} /> : <MicOff size={14} />}
          </button>

          {(snap.state === 'acting' || snap.state === 'thinking' || snap.state === 'listening') && (
            <button
              type="button"
              className="sd-icon-btn stop"
              onClick={() => void handleStop()}
              title="Stop (Esc × 2)"
              aria-label="Stop SpaceDive"
            >
              <Square size={11} fill="currentColor" />
            </button>
          )}

          <button
            type="button"
            className="sd-icon-btn"
            onClick={toggleExpand}
            aria-label={expanded ? 'Collapse panel' : 'Expand session panel'}
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {/* Slash Command Autocomplete Palette */}
      {slashSuggestions.length > 0 && (
        <div className="sd-slash-pop" role="listbox" aria-label="Slash commands">
          {slashSuggestions.slice(0, 6).map((cmd) => (
            <button
              key={cmd.command}
              type="button"
              className="sd-slash-item"
              onClick={() => {
                setInput(cmd.usage.includes('<') ? `${cmd.command} ` : cmd.command);
                inputRef.current?.focus();
              }}
            >
              <span className="mono sd-slash-cmd">{cmd.usage}</span>
              <span className="sd-slash-desc">{cmd.description}</span>
            </button>
          ))}
        </div>
      )}

      {/* Expandable Multi-Tab Drawer */}
      {expanded && (
        <div className="sd-drawer">
          {/* Safety Review Gate */}
          {snap.pendingConfirmation && (
            <div className="sd-confirm-card" role="alertdialog" aria-label="Action review required">
              <div className="sd-confirm-head">
                <ShieldAlert size={14} />
                <span>Safety Review Gate</span>
              </div>
              <p className="sd-confirm-summary">{snap.pendingConfirmation.summary}</p>
              {snap.pendingConfirmation.risk.reason && (
                <p className="sd-confirm-reason">{snap.pendingConfirmation.risk.reason}</p>
              )}
              <div className="sd-confirm-actions">
                <button
                  type="button"
                  className="sd-btn-confirm"
                  onClick={() =>
                    void spaceDive.resolveConfirmation(snap.pendingConfirmation!.id, 'approve')
                  }
                >
                  Allow once
                </button>
                <button
                  type="button"
                  className="sd-btn-subtle"
                  onClick={() =>
                    void spaceDive.resolveConfirmation(
                      snap.pendingConfirmation!.id,
                      'approve_session',
                    )
                  }
                >
                  Allow session
                </button>
                <button
                  type="button"
                  className="sd-btn-deny"
                  onClick={() =>
                    void spaceDive.resolveConfirmation(snap.pendingConfirmation!.id, 'deny')
                  }
                >
                  Deny
                </button>
              </div>
            </div>
          )}

          {/* Drawer Tabs */}
          <div className="sd-tabs">
            <button
              type="button"
              className={drawerTab === 'session' ? 'active' : ''}
              onClick={() => setDrawerTab('session')}
            >
              <MessageSquare size={11} />
              <span>Session</span>
            </button>
            <button
              type="button"
              className={drawerTab === 'timeline' ? 'active' : ''}
              onClick={() => setDrawerTab('timeline')}
            >
              <Activity size={11} />
              <span>Timeline</span>
              <em className="mono">{timeline.length}</em>
            </button>
            <button
              type="button"
              className={drawerTab === 'macros' ? 'active' : ''}
              onClick={() => setDrawerTab('macros')}
            >
              <Sparkles size={11} />
              <span>Macros</span>
            </button>
          </div>

          {/* Tab Body */}
          {drawerTab === 'session' && (
            <div className="sd-transcript">
              {snap.transcript.map((entry) => (
                <div
                  key={entry.id}
                  className={`sd-msg role-${entry.role} ${entry.status ? `status-${entry.status}` : ''}`}
                >
                  <span>{entry.text}</span>
                </div>
              ))}
              <div ref={transcriptEndRef} />
            </div>
          )}

          {drawerTab === 'timeline' && (
            <div className="sd-timeline-list">
              {timeline.length === 0 ? (
                <div className="sd-empty-msg">No actions recorded yet.</div>
              ) : (
                timeline
                  .slice()
                  .reverse()
                  .map((ev) => (
                    <div key={ev.id} className={`sd-tl-item phase-${ev.phase} status-${ev.status}`}>
                      <span className="sd-tl-dot" />
                      <span className="sd-tl-text">{ev.label}</span>
                      {ev.durationMs !== undefined && (
                        <span className="sd-tl-ms mono">{ev.durationMs}ms</span>
                      )}
                    </div>
                  ))
              )}
            </div>
          )}

          {drawerTab === 'macros' && (
            <div className="sd-macro-list">
              {BUILTIN_MACROS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="sd-macro-card"
                  onClick={() => void runMacro(m.prompt, m.mode)}
                >
                  <div className="sd-macro-top">
                    <strong>{m.title}</strong>
                    <span className={`sd-macro-badge ${m.mode}`}>{m.mode}</span>
                  </div>
                  <p>{m.description}</p>
                </button>
              ))}
            </div>
          )}

          {/* Dual Speed + Utility Bar */}
          <div className="sd-drawer-footer">
            <div className="sd-speed-group">
              <div className="sd-seg" title="Action speed">
                {(['deliberate', 'balanced', 'fast'] as ActionSpeed[]).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    className={snap.actionSpeed === sp ? 'active' : ''}
                    onClick={() => void spaceDive.setSpeeds({ actionSpeed: sp })}
                  >
                    {sp[0].toUpperCase() + sp.slice(1)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`sd-fast-btn ${snap.modelSpeed === 'fastest' ? 'active' : ''}`}
                onClick={() =>
                  void spaceDive.setSpeeds({
                    modelSpeed: snap.modelSpeed === 'fastest' ? 'default' : 'fastest',
                  })
                }
                title="Model speed: Default vs Fastest"
              >
                <Zap size={10} />
                <span>{snap.modelSpeed === 'fastest' ? 'Fastest' : 'Default'}</span>
              </button>
            </div>

            <div className="sd-util-group">
              {snap.annotations.length > 0 && (
                <button
                  type="button"
                  className="sd-icon-btn sm"
                  onClick={() => void spaceDive.clearAnnotations()}
                  title="Clear overlay marks"
                  aria-label="Clear overlay marks"
                >
                  <Eraser size={12} />
                </button>
              )}
              <button
                type="button"
                className="sd-icon-btn sm"
                onClick={exportSessionReport}
                title="Export Markdown session report"
                aria-label="Export session report"
              >
                <Download size={12} />
              </button>
              <button
                type="button"
                className="sd-icon-btn sm"
                onClick={() =>
                  void spaceDive.setInputMode(snap.inputMode === 'voice' ? 'text' : 'voice')
                }
                title="Switch voice/text (Ctrl/Cmd+D)"
                aria-label="Switch voice or text"
              >
                {snap.inputMode === 'voice' ? <Keyboard size={12} /> : <Mic size={12} />}
              </button>
              <button
                type="button"
                className="sd-icon-btn sm"
                onClick={() => void spaceDive.openSettings()}
                title="Settings"
                aria-label="Open Settings"
              >
                <Settings size={12} />
              </button>
            </div>
          </div>

          {/* Telemetry Footer */}
          <div className="sd-meta-strip">
            <span className="sd-provider-label">
              {snap.activeProviderName.split(' ')[0]} · <span className="mono">{snap.activeModel}</span>
            </span>
            <span className="mono sd-meta-stats">
              {snap.lastLatencyMs ?? 0}ms · ${(snap.estimatedCostUsd ?? 0).toFixed(4)} · {snap.stepCount} steps
            </span>
          </div>
        </div>
      )}
    </div>
  );

  if (isElectronEnv) {
    return shellContent;
  }

  return (
    <div className="sd-studio-stage">
      {/* Subtle ambient background light (cool + warm neutral, zero purple cliché) */}
      <div className="sd-ambient-glow" aria-hidden="true" />

      <div className="sd-studio-main">
        <StudioSandbox
          studio={studio}
          onChange={(patch) => setStudio((prev) => ({ ...prev, ...patch }))}
          onAskSpaceDive={(prompt) => {
            setDrawerTab('session');
            void spaceDive.sendUserText(prompt, 'text');
          }}
          onSpotlightTarget={(_sel, label) => {
            void spaceDive.sendUserText(`/spotlight ${label}`, 'text');
          }}
        />

        {/* Quick-launch Macro Dock beneath Luma Studio */}
        <div className="sd-quick-dock" role="toolbar" aria-label="SpaceDive quick actions">
          <button
            type="button"
            id="dock-spotlight-btn"
            onClick={() => void runMacro('Teach me how to add a layer mask', 'teach')}
          >
            <Eye size={13} />
            <span>Spotlight Mask</span>
          </button>
          <button
            type="button"
            id="dock-grade-btn"
            onClick={() => void runMacro('Apply warm golden color grade', 'act')}
          >
            <Play size={13} />
            <span>Auto Grade</span>
          </button>
          <button
            type="button"
            id="dock-safety-btn"
            onClick={() => void runMacro('Delete permanently selected timeline clip', 'act')}
          >
            <ShieldAlert size={13} />
            <span>Test Safety Gate</span>
          </button>
          <button
            type="button"
            id="dock-amber-btn"
            onClick={() => void spaceDive.sendUserText('/note amber', 'text')}
          >
            <Sparkles size={13} />
            <span>Amber Notes</span>
          </button>
          <button
            type="button"
            id="dock-clear-btn"
            onClick={() => void spaceDive.clearAnnotations()}
          >
            <Eraser size={13} />
            <span>Clear</span>
          </button>
        </div>
      </div>

      <OverlayLayer
        annotations={snap.annotations}
        cursor={snap.cursor}
        onDismiss={(id) => void spaceDive.dismissAnnotation(id)}
      />

      <div className="sd-preview-hud-anchor">{shellContent}</div>
    </div>
  );
}
