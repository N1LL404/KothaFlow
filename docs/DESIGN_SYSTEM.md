# KothaFlow Design System

## Direction

KothaFlow is a quiet, premium desktop instrument for turning speech into a precise written prompt. The interface borrows Apple's confidence in negative space, hairline structure and direct manipulation, but avoids impersonating macOS. Its identity comes from a monochrome editorial contrast: a single ink-black recording stage with a white microphone, set against warm paper surfaces and crisp technical typography.

The memorable element is the black recording stage and its living waveform. Everything around it remains restrained: no gradients, no decorative color, no rounded-card repetition without hierarchy, no generic dashboard metrics.

The product is deliberately bilingual. English carries the controls; Bangla appears where the user needs reassurance or where an output lives. Bengali glyphs use Noto Sans Bengali for readable conjuncts and line height.

## Tokens

### Color

| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#f3f2ee` | Warm neutral app canvas |
| `--surface` | `#fbfbf8` | Quiet panel surface |
| `--surface-strong` | `#ffffff` | Editable/primary surfaces |
| `--surface-muted` | `#eeede8` | Segmented controls, quiet fills |
| `--ink` | `#0d0f0c` | Primary text and primary buttons |
| `--ink-soft` | `#383b35` | Long-form original text |
| `--muted` | `#5d6058` | Secondary copy (contrast ≥4.5:1) |
| `--faint` | `#747770` | Tertiary metadata (large/incidental only) |
| `--line` | `#d8d6cf` | Structural hairlines |
| `--line-soft` | `#e4e2dc` | Internal dividers |
| `--panel` | `#0b0c0b` | Recording stage and overlay |
| `--on-dark` | `#f8f8f4` | Primary text on ink |
| `--on-dark-muted` | `#90938a` | Metadata on ink |
| `--danger-ink` | `#451b1b` | Destructive confirmations only |
| `--danger-bg` | `#f2e9e7` | Destructive feedback background |

No gradients are used. The only strong color shift is black ink on paper. Monochrome is not treated as a limitation; hierarchy comes from contrast, spacing, weight, and line.

### Type

- Primary: **Instrument Sans Variable** — distinctive, compact, excellent at negative tracking for product headlines.
- Bangla: **Noto Sans Bengali Variable** — full conjunct support, used as a fallback plus explicit Bangla text classes.
- Sizes: page title 25px / 580; stage headline 29–39px / 545, line-height 0.98; panel title 14px / 580; body 12–14px; metadata 9.5–11px. Editors 14px / line-height 1.64.
- Labels are sentence case, not uppercase tracking decoration.
- Headlines use tight tracking (–0.03 to –0.05em) as a deliberate contrast to generous vertical space.
- Timers and counts use tabular numerals.

### Space and shape

- 4/8px rhythm.
- Stage radius 22px; panels 18px; controls 11px; compact icons 8–9px; pills are reserved for metadata/status.
- Page gutters 32px at wide desktop, 26px below 1180px, 20px at compact widths.
- Two text panels share a single workspace, but their footer/actions differ by role.
- Borders are 1px and carry hierarchy; shadows are reserved for floating layers (overlay, popovers, modals, toast). No card drop shadows.

## Layout

### Main shell

```
┌ titlebar 46px ──────────────────────────────────────────────┐
│ mark  KothaFlow   Voice studio       engine   – □ ×          │
├ sidebar 228px ─┬ main scroll ────────────────────────────────┤
│ Studio        │ page header                    privacy chip  │
│ History       │                                             │
│ Dictionary    │ [ black recording stage ]                    │
│ Settings      │ [ spoken | mode | output | regenerate ]      │
│               │ [ original panel ] [ enhanced panel ]        │
│ shortcut card │                                             │
└───────────────┴─────────────────────────────────────────────┘
```

The sidebar collapses to a 74px icon rail below 1080px. Prompt panels move from two columns to one below 1120px. Settings index becomes non-sticky and disappears below 1050px.

### Recording stage

The stage is deliberately not symmetrical:
- left copy carries state and intention;
- right record button is the single dominant action;
- a full-width waveform and metadata row anchor the bottom.

The record button is 82px at desktop. Its rings only animate while recording. The idle waveform is an honest flat baseline because no audio is present; it never animates as if listening.

### Data and settings

History uses a master/detail arrangement: list left, editable record right. Settings uses a label/description left and control right pattern, with destructive data actions isolated in the privacy section.

## Components

- Buttons: primary ink fill, secondary white with hairline, quiet text actions with underline. Minimum heights 38px desktop, 32px compact.
- Icon buttons: consistent Lucide outline family, 1.8 stroke, 32px targets.
- Selects: custom listbox with descriptions, full keyboard support, Escape closes, click-away closes, focus remains on trigger.
- Segmented control: quiet track; selected segment uses raised white, never color.
- Toggle: 40×24, ink track when on, spring thumb.
- Inputs: 38px height, 11px radius, hairline border; focus is a 1px ink border plus 1px ring.
- Panels: hairline outer border, internal dividers, footer actions.
- Empty states: one quiet icon, a direct heading, one or two explanatory lines, and a real next action where useful.
- Modals: native `<dialog>` for focus trapping; subdued scrim; no auto-focus trap hacks.
- Toasts: ink surface, visible without color semantics; success/error also carry icons and text.

## Motion

Motion explains a change; it does not decorate idle states.

- Page entrance: 5px rise + fade, 240ms. One orchestrated transition per page.
- Recording rings: 2s pulse only while physically recording.
- Waveform bars: 90ms linear height changes driven by actual analyser data.
- Overlay entrance: 180ms scale/fade.
- Pressed buttons: 0.96–0.985 scale; no layout shift.
- All animation and transitions are disabled or reduced under `prefers-reduced-motion`.
- No parallax, floating cards, shimmer placeholders or simulated progress.

## Accessibility

- All primary text meets 4.5:1 on its surface; muted text is verified for body use.
- All controls meet usable desktop targets (32–44px).
- `:focus-visible` outlines are never removed.
- Icon-only buttons have `aria-label` + titles.
- Status messages use `role=status`/`aria-live`; errors use `role=alert`.
- Dialog uses native modal semantics.
- The recording button is a real button with an explicit state-dependent label.
- Reduced motion is respected globally.
- Keyboard navigation: Tab reaches all controls; custom selects support Arrow keys, Enter/Space, Escape and Tab-to-close.
- Text selectable for transcripts/prompts; UI chrome not selectable.

## Anti-patterns to avoid

- No gradients, neon accents, glassmorphism, or decorative glow.
- No fake waveform animation while idle.
- No content cards with identical radius and shadow at every level.
- No all-caps tracked labels as a default.
- No busy dashboard metrics or fake "saved" states.
- No emoji as functional icons.
- No invisible focus rings.
- No multiple simultaneous primary black buttons competing with the recording stage.

## Screen states

- **Boot:** centered mark, one honest indeterminate line, local-privacy note.
- **Ready:** black stage, white mic, flat baseline, two useful empty editors.
- **Starting:** copy changes to "One moment"; microphone connection is stated; cancel remains possible.
- **Recording:** stage becomes live; record button becomes stop; waveform reflects actual input; duration uses audio frames.
- **Processing:** stage reports the current backend stage; enhanced editor shows real stage, not prewritten text.
- **Ready result:** prompt is editable, undo/redo available, copy/paste immediately available.
- **Partial:** transcription remains visible, a clear banner explains enhancement needs attention, settings/retry actions are explicit.
- **Overlay:** compact ink surface; state, duration, waveform, stage/progress, cancel/stop/copy/insert/dismiss actions; no focus stealing.
