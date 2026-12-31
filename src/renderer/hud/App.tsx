import { DEFAULT_SETTINGS, HUD_WIDTH_PX } from '@shared/defaults';
import { BUILTIN_MACROS } from '@shared/macros';
import { filterSlashCommands } from '@shared/slash';
import type { AccentPreset, ActionSpeed, HudAppearance, MascotConfig, ProviderProfile, SessionSnapshot, ThemeMode, UpdateCheckResult } from '@shared/types';
import {
  Activity,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Command,
  Download,
  Eraser,
  Eye,
  EyeOff,
  MessageSquare,
  Mic,
  MicOff,
  Palette,
  Play,
  Power,
  RotateCcw,
  Settings,
  Square,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBytes, resolveSpeechRoute, type SpeechEngine, type TinyAsrPackDef } from '@shared/tinyasr';
import { AudioEngine, speakTextFallback } from '../lib/audio';
import { isElectronEnv, onPreviewAction, spaceDive } from '../lib/bridge';
import { TinyAsrClient } from '../lib/tinyasr-client';
import { applyTheme } from '../lib/theme';
import { FlameSkullCanvas } from '../components/FlameSkullCanvas';
import { MarkdownText } from '../components/MarkdownText';
import { OpticalOrb } from '../components/OpticalOrb';
import { OverlayLayer } from '../overlay/OverlayLayer';
import { StudioSandbox, type StudioState } from './StudioSandbox';

type DrawerTab = 'session' | 'timeline' | 'macros';

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface HudStepPillProps {
  snap: SessionSnapshot;
  escNotice?: boolean;
  isBusy?: boolean;
  expanded?: boolean;
  onExpand?: () => void;
  onStop: () => void;
  onExtendSteps: () => void;
  onResume: () => void;
  onRetryTurn: () => void;
  onRetryVoice: () => void;
  onOpenSettings: () => void;
}

/**
 * Ultra-minimal Skydive-style live whisper stream directly below the Fire Mascot.
 * Shows live step progress + elapsed timer, streamed status text, icon-only Stop button (when active),
 * and Expand chevron (plus contextual Resume after Deny/Takeover or single Retry after failure).
 */
export function HudStepPill({
  snap,
  escNotice = false,
  isBusy = false,
  expanded = false,
  onExpand,
  onStop,
  onExtendSteps,
  onResume,
  onRetryTurn,
  onRetryVoice,
  onOpenSettings,
}: HudStepPillProps) {
  const isListening = snap.state === 'listening' && !snap.muted;
  const [stepElapsedMs, setStepElapsedMs] = useState(0);

  useEffect(() => {
    if (!isBusy || !snap.stepStartedAt) {
      setStepElapsedMs(0);
      return;
    }
    const update = () => setStepElapsedMs(Math.max(0, Date.now() - snap.stepStartedAt!));
    update();
    const id = setInterval(update, 120);
    return () => clearInterval(id);
  }, [isBusy, snap.stepStartedAt]);

  const whisperText = escNotice
    ? 'Stopped'
    : snap.queuedPrompt
      ? snap.queuedPrompt
      : snap.streamingText
        ? snap.streamingText.trim().slice(-84)
        : snap.statusLine || (isListening ? 'Listening…' : 'Ready');

  const stepLabel =
    isBusy && snap.activeStepNumber
      ? `Step ${snap.activeStepNumber} · ${(stepElapsedMs / 1000).toFixed(1)}s`
      : null;

  const answeredFallback =
    snap.activeProviderAnswered && snap.activeProviderAnswered !== snap.activeProviderName
      ? snap.activeProviderAnswered
      : null;

  return (
    <div className={`sd-step-pill state-${snap.state}`} role="status" aria-live="polite">
      {stepLabel && (
        <span className="sd-step-timer mono" aria-label={stepLabel}>
          {stepLabel}
        </span>
      )}
      <span className="sd-step-text">{whisperText}</span>
      {answeredFallback && !isBusy && (
        <span className="sd-step-provider-chip" title={`Answered via ${answeredFallback}`}>
          {answeredFallback}
        </span>
      )}
      {(isBusy || isListening) && (
        <button
          type="button"
          className="sd-step-stop"
          onClick={onStop}
          title="Stop (Esc × 2)"
          aria-label="Stop"
        >
          <Square size={9} fill="currentColor" strokeWidth={0} />
        </button>
      )}
      {snap.taskCapReached && (
        <button type="button" onClick={onExtendSteps}>
          Continue (+25)
        </button>
      )}
      {!snap.taskCapReached && snap.state === 'paused' && snap.canResume && (
        <button type="button" onClick={onResume}>
          Resume
        </button>
      )}
      {snap.voiceError ? (
        <button type="button" onClick={onRetryVoice}>
          Retry
        </button>
      ) : snap.canRetry ? (
        <button type="button" onClick={onRetryTurn}>
          Retry
        </button>
      ) : snap.lastError ? (
        <button type="button" onClick={onOpenSettings}>
          Settings
        </button>
      ) : null}
      {onExpand && (
        <button
          type="button"
          className="sd-step-expand"
          onClick={onExpand}
          title={expanded ? 'Collapse' : 'Expand & Settings'}
          aria-label={expanded ? 'Collapse panel' : 'Expand controls and settings'}
        >
          {expanded ? <ChevronUp size={12} strokeWidth={2} /> : <ChevronDown size={12} strokeWidth={2} />}
        </button>
      )}
    </div>
  );
}

