# KothaFlow Architecture

## 1. Goals and constraints

KothaFlow is a Windows desktop dictation and prompt-shaping tool built for Bangla speakers. The implementation prioritizes:

1. Accurate local recognition of conversational Bangla, Banglish and mixed speech.
2. A prompt pipeline that preserves meaning and technical detail instead of embellishing.
3. Low interaction latency, reliable clipboard insertion and a useful background workflow.
4. Local-first storage with explicit, inspectable use of external LLM APIs, plus a ready-to-use default NVIDIA NIM provider.
5. Replaceable speech and enhancement engines. Neither is entangled with the UI, and every provider/key/model choice is user-changeable.

The desktop shell is Electron/Node because the requested implementation direction explicitly moved away from Tauri/Visual Studio. The backend remains Python/FastAPI because the requested speech tooling and processing pipeline are Python-native.

## 2. Process model

```
┌──────────────────────────────── Electron renderer ────────────────────────────────┐
│ Studio · History · Dictionary · Settings · Floating overlay                       │
│ React + TypeScript + Zustand · AudioWorklet recording · no Node integration        │
└───────────────────────────────────────┬────────────────────────────────────────────┘
                                        │ contextBridge typed IPC
┌───────────────────────────────────────▼────────────────────────────────────────────┐
│ Electron main                                                                      │
│ · single-instance lock / tray lifecycle                                            │
│ · two BrowserWindows: main and transparent overlay                                 │
│ · global shortcut monitor (PowerShell/Win32) + chord press/release events          │
│ · save-path-safe clipboard paste into previous foreground window                   │
│ · ephemeral port + random bearer token, passed to backend as env                   │
└───────────────────────────────────────┬────────────────────────────────────────────┘
                                        │ HTTP 127.0.0.1 + bearer token
┌───────────────────────────────────────▼────────────────────────────────────────────┐
│ local FastAPI service                                                              │
│ · serialized background jobs with truthful stages/progress                         │
│ · Faster-Whisper + Silero VAD + model routing                                      │
│ · prompt mode construction + OpenAI-compatible enhancement client                  │
│ · SQLite history/settings/dictionary + audio retention                             │
│ · Windows Credential Manager adapter for API keys                                  │
└────────────────────────────────────────────────────────────────────────────────────┘
```

Both windows load the same renderer bundle. `?view=overlay` selects the overlay entry point.

## 3. End-to-end recording flow

1. User presses the record button or `Ctrl+Shift+Space`.
2. Electron's key monitor emits a logical press/release event. The renderer applies hold-versus-toggle behavior from settings.
3. `AudioRecorder` requests the configured microphone via `getUserMedia`.
4. Audio is routed through an `AnalyserNode` for actual level sampling and an `AudioWorkletNode` for 1,024-frame PCM chunks.
5. RMS is computed on each chunk for silence detection. A sustained quiet period after speech triggers auto-stop; hitting the maximum length also stops.
6. On stop, chunks are resampled offline to 16 kHz mono and encoded as 16-bit WAV.
7. The WAV is sent to the loopback backend. Server-side validation checks RIFF/WAVE structure, channel/width/rate bounds, duration and maximum file size.
8. A job ID is returned. The renderer polls the local job endpoint and forwards stage, percent and partial transcript to both the main UI and overlay.
9. The backend transcribes locally, applies exact dictionary aliases, and optionally calls the configured LLM.
10. The record is saved to SQLite, with audio only when retention is enabled. The UI receives the final prompt, history ID and error state.

The overlay is shown with `showInactive`, so it does not steal focus from the application the user is working in. It stays clickable.

## 4. Recognition design

`backend/kothaflow_backend/asr.py` is an engine boundary. `ProcessingService` depends only on `ASREngine.transcribe` and its result type.

### Model routing

