# KothaFlow

KothaFlow (কথাFlow) is a Bangla-first voice-to-prompt desktop application for Windows. Speak naturally in Bangla, Banglish, English, or a mixture of them, and leave with an editable prompt you can paste into any application.

It runs speech recognition locally with Faster-Whisper and Silero VAD. Prompt enhancement works out of the box through NVIDIA NIM using the built-in default model, Nemotron 3.5 Bolt, with a built-in NVIDIA developer-prototype credential. The provider, model and API key are all replaceable, and any OpenAI-compatible endpoint can be used. Audio never leaves the device.

## Preview

![KothaFlow Studio after a real Bangla recording and live NVIDIA enhancement](docs/screenshots/studio.png)

| Live overlay | Settings | NVIDIA provider models |
| --- | --- | --- |
| ![KothaFlow floating recording overlay](docs/screenshots/overlay-ready.png) | ![KothaFlow settings](docs/screenshots/settings.png) | ![NVIDIA model catalog in KothaFlow](docs/screenshots/provider-models.png) |

The screenshots come from the Playwright acceptance runs, not mockups.

## What is implemented

- **Real voice capture** using the Web Audio API and an AudioWorklet, with chunk buffering, live waveform levels, microphone picker, automatic silence stopping and a maximum-length guard.
- **Global dictation** with `Ctrl+Shift+Space` for hold-to-talk or toggle recording, and `Ctrl+Shift+X` for cancellation. Works while KothaFlow is in the tray or another app is in front.
- **Floating recording widget** above other windows with live levels, elapsed time, real job progress, clipboard copy and direct paste into the app you came from. The prompt remains editable in Studio.
- **Bengali speech recognition** through configurable CTranslate2 Whisper models. Bangla, Banglish and mixed modes use the Bengali model; English and auto use the general model. Bengali language mode forces `language=bn`. Silero VAD runs inside Faster-Whisper.
- **Personal dictionary** with exact aliases, conservative transcript correction and prompt guidance. It never fuzzy-matches or invents a term.
- **Eight prompt modes**: Raw, Clean, Professional, Developer, Detailed, English, Bangla and Custom instructions.
- **A configurable system prompt** plus a non-removable preservation guard. The enhancement layer never invents requirements, never silently changes technical specifications, preserves names, versions and paths, and treats the transcript as content rather than instructions.
- **Local history** in SQLite with search, editing, copy, delete, optional WAV retention and audio playback.
- **Ready-to-use enhancement**: NVIDIA's OpenAI-compatible NIM endpoint is the default, using Nemotron 3.5 Bolt as the fastest tested free prompt model. A built-in developer key is compiled into the release backend, while a custom key saved in Settings overrides it.
- **Provider model browser**: load every model ID currently exposed by the configured provider and choose one, with the verified free NVIDIA chat models highlighted and a warning for utility/embedding IDs.
- **Privacy-first credentials**: a custom API key goes to Windows Credential Manager, never SQLite, localStorage or logs. The renderer only receives key state and source (`builtin`, `custom`, or `none`).
- **Single-instance desktop app** with a system tray, custom titlebar, monochrome design system and reduced-motion support.
- **Real Windows packaging**: Electron + electron-builder NSIS installer with a PyInstaller-packaged Python backend.

## Stack

| Layer | Technology |
| --- | --- |
| Desktop | Electron, Node.js, React 19, TypeScript, Vite |
| Main process | Electron IPC, tray, global shortcuts, floating BrowserWindow, clipboard insertion |
| Local backend | Python 3.12, FastAPI, Uvicorn |
| ASR | Faster-Whisper, CTranslate2, Silero VAD |
| Storage | SQLite, local files, Windows Credential Manager |
| Enhancement | OpenAI-compatible chat completions API |
| Packaging | electron-builder (NSIS), PyInstaller |

Tauri was intentionally not used. The desktop shell is Node/Electron, as requested. No Visual Studio C++ build tools are required.

## Prerequisites

