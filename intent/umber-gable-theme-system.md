# Adopt Misty Step Umber Gable Aesthetic & Universal System Light/Dark Theme

Bring Scry (`https://scry.mistystep.io`) into the Misty Step Umber Gable aesthetic family — honoring `mistystep.io`'s warm archival editorial craft while leaving tasteful room for Scry's calm, long-session spaced-repetition focus — with mandatory System-default Light and Dark theme support across every view.

Sign-in, Study and the concept lesson share Manaburn’s archival palette, ink actions, segmented navigation and compact footer. Keep the Quiet Focus reading hierarchy in [DESIGN.md](../DESIGN.md). Preserve the same theme preference across surfaces.

## Requirements

### 1. Harmonized Umber Gable Aesthetic (with Study-Native Poise)
- Update `DESIGN.md` and Scry's stylesheets/templates to harmonize with Misty Step's Umber Gable family:
  - **Light theme:** warm archival paper (`#ECE7DB` canvas, `#F3EFE5` elevated study card surface, `#1B1A16` ink, `#5E5A4F` muted ink, `#1B1A1626` 1px hairlines, cobalt `#2851BB` for editorial emphasis and phase marks, deep blue `#21479F` for controls and focus, high-contrast `#1B1A16` ink-pill primary actions with `#F3EFE5` text).
  - **Dark theme:** deep editorial slate (`#0E1115` canvas, `#13171C` elevated study card surface, `#ECE8DE` warm off-white ink, `#9AA2AB` muted ink, `#ECE8DE1F` 1px hairlines, cornflower `#8AAFFF` editorial accents and `#96B7FF` interactive cues, high-contrast `#ECE8DE` warm-paper primary actions with `#0E1115` text).
  - **Typography:** self-hosted `Instrument Serif` for editorial headings and deck titles (at most one subtle italic accent per page hero), `IBM Plex Sans` for cards, answers, explanations, and controls, `IBM Plex Mono` for schedules, intervals, FSRS stats, and keyboard shortcuts (`tabular-nums`). Zero external font network dependencies.
  - **Study-native variation:** Do NOT copy `mistystep.io`'s marketing dot-field onto study sessions — keep review sessions distraction-free, ultra-legible, keyboard-first, and calm while feeling unmistakably designed by the same studio.

### 2. Universal System Theme Default + Full Light & Dark Support
- Default to the learner's OS theme (`prefers-color-scheme`) on initial load, react live to OS theme changes when no manual override is saved, and expose a crisp accessible Light/Dark toggle in the shared navigation bar across every view (landing page, dashboard, `Queued / Learning / Mastering` deck views, live study/review session, card editor/creation, settings).
- Zero flash of wrong theme (FOUC) on page load; all semantic verdict colors (`Correct`, `Almost`, `Incorrect`, bridge holds, focus rings) pass WCAG AA contrast (`>= 4.5:1` text, `>= 3:1` UI borders) in BOTH Light and Dark themes.
- Zero horizontal overflow at `390px` mobile width; touch targets `>= 44px` on mobile.

### 3. Zero Functional Regressions + Blind Verdict Visual Exploration
- Preserve every existing Go test, SQLite/FSRS contract, keyboard shortcut, auth/billing test-mode adapter, and `/healthz` endpoint (`go build ./... && go test ./... && go vet ./...` must pass cleanly).
- Because this is a major visual redesign, explore **2–3 distinct high-craft Umber Gable variations for Scry** on separate branches/previews (e.g., varying card warmth, editorial density, and study-session framing while staying true to the Umber Gable palette and typography).
- Run cross-family blind end-user verification with screenshots & walkthrough videos across Light AND Dark themes at `1440×900` and `390×844` covering landing, dashboard, deck curation, and an active study review session.
- Open a **Blind Verdict deck** (`scry-umber-gable-loop1`) via Overmind Verdict (`POST https://overmind.mistystep.io/verdict/api/lists` + items, using `Authorization: Bearer $OVERMIND_TELEMETRY_TOKEN` + CF Access headers) and report run status `AWAITING_VOTE` for owner selection before merging to `master`.