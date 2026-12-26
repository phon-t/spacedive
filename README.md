# SpaceDive

<p align="center">
  <img src="assets/mascot-clean.gif" alt="SpaceDive flame skull mascot" width="320" />
</p>

**SpaceDive** is an open-source, clean-room, cross-platform (**macOS, Windows, and Linux**) real-time voice and text computer-use desktop agent that works with **any AI model API**.

MIT Licensed · Zero vendor lock-in · Privacy-first ephemeral screen capture · No native C++ compilation (`node-gyp`) required.

---
## Download

**Windows:** grab a file from the [latest release](https://github.com/phon-t/spacedive/releases/latest):
- `SpaceDive-Setup-0.1.13.exe` (recommended) — installer with uninstall support and 1-click in-app updates.
- `SpaceDive-0.1.13-portable.exe` — standalone portable app, no install needed.

(macOS/Linux builds can be made from source, see below.)

> **Windows SmartScreen notice:** The `.exe` files are currently unsigned, so Windows Defender SmartScreen may show *"Windows protected your PC"*. To launch it, click **More info → Run anyway**. You can verify file integrity against `SHA256SUMS.txt` on the release page:
>
> ```powershell
> Get-FileHash .\SpaceDive-Setup-0.1.13.exe -Algorithm SHA256
> ```
>
> Maintainers can enable automatic Authenticode signing by setting `CSC_LINK` and `CSC_KEY_PASSWORD` secrets in GitHub Actions.

First run: open **Settings → Providers** and paste an API key (OpenAI, Anthropic, Gemini, OpenRouter, or a local Ollama/LM Studio endpoint). No key is bundled.

### Architecture Note (Screen Capture)
SpaceDive currently captures screenshots per step with `FrameDiffDetector` (skipping unchanged frames to minimize latency and token cost) rather than streaming a continuous live video feed for REST providers. Live WebSocket/audio streaming is supported on OpenAI Realtime (`gpt-realtime-2.1`) and Gemini Live (`gemini-live-1`). Continuous video-feed reactions for REST models are tracked as a future enhancement.

## Features

- **Unified Voice + Text Sessions** — Start speaking, press `Ctrl+D` (`⌘D` on macOS) to switch to typing, mute/unmute mic anytime, and steer mid-task.
- **Any Model, Any API**:
  - **OpenAI Realtime API** (live WebSocket voice + vision + tool calls)
  - **Google Gemini Live API** (live bidirectional audio + screen frames + tool calls)
  - **OpenAI-Compatible REST APIs** (OpenAI, OpenRouter, Ollama, LM Studio, vLLM, Groq, DeepSeek, Mistral, or any custom endpoint)
  - **Anthropic Messages API** (Claude computer-use & vision tool calls)
  - **Google Gemini REST API** (`generateContent` multimodal function calling)
- **Transparent Click-Through Overlay** — AI pointer cursor, click ripple, circles, rectangles, arrows, freehand drawings, and floating notes with customizable colors. Hover any mark and click `×` in the upper-left corner to dismiss it, or ask SpaceDive to clear all.
- **Act Mode vs. Teach Mode** — Execute clicks/typing/hotkeys directly in **Act** mode, or switch to **Teach** mode where mutating OS inputs are hard-blocked and SpaceDive guides you visually with pointers and notes.
- **Human Input Priority & Instant Kill Switch**:
  - Press **`Esc` twice within 1 second** to abort immediately.
  - Global hotkey **`Ctrl+Shift+Space`** (`⌘⇧Space`) to open, toggle, or stop.
  - Say/type **"stop"** to halt immediately.
  - Moving your physical mouse supersedes SpaceDive and pauses execution.
- **Safety Review Gate** — Pauses before destructive file actions, sending messages/emails, payments, exports/publishes, shell commands, or passwords. Also parses natural-language rules from your custom instructions (e.g., *"Ask before deleting clips. Never export without asking."*).
- **Dual Speed Controls** — Independent **Action Speed** (`Deliberate` / `Balanced` / `Fast`) and **Model Speed** (`Default` / `Fastest`).
- **Custom Instructions & Resettable Memory** — Editable system instructions and durable memory list with one-click reset.
- **Privacy First** — Screenshots and microphone audio live strictly in ephemeral RAM buffers and are pruned aggressively. Never written to disk.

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
