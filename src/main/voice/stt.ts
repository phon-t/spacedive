import { execFile } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { ProviderProfile, SpaceDiveSettings } from '../../shared/types';
import { isLocalEndpoint, joinUrl, providerFetch, resolveRequestTimeoutMs } from '../providers/base';

const execFileAsync = promisify(execFile);

export interface SttResult {
  ok: boolean;
  text?: string;
  backend?: string;
  error?: string;
}

/**
 * Wraps raw mono signed 16-bit little-endian PCM in a standard 44-byte RIFF/WAVE header.
 */
export function encodePcm16ToWav(pcm: Buffer, sampleRate: number): Buffer {
  const safeRate = Math.max(8000, Math.min(48000, Math.round(sampleRate || 16000)));
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = safeRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcm.byteLength;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(safeRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcm]);
}

function getSttCandidates(settings: SpaceDiveSettings): Array<
  | { kind: 'openai-stt'; label: string; baseUrl: string; apiKey: string; model: string; timeoutMs: number }
  | { kind: 'gemini-audio'; label: string; baseUrl: string; apiKey: string; model: string; timeoutMs: number }
> {
  const out: Array<
    | { kind: 'openai-stt'; label: string; baseUrl: string; apiKey: string; model: string; timeoutMs: number }
    | { kind: 'gemini-audio'; label: string; baseUrl: string; apiKey: string; model: string; timeoutMs: number }
  > = [];
  const seen = new Set<string>();

  const active =
    settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0];
  const ordered: ProviderProfile[] = [
    ...(active ? [active] : []),
    ...settings.providers.filter((p) => p.id !== active?.id),
  ];

  // 1) Explicit STT endpoints first (active provider takes priority).
  for (const p of ordered) {
    const baseUrl = p.sttBaseUrl?.trim();
    const apiKey = (p.sttApiKey?.trim() || p.apiKey?.trim() || '');
    if (!baseUrl) continue;
    if (!apiKey && !isLocalEndpoint(baseUrl)) continue;
    const key = `stt:${baseUrl}:${p.sttModel || 'whisper-1'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: 'openai-stt',
      label: `${p.name} STT`,
      baseUrl,
      apiKey,
      model: p.sttModel?.trim() || (/groq\.com/i.test(baseUrl) ? 'whisper-large-v3-turbo' : 'whisper-1'),
      timeoutMs: Math.min(30_000, resolveRequestTimeoutMs(p)),
    });
  }

  // 2) Groq / OpenAI API keys automatically support Whisper/transcribe even without sttBaseUrl set.
  for (const p of ordered) {
    const apiKey = p.apiKey?.trim();
    if (!apiKey) continue;
    if (/api\.groq\.com/i.test(p.baseUrl)) {
      const key = `groq:${p.baseUrl}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          kind: 'openai-stt',
          label: 'Groq Whisper',
          baseUrl: p.baseUrl,
          apiKey,
          model: 'whisper-large-v3-turbo',
          timeoutMs: 25_000,
        });
      }
    } else if (/api\.openai\.com/i.test(p.baseUrl)) {
      const key = `openai:${p.baseUrl}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          kind: 'openai-stt',
          label: 'OpenAI Transcribe',
          baseUrl: p.baseUrl,
          apiKey,
          model: p.sttModel?.trim() || 'gpt-4o-mini-transcribe',
          timeoutMs: 25_000,
        });
      }
    }
  }

  // 3) Gemini multimodal audio transcription fallback.
  for (const p of ordered) {
    const apiKey = p.apiKey?.trim();
    if (!apiKey) continue;
    if (p.kind === 'gemini' || p.kind === 'gemini-live') {
      const model =
        p.kind === 'gemini-live'
          ? (p.companionModel || 'gemini-4-hydrogen')
          : (p.fastestModel || p.model || 'gemini-4-neon');
      const key = `gemini:${p.baseUrl}:${model}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          kind: 'gemini-audio',
          label: 'Gemini Audio',
          baseUrl: p.baseUrl || 'https://generativelanguage.googleapis.com/v1beta',
          apiKey,
          model,
          timeoutMs: 25_000,
        });
      }
    }
  }

  return out;
}

