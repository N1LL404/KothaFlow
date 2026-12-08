# Verification Record

Date: 2026-12-09  
Platform: Windows 11 Pro 26200, AMD Ryzen 5 5600G, 28 GB RAM, NVIDIA RTX 5060  
Desktop shell: Electron 45.6.1 / Node 26.13.1  
Backend: Python 3.12.16, FastAPI, Faster-Whisper 1.2.1, CTranslate2 4.9.2, PyAV 18.1.1

No API key material appears in this document or in the repository.

## Automated tests

| Suite | Result |
| --- | --- |
| TypeScript typecheck (main, preload, renderer) | passed |
| Vitest (formatting, waveform, prompt undo/redo) | 11 passed |
| pytest backend suite | 30 passed |
| Playwright Electron, shell + global shortcut | 2 passed |
| Playwright Electron, built-in NVIDIA provider model browser | 1 passed |
| Playwright Electron, speech pipeline with mock LLM | 1 passed |
| Playwright Electron, speech pipeline with live NVIDIA built-in key | 1 passed |
| Packaged PyInstaller backend, built-in credential + 32-model catalog + live test | completed |
| Packaged app install/launch/uninstall | passed |
| Axe accessibility checks | no critical or serious WCAG 2 A/AA violations after fixes |

The Playwright shell test covers boot, overlay hidden state, navigation across all four views, WCAG-tagged axe scans, a 960×700 compact layout, and clipboard copy.

The physical shortcut test covers:

1. Hiding the KothaFlow main window.
2. Sending OS-level `Ctrl+Shift+Space` through Win32 keyboard events.
3. Observing the real always-on-top overlay become visible in recording state.
4. Sending OS-level `Ctrl+Shift+X`.
5. Observing the overlay hide and the renderer return to Ready.

## Real speech recognition

Test audio: synthetic Bangla TTS, 8.69 seconds, 16 kHz mono PCM WAV:

> আমি Next.js এবং TypeScript দিয়ে একটা ড্যাশবোর্ড বানাতে চাই। এতে ইউজার লগইন থাকবে এবং একটা REST API থেকে ডেটা আসবে।

Model: `SayedShaun/bengali-whisper-medium-ct2` (774,731,149 bytes; SHA-256 verified against the Hugging Face LFS metadata). CPU int8, beam size 5.

Local output (leading malformed dependent-vowel sign removed by the ASR cleanup):

> নেক্সট জিজ এবং টাইপ স্ক্রিপ্ট দিয়ে একটা ড্যাশবোর্ড বানাতে চাই এতে ইউজার লগিন থাকবে এবং একটা রেস্ট অ্যাপি থেকে ডেটা আসবে

Standalone ASR wall time: 11.5 seconds for 8.69 seconds of audio on CPU. No cloud audio upload.

## Live NVIDIA integration

The default provider is NVIDIA NIM at `https://integrate.api.nvidia.com/v1` with model `nvidia/nemotron-3.5-bolt-e4b`. The live end-to-end test used the real local ASR model above and the built-in developer credential (`api_key_source = builtin`, no custom key in Windows Credential Manager). The request/response pipeline returned (observed output, excerpt):

> Objective: Next.js এবং TypeScript ব্যবহার করে একটি ড্যাশবোর্ড তৈরি করা।
> Context: ড্যাশবোর্ডে ইউজার লগইন ফাংশনালিটি থাকবে এবং ডেটা একটি REST API থেকে আসবে।
> Requirements: ইউজার লগইন, REST API থেকে ডেটা ফেচিং।
> Constraints: নির্দিষ্ট কোনো সীমাবদ্ধতা নেই।
> Expected output: কার্যকরী ড্যাশবোর্ড অ্যাপ্লিকেশন।

The enhancement preserved the technical names and did not invent extra requirements. The full path took about 28 seconds including browser launch, fake-microphone capture, local ASR, the external request, history writes and test assertions. NVIDIA's hosted developer models are free for prototyping with rate limits; production use requires NVIDIA AI Enterprise.