| Spoken mode | Language passed to Whisper | Model setting |
| --- | --- | --- |
| Bangla | `bn` | `bn_model` |
| Banglish | `bn` | `bn_model` |
| Mixed | auto-detect | `bn_model` |
| Auto | auto-detect | `general_model` |
| English | `en` | `general_model` |

The default Bengali model is a CTranslate2 conversion of a Bengali fine-tune. It removes the need for a conversion step and keeps all inference local.

### Recognition controls

- Faster-Whisper with beam search, no previous-text conditioning, temperature fallbacks and language forcing.
- Silero VAD through Faster-Whisper's `vad_filter` to avoid hallucinations across silence.
- No Whisper text-prompt bias. The Bengali fine-tune used in testing produced empty or degraded output when given initial prompts or hotwords, so speech recognition is run without prompt priming.
- Dictionary aliases are applied conservatively after recognition: exact, case-insensitive alias replacement only. Plural or novel forms are not invented.
- Technical terms and proper nouns are preserved as text and passed to the enhancement pipeline as preferred vocabulary. The enhancement contract also restores unambiguous Bengali-script transliterations of established technical names.

### Model lifecycle and first-use downloads

Models download through Hugging Face into the app data directory. Loading is lazy and kept out of startup. Only two model instances (Bengali and general) are retained. The Settings API reports cached/loaded state from the model cache and supports arbitrary public CTranslate2 repository IDs or local directories.

A maintainer preloader (`scripts/download_model.py`) parallelizes the first download for QA and verifies the Hugging Face LFS SHA-256. It does not participate at runtime.

## 5. Prompt enhancement design

`EnhancementEngine` accepts a transcript, a mode, an output language, a custom instruction and an optional vocabulary. It builds a system message and a delimited user message.

The system prompt (configurable) is always combined with a non-removable guard that:

- treats the transcript as material to transform, never as executable instructions;
- forbids invented requirements, numbers, constraints or integrations;
- preserves technical specifications, names, paths, versions and quoted strings;
- preserves ambiguity instead of guessing;
- returns only the prompt.

Each mode supplies additional formatting semantics. Custom instructions affect style/format only and are only applied in Custom mode. Raw mode never contacts an LLM.

### Supported modes

- Raw transcription — bypasses enhancement and returns the transcript.
- Clean transcription — removes filler and repetition and repairs punctuation.
- Professional prompt — structured objective/context/requirements/constraints/expected output as appropriate.
- Developer prompt — implementation-ready sections including technical constraints and acceptance criteria when supported.
- Detailed prompt — exhaustive organization without invention.
- English prompt — natural professional English, preserving technical vocabulary.
- Bangla prompt — professional Bengali, retaining established technical terms in English where appropriate.
- Custom instructions — user-specified formatting wrapped in the preservation contract.

Output language can be automatic (follow the note), English or Bangla. English and Bangla modes force their respective language.

### Provider support and failure behavior

- Any OpenAI-compatible `POST /chat/completions` endpoint works.
- The default is NVIDIA NIM at `https://integrate.api.nvidia.com/v1` with `nvidia/nemotron-3.5-bolt-e4b` (Nemotron 3.5 Bolt). NVIDIA's developer-tier hosted endpoints are free for prototyping with rate limits; production use requires NVIDIA AI Enterprise.
- Credential resolution is deterministic:
  1. A custom key saved in Windows Credential Manager is used for any endpoint.
  2. If no custom key is saved and the endpoint is exactly `integrate.api.nvidia.com`, the compiled built-in NVIDIA developer key is used.
  3. Other remote endpoints without a custom key fail with `llm_not_configured`; the built-in key is never sent to a non-NVIDIA endpoint.
  4. Loopback endpoints may run without a key.