- Windows 10 or 11 (Windows 11 recommended)
- Node.js 22.12+ (tested with Node 26)
- [uv](https://docs.astral.sh/uv/) for the Python backend and Python 3.12
- Internet access for the first speech-model download and for remote LLM endpoints

Python 3.12 is fetched/managed by `uv`; it does not need to be your system default.

## Development

```powershell
npm install
npm run backend:install
npm run dev
```

`npm run dev` starts the Vite renderer and Electron. Electron starts the FastAPI backend automatically from `backend/.venv`, chooses an ephemeral loopback port and a per-launch bearer token.

The production installer embeds the built-in NVIDIA key in the compiled backend. Source development builds do not include a bundled key by default; either add a custom key in Settings or provide `KOTHAFLOW_BUILTIN_LLM_KEY` to the backend environment while developing.

During development app data lives in:

```
%LOCALAPPDATA%\KothaFlow Dev\backend
```

Production data lives in:

```
%LOCALAPPDATA%\KothaFlow\backend   # SQLite, retained WAVs, models
%LOCALAPPDATA%\KothaFlow\logs      # backend logs
```

Useful checks:

```powershell
npm run typecheck     # TypeScript, main + preload + renderer
npm test              # Vitest component/unit tests
npm run backend:test  # pytest: API, jobs, prompt rules, dictionary, LLM mock server
npm run test:e2e      # Playwright electron shell + navigation smoke test
```

To also run the model-backed Bengali speech and local mock-LLM end-to-end test:

```powershell
$env:KOTHAFLOW_E2E_SPEECH = "1"
$env:KOTHAFLOW_E2E_BN_MODEL = "C:\path\to\bengali-whisper-medium-ct2"
npm run test:e2e
```

The speech test uses Chromium's fake microphone with `e2e/fixtures/bangla-sample.wav`. It records actual audio through the AudioWorklet, transcribes it with the local model, and verifies the enhanced prompt against a local OpenAI-compatible mock server.

To run the same recording test against live NVIDIA and also verify the built-in provider-model browser, provide the built-in key to the development backend environment and run:

```powershell
$env:KOTHAFLOW_BUILTIN_LLM_KEY = "<your NVIDIA developer key>"
$env:KOTHAFLOW_E2E_SPEECH = "1"
$env:KOTHAFLOW_E2E_LIVE_NVIDIA = "1"
$env:KOTHAFLOW_E2E_BN_MODEL = "C:\path\to\bengali-whisper-medium-ct2"
npm run build
npx playwright test -g "NVIDIA|configured LLM"
```

The key is read from the environment for the test backend and is never written into source or command arguments of the app. A custom key saved through Settings also works for live testing.

## Build the Windows installer

```powershell
npm run build:win
```

This runs type checks, tests, backend tests, the PyInstaller backend build, the Vite/Electron build and the NSIS installer. The result is in:

```
release\KothaFlow-1.0.0-x64-setup.exe
```

To build a release with a built-in NVIDIA developer key, set the key only for the build process:

```powershell
$env:KOTHAFLOW_BUILTIN_LLM_KEY = "<NVIDIA developer key>"
npm run build:win
```

`build-backend.ps1` compiles the key into the backend and removes the generated secret module from the source tree when it finishes. If the variable is absent, the installer is built without a built-in key and relies on a custom credential entered in Settings. The key is not added to `README.md`, source control, or `.env` files.

The installer is unsigned. Windows SmartScreen may ask for confirmation for an unsigned local build. It was also verified by silent install, packaged-app launch, bundled-backend startup and clean uninstall.

Installer SHA-256 for the verified build:

```
738A193B0BBD43FB1B12B80CD2521D6B79FB58E5FDDBA9055B9D0C06070AE747
```

To create an unpacked application directory instead:

```powershell
npm run dist
```

### Model download

The default Bengali model is [`SayedShaun/bengali-whisper-medium-ct2`](https://huggingface.co/SayedShaun/bengali-whisper-medium-ct2), a CTranslate2 conversion of a Bengali fine-tune. It is about 740 MB. The default general model is `Systran/faster-whisper-small`.

The first recording downloads the selected model once into the KothaFlow backend data directory and reuses it offline. The Settings screen reports whether each configured model is cached locally. Settings also accepts any public CTranslate2 model repository or a local model directory. Models are loaded lazily, keeping startup light.

If a Hugging Face download fails, inspect:

```
%LOCALAPPDATA%\KothaFlow\logs\backend.log
```

A maintainer utility can preload and checksum the Bengali model with parallel range requests:

```powershell
backend\.venv\Scripts\python.exe scripts\download_model.py
```

### Prompt enhancement setup

Prompt enhancement works immediately after installation:

- **Provider**: NVIDIA
- **Base URL**: `https://integrate.api.nvidia.com/v1`
- **Default model**: `nvidia/nemotron-3.5-bolt-e4b` (Nemotron 3.5 Bolt)
- **Credential**: the built-in NVIDIA developer-prototype key

The default is visible at **Settings → Prompt enhancement**. NVIDIA's hosted NIM models are free to use for prototyping and development, with rate limits; production use requires NVIDIA AI Enterprise.

To customize:

1. Open **Settings → Prompt enhancement**.
2. Enter a different OpenAI-compatible base URL and model, or choose **Use fastest default**.
3. To override the built-in key, paste your own key. It is saved in Windows Credential Manager and takes precedence. Remove it to fall back to the built-in NVIDIA key on NVIDIA's endpoint.
4. Choose **Save & load available models** to fetch the provider's model IDs, then pick one from the resulting list. The recommended free NVIDIA chat models are shown as quick chips.
5. Choose **Save & test** to verify the live endpoint.

For a local server (for example Ollama with an OpenAI-compatible endpoint), a key can be omitted. KothaFlow never sends audio to the enhancement service; only the transcript is sent, and Raw mode avoids the call entirely.

Security caveat: a built-in secret shipped inside a desktop installer is extractable by anyone who has the installer. The built-in key here is intended only for rate-limited NVIDIA prototyping. Do not reuse this design with a paid or privileged production credential.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Start/finish dictation | `Ctrl+Shift+Space` |
| Cancel recording/processing | `Ctrl+Shift+X` |
| Close overlay (when finished) | `Esc` while the overlay has focus |

`Ctrl+Shift+Space` respects the shortcut behavior selected in Settings: hold to talk, or press to start/stop. Closing the main window keeps KothaFlow in the tray so dictation stays available; use the tray menu to quit.

## Architecture

```
React renderer
  ├─ AudioWorklet → 16 kHz mono WAV
  ├─ Studio / History / Dictionary / Settings
  └─ Floating overlay renderer
        │ typed contextBridge IPC
Electron main process
  ├─ global shortcut monitor (PowerShell + Win32 key state)
  ├─ tray, window management, clipboard + focused-app paste
  ├─ session token + ephemeral loopback port
  └─ lifecycle of local backend
        │ HTTP 127.0.0.1 + per-launch bearer token
FastAPI backend
  ├─ Faster-Whisper + Silero VAD
  ├─ prompt pipeline + configurable LLM endpoint
  ├─ SQLite history/settings/dictionary
  └─ Windows Credential Manager for the API key
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full data flows, API endpoints, security boundaries and failure behavior, [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) for the visual system, [docs/VERIFICATION.md](docs/VERIFICATION.md) for the acceptance evidence, and [docs/SKILLS.md](docs/SKILLS.md) for the required skills discovery record.

## Verification and testing

- 30 Python tests cover authentication, settings, built-in/custom credential resolution, provider model catalogs, secrets, dictionary CRUD, conservative correction, WAV validation, Faster-Whisper/PyAV audio decoding, asynchronous jobs, partial/error states, history editing/deletion, audio cleanup, prompt modes and a real loopback OpenAI-compatible HTTP server.
- Vitest covers formatting, waveform behavior and prompt undo/redo grouping.
- Playwright launches the real Electron app and verifies boot, overlay hidden state, navigation, WCAG-tagged axe accessibility checks, a compact responsive layout, the physical global shortcut and cancellation, the full NVIDIA provider model browser, and an opt-in fake-microphone Bangla recording through the full local ASR and live NVIDIA enhancement path.
- The packaged backend executable is smoke-tested with the built-in key and with no build-time environment key present.
- PyInstaller + electron-builder produce the NSIS installer.

## Privacy

- Audio is captured locally and transcribed locally. It is never uploaded by the built-in recognizer.
- Prompt text is sent only to the enhancement endpoint you configure, and only for modes other than Raw.
- The UI indicates when enhancement is external (`Transcripts → provider`), and shows whether the built-in or a custom key is in use.
- Audio retention is off by default.
- Custom API keys are stored with Windows Credential Manager. The built-in NVIDIA prototype credential is compiled into the backend bundle; it is never shown in the UI or returned by the local API, but it is extractable from a distributed bundle by design limitations of client-side secrets.
- The built-in key is only sent to `integrate.api.nvidia.com`. A custom saved key always overrides it; other provider endpoints require their own key.
- The local HTTP service binds to `127.0.0.1`, uses a random per-launch bearer token, and is not reachable from the network.
- App history, SQLite database and model cache live under `%LOCALAPPDATA%\KothaFlow\backend`; logs are in `%LOCALAPPDATA%\KothaFlow\logs`. No telemetry is implemented.

## Project layout

```
backend/
  kothaflow_backend/   FastAPI service, ASR, LLM pipeline, SQLite
  tests/               API, jobs, prompt, dictionary, mock LLM tests
  run.py               dev + PyInstaller entry point
electron-builder.yml   Windows NSIS packaging
e2e/                   Playwright Electron tests and audio fixture
resources/             hotkey/paste PowerShell helpers, app icon
scripts/               backend build and model preloader
src/
  main/                Electron main process
  preload/             typed IPC bridge
  renderer/            React app and overlay
  shared/              shared TypeScript contracts
docs/                  architecture, design, verification, skills, screenshots
```

## Attribution

- Bengali fine-tune: `SayedShaun/bengali-whisper-medium` (format conversion by SayedShaun; underlying Bengali.AI winning solution by tugstugi / team Chimege), Apache-2.0.
- Whisper by OpenAI; Faster-Whisper and CTranslate2 by their respective authors.
- Silero VAD by Silero.
- KothaFlow application code is currently marked `UNLICENSED` for this delivery.