The provider model browser test saved the NVIDIA defaults, loaded the 32 model IDs exposed by the key, and selected the recommended `Nemotron 3.5 Bolt` entry. The catalog includes embedding, safety, vision and utility IDs that are not chat models, so the UI marks verified chat models and warns before testing arbitrary IDs.

## Packaged backend

The PyInstaller backend was started directly from `backend/dist/kothaflow-backend/` with `KOTHAFLOW_BUILTIN_LLM_KEY` unset and the generated secret module already removed from the source tree. It was verified for:

- `/api/health` -> 200, local engine ready.
- Unauthorized bootstrap request -> 401.
- Authorized bootstrap -> 8 prompt modes, secure storage available.
- `/api/settings` -> `provider=NVIDIA`, `model=nvidia/nemotron-3.5-bolt-e4b`, `api_key_source=builtin`, `has_api_key=true`.
- `/api/settings/llm/models` -> 32 model IDs, provider `NVIDIA`, `key_source=builtin`.
- `/api/settings/llm/test` -> `ok=true`, served model `nvidia/nemotron-3.5-bolt-e4b`, 346 ms.
- No key material appeared in API responses or backend logs.
- Real raw transcription with the Bengali model -> completed in the prior packaged check using the same backend layout.

The installed app layout uses the same backend folder as an Electron extra resource. After silent installation, the backend under `<install>\resources\backend\` was checked directly with `KOTHAFLOW_BUILTIN_LLM_KEY` unset: `api_key_source=builtin`, 32 models, and a live test succeeded against `nvidia/nemotron-3.5-bolt-e4b` in 362 ms. The backend log contained no `nvapi-` material.

## Packaging

- Backend: PyInstaller onedir, console subsystem but launched hidden, 286.6 MB.
- Desktop: Electron-builder NSIS, per-user install, no Visual Studio dependencies.
- App icon and installer icon generated as monochrome multi-resolution assets.
- Installer: `release/KothaFlow-1.0.0-x64-setup.exe` (196.93 MB).
- SHA-256: `738A193B0BBD43FB1B12B80CD2521D6B79FB58E5FDDBA9055B9D0C06070AE747`.
- Silent installation with `/S /D=...` exited 0, placed `KothaFlow.exe` and the packaged backend under the install directory, and uninstalled cleanly with the generated uninstaller.
- The installed application launched from the install directory, displayed the KothaFlow window, started its bundled backend executable, and used the built-in NVIDIA credential (`Transcripts → NVIDIA`) with no custom key stored in Windows Credential Manager.
- The installer is unsigned; Windows SmartScreen may show a warning for an unsigned local build.

## Manual checks

- Windows focused-app clipboard insertion helper was exercised against a foreground WinForms textbox; it returned `PASTED` and the copied Unicode Bangla/English text appeared in the target. The automated suite does not include this scenario because the test runner shares an interactive desktop and other applications can steal focus.
- Live API connectivity was verified against NVIDIA with the built-in developer credential; no custom key was stored in Windows Credential Manager during the check.
- Real physical microphone hardware was not available to the automated runner; the full microphone path was exercised through Chromium's fake audio capture using the real WAV, AudioWorklet, resampling, upload and backend pipeline.

## Known environment requirements

- First use of a speech model downloads it from Hugging Face; the Bengali model is ~740 MB.
- External prompt enhancement uses the built-in NVIDIA developer key or a user-supplied custom key and requires internet access. NVIDIA's hosted developer endpoints are free for prototyping with rate limits; production use requires NVIDIA AI Enterprise.
- Because the built-in credential ships inside a desktop bundle, it is extractable and must not be treated as a secret for production or privileged use.
- The installer is unsigned.
- The app is a desktop Windows product; the renderer is Chromium/Electron, not a browser-hosted website.

## Upstream issues found and addressed

- Faster-Whisper 1.2.1 is incompatible with PyAV 19.x due removal of the `metadata_errors` kwarg. The backend pins `av>=18.1,<19` and includes an audio-decode regression test.
- The Bengali fine-tune produced empty output when given Whisper initial prompts or hotwords. Text prompting was removed; vocabulary is applied through conservative alias correction and the enhancement contract. This was discovered with a real model test, not a mock.