export function HudApp() {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  // Default to the sleek Skydive-style compact floating bar in BOTH Electron and preview!
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewOffset, setPreviewOffset] = useState({ x: 0, y: 0 });
  const [inputFocused, setInputFocused] = useState(false);
  const [previewHidden, setPreviewHidden] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('session');
  const [input, setInput] = useState('');
  const [slashIdx, setSlashIdx] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [vadSpeaking, setVadSpeaking] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [escNotice, setEscNotice] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>('system');
  const [accentPreset, setAccentPreset] = useState<AccentPreset>('monochrome');
  const [hudAppearance, setHudAppearance] = useState<HudAppearance>(DEFAULT_SETTINGS.hudAppearance!);
  const [mascot, setMascot] = useState<MascotConfig>(DEFAULT_SETTINGS.mascot!);
  const [providers, setProviders] = useState<ProviderProfile[]>(DEFAULT_SETTINGS.providers);
  const [activeProviderId, setActiveProviderId] = useState<string>(DEFAULT_SETTINGS.activeProviderId);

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
  const tinyAsrClientRef = useRef<TinyAsrClient | null>(null);
  const [speechEngine, setSpeechEngine] = useState<SpeechEngine | undefined>(undefined);
  const [tinyAsrLanguage, setTinyAsrLanguage] = useState<string>('en');
  const [tinyAsrUsePara, setTinyAsrUsePara] = useState<boolean>(false);
  const [tinyAsrPartial, setTinyAsrPartial] = useState<string>('');
  const [tinyAsrCommitted, setTinyAsrCommitted] = useState<string>('');
  const [tinyAsrNotice, setTinyAsrNotice] = useState<{
    kind: 'download' | 'error';
    message: string;
    pack?: TinyAsrPackDef;
  } | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shrinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragMovedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const voiceErrorLockRef = useRef(false);
  const lastEscRef = useRef(0);
  const escTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapRef = useRef<SessionSnapshot | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  snapRef.current = snap;

  const lastSentHeightRef = useRef<number>(0);
  const resizeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncHudHeight = useCallback(() => {
    if (!isElectronEnv || !shellRef.current) return;
    if (resizeDebounceRef.current) clearTimeout(resizeDebounceRef.current);
    resizeDebounceRef.current = setTimeout(() => {
      if (!shellRef.current) return;
      const nextH = Math.ceil(shellRef.current.getBoundingClientRect().height + 20);
      if (Math.abs(nextH - lastSentHeightRef.current) <= 7) return;
      lastSentHeightRef.current = nextH;
      void spaceDive.setHudHeight(nextH);
    }, 80);
  }, []);

  useEffect(() => {
    const sync = (s: {
      theme: ThemeMode;
      accentPreset?: AccentPreset;
      hudAppearance?: HudAppearance;
      mascot?: MascotConfig;
      providers?: ProviderProfile[];
      activeProviderId?: string;
      speechEngine?: SpeechEngine;
      tinyAsrLanguage?: string;
      tinyAsrUsePara?: boolean;
    }) => {
      setTheme(s.theme);
      setAccentPreset(s.accentPreset ?? 'monochrome');
      if (s.hudAppearance) setHudAppearance(s.hudAppearance);
      if (s.mascot) setMascot(s.mascot);
      if (Array.isArray(s.providers)) setProviders(s.providers);
      if (s.activeProviderId) setActiveProviderId(s.activeProviderId);
      setSpeechEngine(s.speechEngine);
      if (s.tinyAsrLanguage) setTinyAsrLanguage(s.tinyAsrLanguage);
      if (typeof s.tinyAsrUsePara === 'boolean') setTinyAsrUsePara(s.tinyAsrUsePara);
    };
    void spaceDive.getSnapshot().then(setSnap);
    void spaceDive.getSettings().then((s) => {
      sync(s);
      if (typeof s.hudExpanded === 'boolean') setExpanded(s.hudExpanded);
    });

    const offSnap = spaceDive.onSnapshot(setSnap);
    const offSettings = spaceDive.onSettings(sync);
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        void spaceDive.openSettings();
      } else if (!isElectronEnv && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setPreviewHidden((v) => !v);
      }
    };
    window.addEventListener('keydown', onShortcut);
    const offAudio = spaceDive.onAudioOutput((pcm, rate) => {
      if (!audioRef.current) audioRef.current = new AudioEngine();
      audioRef.current.playPcm16(pcm, rate);
    });
    const offSpeak = spaceDive.onSpeakText((txt) => speakTextFallback(txt));
    const offStopAudio = spaceDive.onStopAudio(() => {
      audioRef.current?.stopPlayback();
    });
    const offEsc = spaceDive.onTriggerEscape(() => {
      setEscNotice(true);
      if (escTimerRef.current) clearTimeout(escTimerRef.current);
      escTimerRef.current = setTimeout(() => setEscNotice(false), 1600);
    });
    const offUpdate = spaceDive.onUpdateAvailable((info) => {
      if (info.status === 'available') setUpdateInfo(info);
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
      window.removeEventListener('keydown', onShortcut);
      offSnap();
      offSettings();
      offAudio();
      offSpeak();
      offStopAudio();
      offEsc();
      offUpdate();
      offPreview();
      if (escTimerRef.current) clearTimeout(escTimerRef.current);
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      if (shrinkTimerRef.current) clearTimeout(shrinkTimerRef.current);
      if (resizeDebounceRef.current) clearTimeout(resizeDebounceRef.current);
      audioRef.current?.dispose();
    };
  }, []);

  useEffect(() => applyTheme(theme, accentPreset), [theme, accentPreset]);

  // Dynamically resize Electron HUD window to fit logo pill, chatbar, step pill, slash popup, safety gate, or expanded drawer.
  useEffect(() => {
    if (!isElectronEnv || !shellRef.current) return;
    const ro = new ResizeObserver(() => syncHudHeight());
    ro.observe(shellRef.current);
    syncHudHeight();
    return () => ro.disconnect();
  }, [snap !== null, syncHudHeight]);

  // Force an extra bounds resync after collapse/expand CSS transitions settle so
  // no stale transparent hit-test area ever blocks clicks beneath the HUD.
  useEffect(() => {
    if (!isElectronEnv) return;
    const raf = requestAnimationFrame(() => syncHudHeight());
    if (shrinkTimerRef.current) clearTimeout(shrinkTimerRef.current);
    shrinkTimerRef.current = setTimeout(() => {
      syncHudHeight();
    }, 220);
    return () => cancelAnimationFrame(raf);
  }, [expanded, hovered, inputFocused, snap?.pendingConfirmation, snap?.statusLine, syncHudHeight]);

  useEffect(() => {
    if (expanded && drawerTab === 'session') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [snap?.transcript.length, expanded, drawerTab]);

  const [confirmRemainSec, setConfirmRemainSec] = useState<number | null>(null);

  useEffect(() => {
    const exp = snap?.pendingConfirmation?.expiresAt;
    if (!exp) {
      setConfirmRemainSec(null);
      return;
    }
    const tick = () => {
      setConfirmRemainSec(Math.max(0, Math.ceil((exp - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [snap?.pendingConfirmation?.id, snap?.pendingConfirmation?.expiresAt]);

  // Renderer-side keyboard shortcuts + printable keystroke capture so typing while
  // collapsed to the mascot (after finish/idle/pause) is NEVER silently dropped.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isElectronEnv && e.key === 'Escape' && !e.repeat) {
        const now = Date.now();
        if (now - lastEscRef.current <= 1000 && lastEscRef.current > 0) {
          lastEscRef.current = 0;
          void spaceDive.interrupt('Stopped (Esc × 2)');
          setEscNotice(true);
          if (escTimerRef.current) clearTimeout(escTimerRef.current);
          escTimerRef.current = setTimeout(() => setEscNotice(false), 1600);
        } else {
          lastEscRef.current = now;
        }
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const cur = snapRef.current;
        if (cur) void spaceDive.setInputMode(cur.inputMode === 'voice' ? 'text' : 'voice');
      } else if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.length === 1 &&
        document.activeElement !== inputRef.current &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        // Auto-expand the chatbar and capture the typed character into the prompt box.
        e.preventDefault();
        setHovered(true);
        setInput((prev) => prev + e.key);
        setTimeout(() => inputRef.current?.focus(), 20);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Mic capture lifecycle: honors strict fallback order
  // 1) TinyASR (offline WASM Web Worker, 16 kHz Float32 transferable chunks)
  // 2) Provider realtime (unchanged WebSocket streaming)
  // 3) Cloud STT endpoint (only if explicitly configured)
  useEffect(() => {
    if (!snap) return;
    const shouldRecord =
      snap.inputMode === 'voice' &&
      !snap.muted &&
      !snap.voiceError &&
      !voiceErrorLockRef.current &&
      snap.state !== 'idle' &&
      snap.state !== 'error' &&
      isElectronEnv;
    if (!shouldRecord) {
      audioRef.current?.stopMic();
      tinyAsrClientRef.current?.cancel();
      setTinyAsrPartial('');
      setTinyAsrCommitted('');
      setMicLevel(0);
      setVadSpeaking(false);
      return;
    }

    let cancelled = false;
    if (!audioRef.current) audioRef.current = new AudioEngine();
    const handleMicError = (err: unknown) => {
      // Lock out automatic retry loops until the user explicitly clicks Retry or the mic button.
      if (voiceErrorLockRef.current || cancelled) return;
      voiceErrorLockRef.current = true;
      audioRef.current?.stopMic();
      tinyAsrClientRef.current?.cancel();
      setTinyAsrPartial('');
      setTinyAsrCommitted('');
      setMicLevel(0);
      setVadSpeaking(false);
      const msg =
        err instanceof Error
          ? err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Allow mic access in OS Privacy settings.'
            : err.name === 'NotFoundError'
              ? 'No microphone detected.'
              : err.message
          : String(err);
      void spaceDive.reportVoiceError(msg);
      // Restore text prompt focus cleanly so user can type immediately.
      setHovered(true);
      setTimeout(() => inputRef.current?.focus(), 40);
    };

    const startVoicePipeline = async () => {
      const activeProf = providers.find((p) => p.id === activeProviderId);
      const status = spaceDive.tinyAsrGetStatus ? await spaceDive.tinyAsrGetStatus().catch(() => null) : null;
      if (cancelled) return;

      const route = resolveSpeechRoute({
        configuredEngine: speechEngine,
        language: tinyAsrLanguage,
        installedPackIds: status?.installedPacks.map((p) => p.id) ?? [],
        vadDownloaded: Boolean(status?.vadDownloaded),
        isRealtimeProvider: Boolean(snap.isRealtime),
        hasCloudSttConfig: Boolean(activeProf?.sttBaseUrl?.trim()),
      });

      if (route.engine === 'tinyasr-needs-download') {
        setTinyAsrNotice({
          kind: 'download',
          pack: route.pack,
          message: `Download ${route.pack.label} (${formatBytes(route.pack.sizeBytes)}) for offline speech — audio never leaves this computer.`,
        });
        setHovered(true);
        return;
      }

      if (route.engine === 'none') {
        handleMicError(new Error(route.reason));
        return;
      }

      setTinyAsrNotice(null);

      if (route.engine === 'tinyasr' && spaceDive.tinyAsrLoadPack) {
        try {
          const bytes = await spaceDive.tinyAsrLoadPack(route.packId, tinyAsrUsePara);
          if (cancelled) return;
          if (!tinyAsrClientRef.current) {
            tinyAsrClientRef.current = new TinyAsrClient({
              onPartial: (text) => setTinyAsrPartial(text),
              onCommit: (full) => {
                setTinyAsrCommitted(full);
                setTinyAsrPartial('');
              },
              onFinal: (text) => {
                setTinyAsrCommitted('');
                setTinyAsrPartial('');
                if (text.trim()) {
                  void spaceDive.sendUserText(text.trim(), 'voice');
                }
              },
              onError: (message) => {
                setTinyAsrNotice({
                  kind: 'error',
                  message: `TinyASR error: ${message}`,
                });
              },
            });
          }
          await tinyAsrClientRef.current.ensurePackLoaded(bytes);
          if (cancelled) return;

          tinyAsrClientRef.current.startSession(route.packId, route.language, snap.activeProviderName);
          await audioRef.current!.startFloat32Mic({
            sampleRate: 16000,
            onLevel: (lvl) => {
              setMicLevel(lvl);
              setVadSpeaking(lvl > 0.14);
            },
            onFloatChunk: (samples, actualRate) => {
              tinyAsrClientRef.current?.pushPreRoll(samples);
              tinyAsrClientRef.current?.pushAudio(samples, actualRate);
            },
          });
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err);
          setTinyAsrNotice({ kind: 'error', message: `TinyASR failed to load: ${msg}` });
          setHovered(true);
        }
        return;
      }

      if (route.engine === 'realtime') {
        const targetRate = /gemini/i.test(snap.activeProviderName) ? 16000 : 24000;
        await audioRef.current!.startMic({
          sampleRate: targetRate,
          onLevel: setMicLevel,
          onPcmChunk: (b64, actualRate) => void spaceDive.sendAudioChunk(b64, actualRate),
        });
        return;
      }

      // route.engine === 'cloud-stt'
      await audioRef.current!.startSttMic({
        sampleRate: 16000,
        onLevel: setMicLevel,
        onSpeakingChange: setVadSpeaking,
        onUtterance: (pcmB64, actualRate) => {
          setVoiceTranscribing(true);
          void spaceDive
            .transcribeUtterance(pcmB64, actualRate)
            .finally(() => setVoiceTranscribing(false));
        },
      });
    };

    void startVoicePipeline().catch(handleMicError);
    return () => {
      cancelled = true;
    };
  }, [snap?.inputMode, snap?.muted, snap?.voiceError, snap?.state, snap?.isRealtime, snap?.activeProviderName, speechEngine, tinyAsrLanguage, tinyAsrUsePara, activeProviderId, providers]);

  const slashSuggestions = filterSlashCommands(input);

  useEffect(() => {
    setSlashIdx(0);
  }, [input]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text) return;
    if (/^\/export\b/i.test(text)) {
      setInput('');
      exportSessionReport();
      return;
    }
    setInput('');
    // Release focus immediately so shortcuts/typing (e.g. Ctrl+L, URLs) go to the target app, not SpaceDive's chat input.
    if (!text.startsWith('/')) {
      inputRef.current?.blur();
      setInputFocused(false);
    }
    try {
      await spaceDive.sendUserText(text, 'text');
    } catch {
      setInput(text);
      setHovered(true);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter submits explicitly: implicit form submission does not fire
    // reliably in the Electron HUD, so don't rely on it.
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
      return;
    }
    if (slashSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSlashIdx((i) => (i + 1) % slashSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSlashIdx((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const pick = slashSuggestions[slashIdx] ?? slashSuggestions[0];
      setInput(pick.usage.includes('<') ? `${pick.command} ` : pick.command);
    } else if (e.key === 'Escape') {
      setInput('');
    }
  };

  const runMacro = async (prompt: string, mode: 'act' | 'teach') => {
    await spaceDive.setMode(mode);
    setDrawerTab('session');
    await spaceDive.sendUserText(prompt, 'text');
  };

  const exportSessionReport = () => {
    if (!snap) return;
    const costLabel = snap.costIsFree
      ? '$0.00 (free)'
      : snap.costKnown
        ? `$${(snap.estimatedCostUsd ?? 0).toFixed(4)}`
        : 'unknown (set pricing in Settings)';
    const md = [
      `# SpaceDive Session Report`,
      `- **Provider:** ${snap.activeProviderName} (\`${snap.activeModel}\`)`,
      `- **Steps:** ${snap.stepCount} · **Elapsed:** ${formatElapsed(snap.elapsedSec)}`,
      `- **Estimated Cost:** ${costLabel}`,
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
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleVoiceToggle = async () => {
    if (!snap) return;
    // User explicitly requested voice or clicked Retry — release any previous mic error lock.
    voiceErrorLockRef.current = false;
    if (snap.state === 'idle' || snap.state === 'error' || snap.voiceError) {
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
    tinyAsrClientRef.current?.cancel();
    setTinyAsrPartial('');
    setTinyAsrCommitted('');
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

  // Real OS mouse hit-test sync for transparent Electron HUD window:
  // Electron forwards mousemove even while ignoreMouseEvents(true, { forward: true }) is active,
  // so checking elementFromPoint immediately enables clicks on the Fire Mascot & expand chevron!
  const lastInteractiveRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!isElectronEnv) return;
    const syncInteractiveAt = (clientX: number, clientY: number) => {
      if (isDraggingRef.current) {
        if (lastInteractiveRef.current !== true) {
          lastInteractiveRef.current = true;
          void spaceDive.setHudInteractive(true);
        }
        return;
      }
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      const hit = Boolean(
        el?.closest('.sd-hud-shell, .sd-logo-dock, .sd-step-pill, .sd-step-expand, .sd-step-stop, .sd-hud-bar, .sd-drawer, .sd-confirm-card, .sd-slash-pop, .sd-crash-banner'),
      );
      if (lastInteractiveRef.current !== hit) {
        lastInteractiveRef.current = hit;
        void spaceDive.setHudInteractive(hit);
      }
    };
    const onWinMouseMove = (ev: MouseEvent) => syncInteractiveAt(ev.clientX, ev.clientY);
    window.addEventListener('mousemove', onWinMouseMove, { passive: true });
    return () => window.removeEventListener('mousemove', onWinMouseMove);
  }, []);

  const dragBarOpenLockRef = useRef<boolean | null>(null);

  if (!snap) return null;

  const isBusy =
    snap.state === 'thinking' ||
    snap.state === 'acting' ||
    snap.state === 'awaiting_confirm';
  const isListening = snap.state === 'listening' && !snap.muted;
  const waveBars = [0.42, 0.85, 1.0, 0.72, 0.42];
  const timeline = snap.timeline ?? [];

  const hudWidth = HUD_WIDTH_PX[hudAppearance.width] ?? HUD_WIDTH_PX.slim;
  const rawOpacity = Math.max(0.6, Math.min(0.99, hudAppearance.opacity ?? 0.88));
  // Keep crisp frosted readability over busy dark apps (Discord/IDEs) while still honoring user opacity slider.
  const hudOpacity = Math.min(0.98, Math.max(0.76, rawOpacity + 0.08));
  const hudBgStyle =
    theme === 'light' || (theme === 'system' && typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches)
      ? `rgba(255, 255, 255, ${hudOpacity})`
      : `rgba(14, 14, 17, ${hudOpacity})`;

  const autoCollapse = hudAppearance.autoCollapse !== false;
  const computedBarOpen =
    !autoCollapse ||
    hovered ||
    expanded ||
    inputFocused ||
    Boolean(input.trim()) ||
    slashSuggestions.length > 0 ||
    Boolean(snap.pendingConfirmation) ||
    Boolean(snap.taskCapReached) ||
    Boolean(snap.canResume) ||
    Boolean(snap.voiceError) ||
    Boolean(snap.queuedPrompt);
  // Keep HUD shape locked during drag so grabbing the centered mascot never morphs into a wide bar mid-drag!
  const barOpen =
    isDragging && dragBarOpenLockRef.current !== null ? dragBarOpenLockRef.current : computedBarOpen;

  // In Skydive resting mode (!barOpen), ALWAYS show the clean whisper pill below the Fire Mascot
  // with live text + Stop (when active) + Expand. Hide when expanded drawer or confirmation is open.
  const showStepBelow =
    !snap.pendingConfirmation &&
    slashSuggestions.length === 0 &&
    (Boolean(snap.canResume) ||
      Boolean(snap.voiceError) ||
      Boolean(snap.taskCapReached) ||
      !barOpen ||
      (!expanded && (isBusy || isListening || (snap.statusLine !== 'Ready' && Boolean(snap.statusLine)))));

  const startHudDrag = (e: React.PointerEvent, allowOnInteractive = false) => {
    if (e.button !== 0) return;
    if (!allowOnInteractive) {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, input, textarea, select, form, a')) return;
    }
    // Prevent Chromium text selection / ghost drag images while dragging the floating bar.
    e.preventDefault();

    const captureTarget = e.currentTarget as HTMLElement | null;
    const pointerId = e.pointerId;
    try {
      captureTarget?.setPointerCapture?.(pointerId);
    } catch {
      // Ignore synthetic events without active pointerId
    }

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    const basePreviewOffset = { ...previewOffset };
    let moved = false;
    let rafId: number | null = null;
    let pendingPreviewPos: { x: number; y: number } | null = null;
    dragMovedRef.current = false;
    dragBarOpenLockRef.current = barOpen;
    isDraggingRef.current = true;
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (isElectronEnv) void spaceDive.setHudInteractive(true);

    const onMove = (ev: PointerEvent) => {
      const totalDist = Math.hypot(ev.screenX - startScreenX, ev.screenY - startScreenY);
      if (!moved && totalDist > 6) {
        moved = true;
        dragMovedRef.current = true;
        setIsDragging(true);
        if (isElectronEnv) {
          if (spaceDive.startHudDrag) {
            // Native 120Hz cursor-anchored drag anchored to exact pointerdown grab pixel (zero slip / zero drift).
            spaceDive.startHudDrag(startClientX, startClientY);
          } else {
            void spaceDive.moveHudBy(ev.screenX - startScreenX, ev.screenY - startScreenY, false);
          }
        }
      }
      if (moved && !isElectronEnv) {
        pendingPreviewPos = {
          x: basePreviewOffset.x + (ev.clientX - startClientX),
          y: basePreviewOffset.y + (ev.clientY - startClientY),
        };
        if (rafId === null) {
          rafId = requestAnimationFrame(() => {
            rafId = null;
            if (pendingPreviewPos) {
              setPreviewOffset(pendingPreviewPos);
            }
          });
        }
      }
    };

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      try {
        if (captureTarget?.hasPointerCapture?.(pointerId)) {
          captureTarget.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors
      }
      isDraggingRef.current = false;
      dragBarOpenLockRef.current = null;
      setIsDragging(false);
      if (moved && isElectronEnv) {
        if (spaceDive.endHudDrag) {
          spaceDive.endHudDrag(true);
        } else {
          void spaceDive.moveHudBy(0, 0, true);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const handleShellEnter = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    // Keep interactive hit-testing on in Electron, and cancel collapse if the bar is already open.
    // Do NOT auto-morph the compact Fire Mascot into the 368px bar on hover, because morphing shifts
    // the mascot away from the user's cursor right before they grab it to drag! Click opens the bar.
    if (barOpen) {
      setHovered(true);
    }
    if (isElectronEnv) {
      lastInteractiveRef.current = true;
      void spaceDive.setHudInteractive(true);
    }
  };

  const handleShellLeave = () => {
    if (isDraggingRef.current || isDragging) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      if (isDraggingRef.current) return;
      setHovered(false);
    }, 240);
    if (isElectronEnv) {
      lastInteractiveRef.current = false;
      void spaceDive.setHudInteractive(false);
    }
  };

  if (previewHidden && !isElectronEnv) {
    return (
      <div className="sd-studio-stage">
        <div className="sd-hidden-toast">
          SpaceDive chatbar hidden — press <kbd>Ctrl/⌘ + Shift + H</kbd> to bring it back
        </div>
      </div>
    );
  }

  const useMascotEmblem = hudAppearance.emblem !== 'orb';
  const toggleExpanded = () =>
    setExpanded((v) => {
      const next = !v;
      if (next) {
        setHovered(true);
        if (isElectronEnv) {
          lastInteractiveRef.current = true;
          void spaceDive.setHudInteractive(true);
        }
      }
      void spaceDive.setHudExpanded(next);
      void spaceDive.updateSettings({ hudExpanded: next });
      return next;
    });

  const shellContent = (
    <div
      ref={shellRef}
      className={`sd-hud-shell state-${snap.state} ${expanded ? 'expanded' : 'compact'} ${barOpen ? 'bar-open' : 'bar-logo'} ${isDragging ? 'is-dragging' : ''} corner-${hudAppearance.corner}`}
      style={{
        width: barOpen ? `${hudWidth}px` : 'auto',
        ['--bg-hud' as string]: hudBgStyle,
      }}
      onMouseEnter={handleShellEnter}
      onMouseLeave={handleShellLeave}
    >
      {!barOpen ? (
        /* Skydive-minimal floating Fire Mascot (or optional Optical Orb) — zero blinking dots */
        <button
          type="button"
          className={`sd-logo-dock ${useMascotEmblem ? `sd-mascot-dock ${mascot.flameOff ? 'core-only' : ''}` : 'sd-orb-dock'} state-${snap.state}`}
          onPointerDown={(e) => startHudDrag(e, true)}
          onClick={() => {
            if (dragMovedRef.current) {
              dragMovedRef.current = false;
              return;
            }
            setHovered(true);
            if (isElectronEnv) {
              lastInteractiveRef.current = true;
              void spaceDive.setHudInteractive(true);
            }
            setTimeout(() => inputRef.current?.focus(), 40);
          }}
          onFocus={(e) => {
            if (!isDraggingRef.current && e.currentTarget.matches(':focus-visible')) {
              setHovered(true);
            }
          }}
          title={`SpaceDive — ${snap.statusLine} (drag to move · click to type)`}
          aria-label="SpaceDive — drag to move, click to type"
        >
          {useMascotEmblem ? (
            <span className="sd-mascot-badge-inner" aria-hidden="true">
              <FlameSkullCanvas config={mascot} variant="badge" activeState={snap.state} />
            </span>
          ) : (
            <OpticalOrb state={snap.state} size={28} micLevel={micLevel} />
          )}
        </button>
      ) : (
        /* Ultra-minimal floating command capsule — Mascot + prompt + icon-only Stop + Expand */
        <div className="sd-hud-bar" onPointerDown={(e) => startHudDrag(e, false)}>
          <div
            className={`sd-orb-handle ${useMascotEmblem ? 'sd-mascot-handle' : ''} state-${snap.state}`}
            onPointerDown={(e) => startHudDrag(e, true)}
            title={`SpaceDive — ${snap.statusLine} (drag to move anywhere)`}
            role="status"
            aria-label={`SpaceDive status: ${snap.statusLine}`}
          >
            {useMascotEmblem ? (
              <FlameSkullCanvas config={mascot} variant="avatar" activeState={snap.state} />
            ) : (
              <OpticalOrb state={snap.state} size={26} micLevel={micLevel} />
            )}
          </div>

          {snap.inputMode === 'voice' && !snap.muted ? (
            <button
              type="button"
              className="sd-voice-strip"
              onClick={() => void spaceDive.setInputMode('text')}
              title="Switch to typing (Ctrl/Cmd+Shift+D)"
              aria-label="Listening in voice mode. Click to switch to typing."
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
                {escNotice ? (
                  'Stopped'
                ) : tinyAsrCommitted || tinyAsrPartial ? (
                  <>
                    {tinyAsrCommitted && <span>{tinyAsrCommitted} </span>}
                    {tinyAsrPartial && <span style={{ opacity: 0.55 }}>{tinyAsrPartial}</span>}
                  </>
                ) : voiceTranscribing ? (
                  'Listening…'
                ) : vadSpeaking ? (
                  'Hearing you…'
                ) : (
                  snap.statusLine
                )}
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
                onKeyDown={handleInputKeyDown}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                placeholder={
                  escNotice
                    ? 'Stopped'
                    : snap.pendingConfirmation
                      ? 'Type allow, allow this task, or deny…'
                      : isBusy
                        ? 'Steer or redirect…'
                        : 'Ask SpaceDive…'
                }
                autoComplete="off"
                aria-label="Instruction for SpaceDive"
              />
              {input.trim() && (
                <button type="submit" className="sd-send-btn" aria-label="Send instruction">
                  <ArrowUp size={12} strokeWidth={2.4} />
                </button>
              )}
            </form>
          )}

          <div className="sd-bar-actions">
            {(isBusy || isListening) && (
              <button
                type="button"
                className="sd-bar-stop-pill"
                onClick={() => void handleStop()}
                title="Stop (Esc × 2)"
                aria-label="Stop"
              >
                <Square size={9.5} fill="currentColor" strokeWidth={0} />
              </button>
            )}

            <button
              type="button"
              className="sd-icon-btn"
              onClick={toggleExpanded}
              title={expanded ? 'Collapse' : 'Expand & Settings'}
              aria-label={expanded ? 'Collapse panel' : 'Expand controls and settings'}
            >
              {expanded ? <ChevronUp size={14} strokeWidth={1.75} /> : <ChevronDown size={14} strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      )}

      {tinyAsrNotice && (
        <div className="sd-crash-banner" role="alert">
          <span>{tinyAsrNotice.message}</span>
          {tinyAsrNotice.kind === 'download' && tinyAsrNotice.pack && spaceDive.tinyAsrDownloadPack ? (
            <button
              type="button"
              onClick={() => {
                const packId = tinyAsrNotice.pack!.id;
                setTinyAsrNotice({ kind: 'download', message: `Downloading ${tinyAsrNotice.pack!.label}…` });
                void spaceDive
                  .tinyAsrDownloadPack!(packId, tinyAsrUsePara)
                  .then(() => setTinyAsrNotice(null))
                  .catch((err) =>
                    setTinyAsrNotice({
                      kind: 'error',
                      message: `Download failed: ${err instanceof Error ? err.message : String(err)}`,
                    }),
                  );
              }}
            >
              Download
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                const fallbackEngine: SpeechEngine = snap.isRealtime ? 'realtime' : 'cloud-stt';
                setTinyAsrNotice(null);
                void spaceDive.updateSettings({ speechEngine: fallbackEngine });
              }}
            >
              Switch
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTinyAsrNotice(null);
              void spaceDive.openSettings();
            }}
          >
            Voice
          </button>
        </div>
      )}

      {snap.crashRecoveryNotice && (
        <div className="sd-crash-banner" role="alert">
          <span>{snap.crashRecoveryNotice}</span>
          <button type="button" onClick={() => void spaceDive.openSettings()}>
            Logs
          </button>
        </div>
      )}

      {/* Keyboard-Navigable Slash Command Palette (ALWAYS visible even when collapsed!) */}
      {slashSuggestions.length > 0 && (
        <div className="sd-slash-pop" role="listbox" aria-label="Slash commands">
          {slashSuggestions.slice(0, 6).map((cmd, idx) => (
            <button
              key={cmd.command}
              type="button"
              role="option"
              aria-selected={idx === slashIdx}
              className={`sd-slash-item ${idx === slashIdx ? 'selected' : ''}`}
              onClick={() => {
                if (cmd.usage.includes('<')) {
                  setInput(`${cmd.command} `);
                  inputRef.current?.focus();
                } else {
                  setInput('');
                  if (cmd.command === '/export') exportSessionReport();
                  else void spaceDive.sendUserText(cmd.command, 'text');
                }
              }}
            >
              <span className="mono sd-slash-cmd">{cmd.command}</span>
              <span className="sd-slash-desc">{cmd.description}</span>
              <span className="mono sd-slash-hint">{idx === slashIdx ? '↵' : cmd.usage.includes('<') ? 'arg' : ''}</span>
            </button>
          ))}
        </div>
      )}

      {/* Safety Review Gate — concise single-card confirmation (say/type allow, allow this task, or deny) */}
      {snap.pendingConfirmation &&
        (isElectronEnv || snap.pendingConfirmation.x === undefined || snap.pendingConfirmation.y === undefined) && (
        <div className="sd-confirm-card" role="alertdialog" aria-label="Action review required">
          <div className="sd-confirm-body">
            <span className="sd-confirm-dot" aria-hidden="true" />
            <div className="sd-confirm-copy">
              <p className="sd-confirm-summary">
                {snap.pendingConfirmation.summary}
                {confirmRemainSec !== null && (
                  <span className="mono" style={{ marginLeft: 8, opacity: 0.72, fontSize: 11 }}>
                    ({confirmRemainSec}s)
                  </span>
                )}
              </p>
              <p className="sd-confirm-reason">
                Say or type &ldquo;allow&rdquo;, &ldquo;allow this task&rdquo;, or &ldquo;deny&rdquo;
              </p>
            </div>
          </div>
          <div className="sd-confirm-actions">
            <button
              type="button"
              className="sd-btn-confirm"
              onClick={() =>
                void spaceDive.resolveConfirmation(snap.pendingConfirmation!.id, 'approve')
              }
            >
              Allow
            </button>
            <button
              type="button"
              className="sd-btn-subtle"
              title="Allow this risk category for the current task only (resets on next task, /new, and restart)"
              onClick={() =>
                void spaceDive.resolveConfirmation(
                  snap.pendingConfirmation!.id,
                  'approve_session',
                )
              }
            >
              Allow this task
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

      {/* Loud warning if active provider has vision disabled (only when expanded so resting HUD stays spotless) */}
      {snap.visionEnabled === false && expanded && (
        <div className="sd-compact-status state-warn" role="alert">
          <span>Vision is off — SpaceDive cannot see your screen</span>
          <button type="button" onClick={() => void spaceDive.openSettings()}>
            Settings
          </button>
        </div>
      )}

      {/* Skydive-style minimal live whisper stream directly below the Fire Mascot */}
      {showStepBelow && (
        <HudStepPill
          snap={snap}
          escNotice={escNotice}
          isBusy={isBusy}
          expanded={expanded}
          onExpand={!barOpen ? toggleExpanded : undefined}
          onStop={() => void handleStop()}
          onExtendSteps={() => void spaceDive.extendTaskSteps(25)}
          onResume={() => void spaceDive.resumeSession()}
          onRetryTurn={() => void spaceDive.retryLastTurn()}
          onRetryVoice={() => void handleVoiceToggle()}
          onOpenSettings={() => void spaceDive.openSettings()}
        />
      )}

      {/* One-click update notice only inside expanded state so resting screen never shows nags */}
      {updateInfo?.status === 'available' && expanded && !snap.pendingConfirmation && slashSuggestions.length === 0 && (
        <div className="sd-compact-status" role="status">
          <span>Update v{updateInfo.latestVersion} available</span>
          <button
            type="button"
            onClick={() => void spaceDive.installUpdate()}
          >
            Update now
          </button>
        </div>
      )}

      {/* Progressive-Disclosure Drawer — 1-Click Model Switcher, Controls, Settings & Session */}
      {expanded && (
        <div className="sd-drawer">
          <div className="sd-drawer-provider-bar">
            <select
              className="sd-model-select"
              aria-label="Active AI provider"
              value={activeProviderId}
              onChange={(e) => {
                const nextId = e.target.value;
                setActiveProviderId(nextId);
                void spaceDive.updateSettings({ activeProviderId: nextId });
              }}
              title="Switch active AI provider & model instantly"
            >
              {providers.map((p) => {
                const ready = Boolean(p.apiKey?.trim() || p.apiKeyFromEnv || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(p.baseUrl));
                const shortName = p.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
                const modelTag = p.model ? ` · ${p.model}` : '';
                return (
                  <option key={p.id} value={p.id}>
                    {ready ? '● ' : '○ '}{shortName}{modelTag}
                  </option>
                );
              })}
            </select>

            <div className="sd-drawer-top-actions">
              <button
                type="button"
                className="sd-drawer-settings-btn"
                onClick={() => void spaceDive.openSettings()}
                title="Settings (Ctrl/Cmd + ,)"
                aria-label="Open Settings"
              >
                <Settings size={11.5} strokeWidth={1.85} />
                <span>Settings</span>
              </button>
              {isElectronEnv && (
                <>
                  <button
                    type="button"
                    className="sd-icon-btn sm"
                    onClick={() => void spaceDive.hideHud()}
                    title="Hide (Ctrl/Cmd+Shift+H)"
                    aria-label="Hide SpaceDive"
                  >
                    <EyeOff size={12} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className="sd-icon-btn sm quit"
                    onClick={() => void spaceDive.quitApp()}
                    title="Quit SpaceDive"
                    aria-label="Quit SpaceDive"
                  >
                    <Power size={12} strokeWidth={1.75} />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="sd-drawer-mode-bar">
            <div className="sd-mode-seg" role="group" aria-label="Operation mode">
              <button
                type="button"
                className={snap.mode === 'act' ? 'active' : ''}
                aria-pressed={snap.mode === 'act'}
                onClick={() => void spaceDive.setMode('act')}
                title="Act mode (full desktop control)"
              >
                Act
              </button>
              <button
                type="button"
                className={snap.mode === 'teach' ? 'active' : ''}
                aria-pressed={snap.mode === 'teach'}
                onClick={() => void spaceDive.setMode('teach')}
                title="Guide mode (draw & explain only)"
              >
                Guide
              </button>
            </div>

            <div
              className="sd-mode-seg"
              role="group"
              aria-label="Pointer mode"
              title="Parked keeps your real mouse untouched while SpaceDive uses its own cursor"
            >
              <button
                type="button"
                className={(snap.cursorStyle?.pointerMode ?? 'parked') === 'parked' ? 'active' : ''}
                onClick={() =>
                  void spaceDive.updateSettings({
                    cursorStyle: {
                      ...(snap.cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!),
                      pointerMode: 'parked',
                    },
                  })
                }
              >
                Parked
              </button>
              <button
                type="button"
                className={snap.cursorStyle?.pointerMode === 'system' ? 'active' : ''}
                onClick={() =>
                  void spaceDive.updateSettings({
                    cursorStyle: {
                      ...(snap.cursorStyle ?? DEFAULT_SETTINGS.cursorStyle!),
                      pointerMode: 'system',
                    },
                  })
                }
              >
                System
              </button>
            </div>

            <div className="sd-mode-tools">
              <button
                type="button"
                className={`sd-icon-btn sm ${isListening ? 'mic-live' : ''}`}
                onClick={() => void handleVoiceToggle()}
                title={snap.muted ? 'Start voice input' : 'Mute microphone'}
                aria-label={snap.muted ? 'Unmute microphone' : 'Toggle voice mode'}
              >
                {snap.inputMode === 'voice' && !snap.muted ? (
                  <Mic size={13} strokeWidth={1.75} />
                ) : (
                  <MicOff size={13} strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                className={`sd-icon-btn sm ${snap.replyMode === 'voice' ? 'reply-voice' : ''}`}
                onClick={() =>
                  void spaceDive.setReplyMode(snap.replyMode === 'voice' ? 'text' : 'voice')
                }
                title={
                  snap.replyMode === 'voice'
                    ? 'Spoken replies ON (click for silent)'
                    : 'Silent text replies (click for voice)'
                }
                aria-label={
                  snap.replyMode === 'voice' ? 'Switch replies to text' : 'Switch replies to voice'
                }
              >
                {snap.replyMode === 'voice' ? (
                  <Volume2 size={13} strokeWidth={1.75} />
                ) : (
                  <VolumeX size={13} strokeWidth={1.75} />
                )}
              </button>
              {snap.annotations.length > 0 && (
                <button
                  type="button"
                  className="sd-icon-btn sm"
                  onClick={() => void spaceDive.clearAnnotations()}
                  title="Clear overlay marks"
                  aria-label="Clear overlay marks"
                >
                  <Eraser size={12.5} strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                className="sd-icon-btn sm"
                onClick={() => void spaceDive.newSession()}
                title="New session"
                aria-label="New session"
              >
                <RotateCcw size={12} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="sd-tabs" role="tablist" aria-label="Session panels">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'session'}
              className={drawerTab === 'session' ? 'active' : ''}
              onClick={() => setDrawerTab('session')}
            >
              <MessageSquare size={11} strokeWidth={1.75} />
              <span>Session</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'timeline'}
              className={drawerTab === 'timeline' ? 'active' : ''}
              onClick={() => setDrawerTab('timeline')}
            >
              <Activity size={11} strokeWidth={1.75} />
              <span>Timeline</span>
              <em className="mono">{timeline.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'macros'}
              className={drawerTab === 'macros' ? 'active' : ''}
              onClick={() => setDrawerTab('macros')}
            >
              <Command size={11} strokeWidth={1.75} />
              <span>Macros</span>
            </button>
          </div>

          {drawerTab === 'session' && (
            <div className="sd-transcript" role="tabpanel">
              {snap.transcript.map((entry, idx) => (
                <div
                  key={entry.id}
                  className={`sd-msg role-${entry.role} ${entry.status ? `status-${entry.status}` : ''}`}
                >
                  {entry.role === 'assistant' ? (
                    <MarkdownText
                      text={entry.text}
                      typewriter={idx === snap.transcript.length - 1}
                    />
                  ) : (
                    <span>{entry.text}</span>
                  )}
                  {entry.status === 'error' &&
                    snap.canRetry &&
                    idx === snap.transcript.length - 1 && (
                      <div>
                        <button
                          type="button"
                          className="sd-retry-btn"
                          onClick={() => void spaceDive.retryLastTurn()}
                        >
                          <RotateCcw size={10} />
                          <span>Retry step</span>
                        </button>
                      </div>
                    )}
                </div>
              ))}
              <div ref={transcriptEndRef} />
            </div>
          )}

          {drawerTab === 'timeline' && (
            <div className="sd-timeline-list" role="tabpanel">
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
            <div className="sd-macro-list" role="tabpanel">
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
              <span className="mono sd-meta-stats">
                {snap.stepCount} steps
              </span>
              <button
                type="button"
                className="sd-icon-btn sm"
                onClick={exportSessionReport}
                title="Export Markdown session report"
                aria-label="Export session report"
              >
                <Download size={12} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isElectronEnv) {
    return <div className="sd-electron-pad">{shellContent}</div>;
  }

  return (
    <div className="sd-studio-stage">
      <div className="sd-ambient-glow" aria-hidden="true" />

      <div
        className="sd-preview-hud-anchor"
        style={{ transform: `translate(calc(-50% + ${previewOffset.x}px), ${previewOffset.y}px)` }}
      >
        {shellContent}
      </div>

      <div className="sd-studio-main">
        <StudioSandbox
          studio={studio}
          onChange={(patch) => setStudio((prev) => ({ ...prev, ...patch }))}
          onAskSpaceDive={(prompt) => {
            void spaceDive.sendUserText(prompt, 'text');
          }}
        />

        <div className="sd-quick-dock" role="toolbar" aria-label="SpaceDive quick actions">
          <button
            type="button"
            id="dock-spotlight-btn"
            onClick={() => void runMacro('Teach me how to add a layer mask', 'teach')}
          >
            <Eye size={13} />
            <span>Guide Mask</span>
          </button>
          <button
            type="button"
            id="dock-canvas-btn"
            onClick={() => void runMacro('Draw live scoreboard and rock paper scissors canvas', 'teach')}
          >
            <Palette size={12} strokeWidth={1.75} />
            <span>Glass &amp; Ink</span>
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
            <span className="sd-dock-dot amber" aria-hidden="true" />
            <span>Anchored Review</span>
          </button>
          <button
            type="button"
            id="dock-clear-btn"
            onClick={() => void spaceDive.clearAnnotations()}
          >
            <Eraser size={13} />
            <span>Clear</span>
          </button>
          <button
            type="button"
            id="dock-settings-btn"
            onClick={() => void spaceDive.openSettings()}
          >
            <Settings size={13} />
            <span>Settings</span>
          </button>
        </div>
      </div>

      <OverlayLayer
        annotations={snap.annotations}
        cursor={snap.cursor}
        cursorStyle={snap.cursorStyle}
        showCanvasLabels={snap.overlayStyle?.showCanvasLabels}
        pendingConfirmation={snap.pendingConfirmation}
        onResolveConfirmation={(id, decision) => void spaceDive.resolveConfirmation(id, decision)}
        onDismiss={(id) => void spaceDive.dismissAnnotation(id)}
      />
    </div>
  );
}
