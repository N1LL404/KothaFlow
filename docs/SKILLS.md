# Skills discovery and application

The project brief required skills discovery before architecture or implementation. This was done with the `find-skills` skill and the Skills CLI.

## Discovery

Commands used (representative):

```powershell
npx skills find "react typescript"
npx skills find tauri
npx skills find fastapi
npx skills find whisper
npx skills find "ui ux design"
npx skills find accessibility
npx skills find sqlite
```

The harness also advertised local skills. The relevant locally available skills were opened and read through the skill tool: `frontend-design`, `electron-development` and `playwright-best-practices`.

Relevant results and dispositions:

| Skill | Source / installs | Use |
| --- | --- | --- |
| `ui-ux-pro-max` | nextlevelbuilder, ~498K installs | Installed and applied for monochrome visual direction, typography/contrast constraints, motion discipline and final UI checks. Its local search script was incomplete in this install, so the skill's written design rules and pro-rules were applied directly. |
| `frontend-design` | local installed skill | Applied for the design plan, typography choices, layout restraint, content voice and self-critique. |
| `electron-development` | local installed skill | Applied to Electron main/preload separation, context isolation, IPC restrictions, window management and electron-builder packaging. |
| `playwright-best-practices` | local installed skill | Applied to Electron E2E structure, locator strategy, fake microphone testing and the validation loop. |
| `find-skills` | local installed skill | Used first, before architecture or code, to search the skills ecosystem and identify relevant candidates. |
| `fastapi-best-practices` | marketplace, ~135 installs | Discovered but not installed. The install count was below the skill verification threshold; FastAPI implementation followed established engineering practice and was validated with 24 tests. |
| `tauri-v2` | marketplace, ~17 installs | Not used. The requested implementation switched from Tauri to Node/Electron, so Tauri guidance would be unrelated. |
| `accessibility-audit` | marketplace, ~1.7K installs | Discovered. The UI was instead audited with axe-core (WCAG 2 A/AA tags) inside the real Electron E2E run, and the installed design skill's accessibility rules were applied. |

No Whisper/ASR-specific development skill with enough credibility was available. Speech work followed the upstream Faster-Whisper, CTranslate2, Silero and Hugging Face documentation plus a real model-backed test.

## Application notes

- The design system is documented in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
- UI was built in React/TypeScript with no off-the-shelf component kit; select menus, toggles, dialogs, waveform and overlay were authored intentionally.
- Electron security follows context isolation, sandboxing, a restricted preload bridge, navigation blocking and production CSP.
- Playwright's Electron testing guidance was used with a real ElectronApplication, fake microphone and a local mock LLM server.
- Prompt/ASR dependency pins were validated by actual audio decode and real Bengali transcription after discovering an upstream PyAV 19 incompatibility.

## Additions not covered by a skill

- Bengali scientific/terminology preservation and transliteration rules are app-specific product logic.
- Windows global key press/release monitoring and focused-app insertion use a small PowerShell/Win32 helper because Electron `globalShortcut` cannot expose key release on Windows and a native Node module was deliberately avoided (no Visual Studio requirement).
- Local model download integrity checks, SQLite schema, and token-scoped loopback API were designed and tested specifically for this app.
