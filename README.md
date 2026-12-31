# SpaceDive

<p align="center">
  <img src="assets/mascot-clean.gif" alt="SpaceDive flame skull mascot" width="320" />
</p>

**SpaceDive** is an open-source, clean-room, cross-platform (**macOS, Windows, and Linux**) real-time voice and text computer-use desktop agent that works with **any AI model API**.

MIT Licensed · Zero vendor lock-in · Privacy-first ephemeral screen capture · No native C++ compilation (`node-gyp`) required.

---
## Download

**Windows (10/11 x64)** — download from the [latest release](https://github.com/phon-t/spacedive/releases/latest):
- **`SpaceDive-Setup-0.2.6.exe` (Recommended)** — clean installer with Start Menu/Desktop shortcuts, Add/Remove Programs uninstall, and 1-click in-app updates.
- **`SpaceDive-0.2.6-portable.exe`** — standalone portable `.exe` (no install needed; just download and run).

*(macOS and Linux builds can be built from source — see Build Installers below.)*

> **Windows SmartScreen notice:** Release binaries are currently unsigned, so Windows Defender SmartScreen may show *"Windows protected your PC"*. To launch, click **More info → Run anyway**. You can verify integrity against `SHA256SUMS.txt` on the release page:
>
> ```powershell
> Get-FileHash .\SpaceDive-Setup-0.2.6.exe -Algorithm SHA256
> Get-FileHash .\SpaceDive-0.2.6-portable.exe -Algorithm SHA256
> ```
>
> Maintainers can enable automatic Authenticode signing by setting `CSC_LINK` and `CSC_KEY_PASSWORD` secrets in GitHub Actions.

First run: open **Settings → Providers** and paste an API key (OpenAI, Anthropic, Gemini, OpenRouter, or a local Ollama/LM Studio endpoint). No key is bundled.

### Architecture Note (Screen Capture)
SpaceDive captures screenshots per step with `FrameDiffDetector` (skipping unchanged frames to minimize latency and token cost) and supports `watch_screen` change-driven polling for REST providers, plus live WebSocket audio/frame streaming on OpenAI Realtime (`gpt-realtime-2.1`) and Gemini Live (`gemini-live-1`). Sensitive secrets (API keys, JWTs, PEM keys, SSNs, card numbers) are masked locally by `PrivacyShield` before context is sent to any provider.

## Features

- **Unified Voice + Text Sessions** — Start speaking, press `Ctrl+D` (`⌘D` on macOS) to switch to typing, mute/unmute mic anytime, and steer mid-task.
- **Any Model, Any API**:
  - **OpenAI Realtime API** (live WebSocket voice + vision + tool calls)
  - **Google Gemini Live API** (live bidirectional audio + screen frames + tool calls)
  - **OpenAI-Compatible REST APIs** (OpenAI, OpenRouter, Ollama, LM Studio, vLLM, Groq, DeepSeek, Mistral, or any custom endpoint)
  - **Anthropic Messages API** (Claude computer-use & vision tool calls)
  - **Google Gemini REST API** (`generateContent` multimodal function calling)
- **Glass & Ink Click-Through Overlay** — 1:1 pixel-space SVG canvas with Catmull-Rom smooth Bezier ink, curved arrows, 12 built-in vector icons, floating glass scorecards (`show_badge`), `draw_canvas`, and auto-expiring notes (`24s` default) with always-visible `×` close buttons.
- **Act Mode vs. Guide (Teach) Mode** — Execute clicks/typing/hotkeys/continuous paint strokes directly in **Act** mode, or switch to **Guide** mode where mutating OS inputs are hard-blocked and SpaceDive guides you visually.
- **Independent Parked Cursor & Human Input Priority**:
  - **Independent (Parked) mode (default)**: SpaceDive glides its own dedicated virtual cursor on the overlay and performs OS clicks/scrolls/drags atomically, immediately restoring your physical mouse pointer where you left it. Because your physical mouse is never hijacked, mouse-takeover auto-pause is intentionally bypassed in Parked mode.
  - **System Cursor mode**: Moves your OS pointer directly and automatically **pauses with a Resume button** whenever you move your physical mouse (`humanInputPriority`), while agent drag endpoints are baselined so drags never trigger false pauses.
  - **Instant Kill Switches**: Press **`Esc` twice within 1 second**, press **`Ctrl+Shift+Space`** (`⌘⇧Space`), or say/type **"stop"** to halt immediately.
- **Anchored Safety Review Gate** — Hovers the virtual cursor on risky targets (destructive deletes, sending messages/emails, payments, exports, shell commands) with an anchored review pill supporting click or spoken approval (`"go ahead"`), and pauses cleanly with a **Resume** button after **Deny**.
- **Dual Speed Controls** — Independent **Action Speed** (`Deliberate` / `Balanced` / `Fast`), rapid `press_keys_burst`, zero-LLM instant commands (`undo`, `redo`, `copy`, `paste`, `tile left/right`, `scroll`), and **Model Speed** (`Default` / `Fastest`).
- **Custom Instructions & Resettable Memory** — Editable system instructions and durable memory list with one-click reset.
- **Privacy First** — Screenshots and microphone audio live strictly in ephemeral RAM buffers and are pruned aggressively. Never written to disk. Local secret redaction strips keys/tokens/PII from UI-tree context.
- **Offline Speech-to-Text (TinyASR, Apache-2.0)** — Optional on-demand quantized WASM speech recognition (`~32 MB` download per language pack, `~120 MB` RAM while listening, zero cloud audio upload). Verified with pinned SHA-256 hashes from `TelegramMessenger/TinyASR` (`en-ru-uk`, `hi-mr-ur`, `en-es-it-pt`, `fr-de` + Silero VAD). *Manual desktop QA checklist:* test real mic with English & Hindi packs, check partial latency & final accuracy, measure CPU% on low-end Windows, and confirm installer size stays unchanged (no packs bundled). See `THIRD_PARTY_NOTICES.md`.

---

## Cross-Platform OS Drivers (Zero `node-gyp`)

| Platform | Screen Capture | Mouse / Keyboard Driver | Notes |
| --- | --- | --- | --- |
| **macOS** | Electron `desktopCapturer` | CoreGraphics `CGEvent` via JXA (`osascript`) | Grant Screen Recording, Accessibility, and Microphone in System Settings |
| **Windows** | Electron `desktopCapturer` | PowerShell + `user32.dll` (`SetCursorPos`, `mouse_event`) & `SendKeys` | Windows 10/11; match privilege level for elevated apps |
| **Linux** | Electron `desktopCapturer` | `xdotool` (X11) or `ydotool` (Wayland) | Install `xdotool` on X11 (`sudo apt install xdotool`) or `ydotool` on Wayland |

Enable **Dry-Run Mode** in Settings → Speed & Overlay to test prompts and watch the animated overlay cursor safely without sending real mouse/keyboard clicks.

---

## Quick Start

```bash
git clone <your-repo-url> spacedive
cd spacedive
npm install

# Run the desktop app (Electron)
npm start

# Or launch the interactive browser preview sandbox (no API key required)
npm run build:renderer
npm run preview
```

### Optional Environment Variables

Copy `.env.example` to `.env` (or simply paste API keys inside **Settings → Providers & APIs**):

```bash
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=
OLLAMA_BASE_URL=http://localhost:11434/v1
```

---

## Build Installers (macOS / Windows / Linux)

```bash
npm run typecheck    # Verify main + renderer TypeScript
npm test             # Run Vitest unit & integration tests
npm run build        # Compile Electron main + Vite multi-page renderer

npm run dist:mac     # .dmg / .zip (arm64 + x64)
npm run dist:win     # .exe NSIS / portable (x64 + arm64)
npm run dist:linux   # .AppImage / .deb (x64 + arm64)
```

A GitHub Actions matrix in `.github/workflows/release.yml` automatically builds macOS, Windows, and Linux artifacts on every `v*` tag.

---

## Clean-Room Notice

SpaceDive is an independent, clean-room open-source implementation built purely from publicly documented computer-use agent UX concepts. It contains no proprietary code, assets, or binaries from any commercial vendor.

## License

[MIT](./LICENSE)