async function transcribeViaOpenAiCompatible(
  wav: Buffer,
  candidate: { baseUrl: string; apiKey: string; model: string; timeoutMs: number },
): Promise<string> {
  const url = joinUrl(candidate.baseUrl, '/audio/transcriptions');
  const form = new FormData();
  const blob = new Blob([new Uint8Array(wav)], { type: 'audio/wav' });
  form.append('file', blob, 'speech.wav');
  form.append('model', candidate.model);
  form.append('response_format', 'json');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (candidate.apiKey) headers.Authorization = `Bearer ${candidate.apiKey}`;
    const res = await providerFetch(url, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    });
    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 140)}`);
    }
    try {
      const json = JSON.parse(rawText) as { text?: string };
      return String(json.text ?? '').trim();
    } catch {
      return rawText.trim();
    }
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeViaGemini(
  wav: Buffer,
  candidate: { baseUrl: string; apiKey: string; model: string; timeoutMs: number },
): Promise<string> {
  const cleanBase = candidate.baseUrl.replace(/\/+$/, '');
  const cleanModel = candidate.model.replace(/^models\//, '');
  const url = `${cleanBase}/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);
  try {
    const res = await providerFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': candidate.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe the spoken audio verbatim. Output only the spoken words with no quotes, labels, or commentary. If there is no clear speech, output an empty string.',
              },
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: wav.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 256 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const raw = await res.text();
      throw new Error(`HTTP ${res.status}: ${raw.slice(0, 140)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? ''
    );
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeViaWindowsOffline(wav: Buffer): Promise<string> {
  const tmpWav = join(tmpdir(), `spacedive-stt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
  writeFileSync(tmpWav, wav);
  try {
    const script = `
Add-Type -AssemblyName System.Speech
$wavPath = $env:SD_WAV_PATH
$eng = New-Object System.Speech.Recognition.SpeechRecognitionEngine
try {
  $eng.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $eng.SetInputToWaveFile($wavPath)
  $res = $eng.Recognize()
  if ($res -and $res.Text) { [Console]::WriteOutput($res.Text) }
} finally {
  $eng.Dispose()
}
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        timeout: 12_000,
        env: { ...process.env, SD_WAV_PATH: tmpWav },
      },
    );
    return stdout.trim();
  } finally {
    try {
      if (existsSync(tmpWav)) unlinkSync(tmpWav);
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

/**
 * Universal Speech-to-Text for non-realtime providers (DeepSeek, OpenRouter, Anthropic, local models, etc.).
 * Tries configured STT endpoints -> Groq/OpenAI Whisper -> Gemini Audio -> Windows built-in offline Speech.
 */
export async function transcribeSpeech(
  pcm16Base64: string,
  sampleRate: number,
  settings: SpaceDiveSettings,
): Promise<SttResult> {
  if (!pcm16Base64 || pcm16Base64.length < 32) {
    return { ok: false, error: 'No audio captured. Try speaking a bit closer to your mic.' };
  }
  const pcm = Buffer.from(pcm16Base64, 'base64');
  // Ignore ultra-short blips (< 0.25s)
  const minBytes = Math.round((sampleRate || 16000) * 2 * 0.25);
  if (pcm.byteLength < minBytes) {
    return { ok: true, text: '', backend: 'vad-skip' };
  }

  const wav = encodePcm16ToWav(pcm, sampleRate);
  const candidates = getSttCandidates(settings);
  const errors: string[] = [];

  for (const c of candidates) {
    try {
      const text =
        c.kind === 'openai-stt'
          ? await transcribeViaOpenAiCompatible(wav, c)
          : await transcribeViaGemini(wav, c);
      return { ok: true, text, backend: c.label };
    } catch (err) {
      errors.push(`${c.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (process.platform === 'win32') {
    try {
      const text = await transcribeViaWindowsOffline(wav);
      return { ok: true, text, backend: 'Windows Offline Speech' };
    } catch (err) {
      errors.push(`Windows Speech: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const hint =
    candidates.length === 0
      ? 'Voice transcription needs an OpenAI, Groq, or Gemini API key (or a custom STT URL in Settings → Providers), or a Realtime Live voice provider.'
      : `All STT backends failed (${errors.slice(0, 2).join(' | ')}).`;
  return { ok: false, error: hint };
}
