import { useEffect, useRef, useState } from 'react';
import { Check, Download, Mic, Trash2, X } from 'lucide-react';
import {
  formatBytes,
  TINYASR_AUX_FILES,
  TINYASR_LANGUAGE_LABELS,
  TINYASR_PACKS,
  type SpeechEngine,
  type TinyAsrDownloadProgress,
  type TinyAsrStatus,
} from '../../shared/tinyasr';
import type { SpaceDiveSettings } from '../../shared/types';
import { AudioEngine } from '../lib/audio';
import { spaceDive } from '../lib/bridge';
import { TinyAsrClient } from '../lib/tinyasr-client';

interface Props {
  settings: SpaceDiveSettings;
  commit: (patch: Partial<SpaceDiveSettings>) => Promise<boolean | void> | void;
}

export function TinyAsrSettingsSection({ settings, commit }: Props) {
  const [status, setStatus] = useState<TinyAsrStatus | null>(null);
  const [progress, setProgress] = useState<TinyAsrDownloadProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingMic, setTestingMic] = useState(false);
  const [testResult, setTestResult] = useState<{
    text: string;
    durationSec: number;
    processingSec: number;
    rtf: number;
  } | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const clientRef = useRef<TinyAsrClient | null>(null);

  const refreshStatus = async () => {
    if (!spaceDive.tinyAsrGetStatus) return;
    try {
      const s = await spaceDive.tinyAsrGetStatus();
      setStatus(s);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void refreshStatus();
    const off = spaceDive.onTinyAsrProgress?.((p) => {
      setProgress(p);
      if (p.phase === 'error' && p.message) {
        setErrorMsg(p.message);
      }
      if (p.phase === 'ready' || p.phase === 'cancelled' || p.phase === 'error') {
        void refreshStatus();
      }
    });
    return () => {
      off?.();
      audioRef.current?.stopMic();
      clientRef.current?.dispose();
    };
  }, []);

  const installedIds = new Set(status?.installedPacks.map((p) => p.id) ?? []);
  const selectedEngine: SpeechEngine = settings.speechEngine ?? 'tinyasr';
  const selectedLang = (settings.tinyAsrLanguage ?? 'en').toLowerCase();

  const availableLanguages = Array.from(
    new Set(TINYASR_PACKS.flatMap((p) => p.languages)),
  );

  const handleDownload = async (packId: string) => {
    if (!spaceDive.tinyAsrDownloadPack) return;
    setErrorMsg(null);
    setProgress({
      packId,
      phase: 'downloading',
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
    });
    try {
      const next = await spaceDive.tinyAsrDownloadPack(packId, Boolean(settings.tinyAsrUsePara));
      setStatus(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cancel/i.test(msg)) setErrorMsg(msg);
    }
  };

  const handleCancel = async (packId: string) => {
    await spaceDive.tinyAsrCancelDownload?.(packId);
    await refreshStatus();
  };

  const handleDelete = async (packId: string) => {
    if (!spaceDive.tinyAsrDeletePack) return;
    setErrorMsg(null);
    try {
      const res = await spaceDive.tinyAsrDeletePack(packId);
      setStatus(res.status);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestMic = async () => {
    if (testingMic || !spaceDive.tinyAsrLoadPack) return;
    setTestError(null);
    setTestResult(null);

    const readyPack = TINYASR_PACKS.find(
      (p) => installedIds.has(p.id) && p.languages.includes(selectedLang),
    );
    if (!readyPack || !status?.vadDownloaded) {
      setTestError('Download a pack for the selected language first (runs offline, audio never leaves this computer).');
      return;
    }

    setTestingMic(true);
    try {
      const bytes = await spaceDive.tinyAsrLoadPack(readyPack.id, Boolean(settings.tinyAsrUsePara));
      if (!clientRef.current) clientRef.current = new TinyAsrClient();
      await clientRef.current.ensurePackLoaded(bytes);

      if (!audioRef.current) audioRef.current = new AudioEngine();
      const tStart = performance.now();
      let processingStart = 0;

      clientRef.current.startSession(readyPack.id, selectedLang, 'SpaceDive mic test');
      const rate = await audioRef.current.startFloat32Mic({
        sampleRate: 16000,
        onLevel: () => undefined,
        onFloatChunk: (chunk, actualRate) => {
          clientRef.current?.pushAudio(chunk, actualRate);
        },
      });
      void rate;

      await new Promise((r) => setTimeout(r, 3000));
      audioRef.current.stopMic();
      const durationSec = Math.max(0.1, (performance.now() - tStart) / 1000);
      processingStart = performance.now();
      const text = await clientRef.current.finish();
      const processingSec = Math.max(0.001, (performance.now() - processingStart) / 1000);
      const rtf = processingSec / durationSec;
      setTestResult({
        text: text || '(no speech detected — try speaking a short phrase)',
        durationSec,
        processingSec,
        rtf,
      });
    } catch (err) {
      audioRef.current?.stopMic();
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingMic(false);
    }
  };

  return (
    <div className="st-group" data-testid="tinyasr-settings">
      <h2>Speech Input Engine</h2>
      <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
        TinyASR runs locally in WebAssembly: <strong>~32 MB download, ~120 MB RAM while listening, works offline.</strong> Audio never leaves your computer when using TinyASR.
      </p>

      <div className="st-option-cards">
        {(
          [
            {
              id: 'tinyasr',
              title: 'TinyASR (offline)',
              desc: 'Local WASM Zipformer + Silero VAD. Zero cloud upload, works on any provider.',
            },
            {
              id: 'realtime',
              title: 'Provider realtime',
              desc: 'Native WebSocket audio for OpenAI Realtime and Gemini Live profiles.',
            },
            {
              id: 'cloud-stt',
              title: 'Cloud STT endpoint',
              desc: 'POSTs utterances to your configured /audio/transcriptions URL only.',
            },
          ] as Array<{ id: SpeechEngine; title: string; desc: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`st-option-card ${selectedEngine === opt.id ? 'active' : ''}`}
            onClick={() => void commit({ speechEngine: opt.id })}
          >
            <strong>{opt.title}</strong>
            <span>{opt.desc}</span>
          </button>
        ))}
      </div>

      <div style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ fontSize: 13.5, margin: 0 }}>Offline speech (TinyASR)</h3>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {status ? `${formatBytes(status.totalSizeBytes)} used on disk` : 'Checking local packs…'}
              {status?.vadDownloaded ? ' · Silero VAD ready' : ` · includes Silero VAD (${formatBytes(TINYASR_AUX_FILES.vad.sizeBytes)})`}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label className="st-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, margin: 0 }}>
              <span style={{ fontSize: 12 }}>Language</span>
              <select
                value={selectedLang}
                onChange={(e) => void commit({ tinyAsrLanguage: e.target.value })}
                style={{ minWidth: 130 }}
              >
                {availableLanguages.map((lang) => {
                  const hasPack = TINYASR_PACKS.some(
                    (p) => installedIds.has(p.id) && p.languages.includes(lang),
                  );
                  return (
                    <option key={lang} value={lang}>
                      {TINYASR_LANGUAGE_LABELS[lang] ?? lang} {hasPack ? '(Ready)' : '(Download)'}
                    </option>
                  );
                })}
              </select>
            </label>

            <button
              type="button"
              className="st-btn"
              disabled={testingMic}
              onClick={() => void handleTestMic()}
            >
              <Mic size={13} strokeWidth={1.75} />
              {testingMic ? 'Listening (3s)…' : 'Test microphone'}
            </button>
          </div>
        </div>

        <label className="st-toggle" style={{ marginTop: 10 }}>
          <input
            type="checkbox"
            checked={Boolean(settings.tinyAsrUsePara)}
            onChange={(e) => void commit({ tinyAsrUsePara: e.target.checked })}
          />
          <span>Optional paragraph formatter model (tinypar.tpar.gz, {formatBytes(TINYASR_AUX_FILES.para.sizeBytes)})</span>
        </label>

        {errorMsg && (
          <div
            style={{
              marginTop: 10,
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid rgba(239, 68, 68, 0.35)',
              background: 'rgba(239, 68, 68, 0.08)',
              color: '#fca5a5',
              fontSize: 12,
            }}
          >
            {errorMsg}
          </div>
        )}

        {testError && (
          <div
            style={{
              marginTop: 10,
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid rgba(245, 158, 11, 0.35)',
              background: 'rgba(245, 158, 11, 0.08)',
              color: '#fcd34d',
              fontSize: 12,
            }}
          >
            {testError}
          </div>
        )}

        {testResult && (
          <div
            style={{
              marginTop: 10,
              padding: '9px 11px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-subtle)',
              fontSize: 12,
            }}
          >
            <div><strong>Heard:</strong> {testResult.text}</div>
            <div style={{ color: 'var(--text-muted)', marginTop: 3 }}>
              Captured {testResult.durationSec.toFixed(1)}s · Final pass {Math.round(testResult.processingSec * 1000)}ms · RTF {testResult.rtf.toFixed(2)}×
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          {TINYASR_PACKS.map((pack) => {
            const installed = installedIds.has(pack.id);
            const isDownloading =
              progress?.packId === pack.id &&
              (progress.phase === 'downloading' || progress.phase === 'verifying');
            return (
              <div
                key={pack.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-card)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{pack.label}</strong>
                    {pack.recommended && (
                      <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 999, background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
                        Recommended
                      </span>
                    )}
                    {installed && (
                      <span style={{ fontSize: 10.5, color: '#34d399', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Check size={11} /> Ready
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    <span className="mono">{pack.id}</span> · {formatBytes(pack.sizeBytes)} gzipped
                  </div>
                  {isDownloading && (
                    <div style={{ marginTop: 6 }}>
                      <div style={{ height: 5, borderRadius: 999, background: 'var(--bg-subtle)', overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${Math.max(4, progress.percent)}%`,
                            background: 'var(--accent)',
                            transition: 'width 0.16s ease',
                          }}
                        />
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                        {progress.phase === 'verifying'
                          ? 'Verifying SHA-256 checksum…'
                          : `Downloading… ${progress.percent}%`}
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {isDownloading ? (
                    <button
                      type="button"
                      className="st-btn"
                      onClick={() => void handleCancel(pack.id)}
                    >
                      <X size={13} /> Cancel
                    </button>
                  ) : installed ? (
                    <button
                      type="button"
                      className="st-btn"
                      onClick={() => void handleDelete(pack.id)}
                      title={`Delete ${pack.label}`}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-btn primary"
                      disabled={Boolean(progress && (progress.phase === 'downloading' || progress.phase === 'verifying'))}
                      onClick={() => void handleDownload(pack.id)}
                    >
                      <Download size={13} /> Download
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