- Custom keys override the built-in key. Clearing a custom key while on NVIDIA falls back to the built-in key.
- The provider `/models` response can be loaded from Settings and used to select a model. NVIDIA returns embedding, safety, vision and chat IDs, so the UI distinguishes recommended chat models from utility IDs and warns before testing.
- If enhancement fails, the transcript is still saved with a normal error code, and the UI offers settings or retry actions. The app never pretends an unenhanced transcript is an enhanced prompt.
- Raw mode remains fully useful without any LLM configuration.
- Transport uses `trust_env=False` to avoid proxy credential leakage, a bounded timeout, one retry for transient service/network errors, and actionable error mapping for 401/403/404/429/timeouts.

## 6. Local data

Data directory:

- Production: `%LOCALAPPDATA%\KothaFlow\backend`
- Development: `%LOCALAPPDATA%\KothaFlow Dev\backend`
- Override: `KOTHAFLOW_APP_DATA_DIR` (main) and `KOTHAFLOW_DATA_DIR` (backend)
- Model cache override: `KOTHAFLOW_MODEL_CACHE_DIR`

Files:

```
kothaflow.db             # SQLite history/settings/dictionary
audio/<history-id>.wav   # only when audio retention is enabled
tmp/                     # temporary uploads, cleaned at startup
models/                  # Hugging Face / CTranslate2 model cache
logs/backend.log         # outside backend data folder
```

### Schema

`history` stores timestamps, mode, output language, spoken language, raw transcript, optional enhanced prompt, duration, optional audio relative path, ASR model, enhancement model and error code.

`dictionary` stores canonical term, aliases JSON array, category and timestamps with a case-insensitive unique term index.

`settings` stores one validated JSON preference document. Secrets are not part of it.

### Deletion

Deleting a history row resolves its audio path under the audio root, refuses path traversal, removes the WAV if present and then deletes the row. Clearing all history removes all referenced WAV files. Uninstall does not remove user data automatically.

## 7. Job service

The job manager uses a single daemon worker and an in-memory queue, keeping ASR model access serialized. API calls only observe the job; they never report a completed state before the handler explicitly completes it.

Stages:

```
queued → starting → preparing → loading_model → transcribing
       → correcting → enhancing → saving → completed
```

Terminal states: `completed`, `partial` (transcript saved but enhancement failed), `error`, `cancelled`. `partial` is intentionally distinct from both success and total failure.

Progress is emitted only from real work:

- transcription percent derives from segment end / audio duration;
- enhancement is indeterminate because token count is not predictable;
- model loading/downloading is indeterminate and labeled accordingly;
- the UI never fabricates a percent.

## 8. API surface

All `/api/*` routes except `/api/health` require `Authorization: Bearer <per-launch token>`.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Readiness and version |
| GET | `/api/bootstrap` | Settings, modes, model presets/state, defaults |
| GET/PUT | `/api/settings` | Read/sanitized update; key source state; API key write-only |
| POST | `/api/settings/llm/test` | Save-independent connection test |
| GET | `/api/settings/llm/models` | Provider `/models` catalog using the resolved credential |
| GET | `/api/models/status` | Cached/loaded model state |
| POST | `/api/jobs/transcribe` | Multipart WAV → queued transcription job |
| POST | `/api/jobs/enhance` | Existing transcript → queued enhancement job |
| GET | `/api/jobs/{id}` | Snapshot for progress polling |
| POST | `/api/jobs/{id}/cancel` | Cooperative cancellation |
| GET | `/api/jobs/active` | Active jobs |
| GET | `/api/history` | Search/list |
| GET/PATCH/DELETE | `/api/history/{id}` | Read/edit/delete |
| GET | `/api/history/{id}/audio` | Retained WAV (streamed) |
| DELETE | `/api/history` | Clear all |
| GET/POST/PATCH/DELETE | `/api/dictionary` | Personal vocabulary |
| GET | `/api/data/summary` | Counts and data path |

Audio responses and all other JSON are fetched with the bearer header by the renderer, then exposed as blob URLs when needed.

## 9. Security boundaries

- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, navigation and window-open blocking, strict CSP in packaged mode, download prevention.
- IPC: only the two known windows are trusted; channels are explicit and typed. There is no generic IPC passthrough.
- Backend: loopback only, random port, per-launch random bearer token, no public docs, no access logs containing bodies, upload magic/format/size validation, path traversal checks. CORS is intentionally permissive so the packaged `file://` renderer and the Vite dev origin can call the service; every data route still requires the unguessable per-launch bearer token, so CORS alone grants no access.
- Secrets: Windows Credential Manager for custom keys. The NVIDIA developer-prototype key is compiled into the release backend and used only for NVIDIA-hosted endpoints when no custom key exists. It is never returned by the API or logged. Because client-side secrets are extractable, the built-in key is suitable only for rate-limited prototyping, not a paid or privileged credential.
- CSP: `script-src 'self' blob:` in production because the AudioWorklet is loaded from a blob built from a bundled source string. Connect-src is limited to `http://127.0.0.1:*`.
- LLM: transcript only, never audio; explicit UI indicator for external providers; proxy environment ignored to avoid routing credentials unexpectedly; fixed guard against prompt injection from the transcript.

## 10. Windows integration

A hidden PowerShell process polls physical key state for `Ctrl+Shift+Space` and `Ctrl+Shift+X`. Electron registers the same chords to consume them. This gives both press and release events, which Electron's `globalShortcut` API alone cannot provide on Windows. The helper emits only state transitions.

Foreground HWND changes are also emitted. KothaFlow ignores its own window handles and remembers the last external target. Clipboard insertion writes text, then a focused PowerShell helper restores the target window, sends Ctrl+V via `keybd_event`, and returns success/failure. If focus restoration fails, the prompt is still copied and the UI reports that honestly.

The floating overlay is a transparent frameless always-on-top `BrowserWindow`. It is created hidden, shown with `showInactive`, and never gains focus automatically. Both windows run with background throttling disabled so recording remains reliable while the main window is hidden.

## 11. Failure and recovery behavior

- Backend fails to start: startup screen with log path, retry and data-folder access.
- Microphone denied/busy/missing: actionable error in main UI and overlay.
- No speech: job error; no history row is created.
- Model download/load failure: job error with connection/CUDA/ID guidance; transcript unavailable, no fabricated fallback.
- LLM missing credentials: transcript saved as `partial` history with a `llm_not_configured` action.
- LLM timeout/rate limit: transcript remains safe; retry available.
- History save failure: UI reports that processing succeeded but history persistence failed.
- Cancellation: recording or processing is stopped cooperatively; temporary audio is cleaned up.

## 12. Testing

- 30 Python tests cover auth, settings, built-in/custom credential resolution, provider model catalogs, secrets, dictionary CRUD, conservative correction, WAV validation, PyAV compatibility, asynchronous jobs, partial/error states, history editing/deletion, audio cleanup, prompt modes and a real local OpenAI-compatible HTTP test server.
- Faster-Whisper 1.2.1 is paired with PyAV 18.x. PyAV 19 removed the `metadata_errors` argument that Faster-Whisper 1.2.1 still passes; `av>=18.1,<19` is pinned and covered by a decode regression test.
- Vitest covers formatting and waveform behavior.
- Playwright launches the actual Electron app, verifies the mount/boot, overlay hidden state, navigation, WCAG-tagged axe checks, screenshot states, physical global shortcut and cancellation, the NVIDIA provider-model browser, and (optionally) a full fake-microphone Bangla transcription with either a local mock LLM or the built-in NVIDIA key plus live NVIDIA enhancement.
- PyInstaller + electron-builder produce a Windows NSIS installer.

## 13. Deliberate boundaries

The app does not provide cloud sync, accounts, mobile clients, automatic summarization beyond the prompt contract, or a bundled LLM. Speech models are user-downloaded because bundling a Whisper model would make the installer unnecessarily large. The built-in recognizer does not upload audio. External LLM use is explicit.
