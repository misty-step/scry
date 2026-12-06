---
surface: https://scry.mistystep.io/library
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/references, internal/store, internal/studio, internal/web, scripts/studio-smoke.cjs]
checks:
  - test: go test -p 2 -count=1 ./internal/references ./internal/web -run '^TestConceptStudio(References|RoundTrip|Private|Uses)' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 -v ./internal/web -run '^TestConceptStudioBrowserSmoke$'
---
# Learn and practice a concept [STUDIO-1]

## Journey

Open Learn this concept from review, explore the diagram and references, and return to the same review. Reopen the concept from Library and start focused practice.

## Contracts

After an answer or Reveal I can follow a full-width **Learn this concept →** strip naming the concept to a private Concept Learning Studio. The strip sits directly below the review, with a concept icon and signal dot. I can also open it from Library's Concepts view. The Studio gives me the core intuition, why it works and a concrete example in short sections. The three-step diagram highlights the matching lesson section when I select a stop by mouse, touch or keyboard. Curated concepts open with a visible editorial plate, a ready-to-read lesson and references. The plate reserves its space as it loads, and motion follows my device settings. Three to five references open in separate tabs. Scry caches discovered references for later visits.

**← Back to review** returns me to the same review and queue position, without grading or advancing again. **Practice cards for this concept** opens concept-scoped recall, leaving the original session available. Scored recall keeps the ordinary scheduling rules, and optional practice leaves the schedule alone. Conceptual cards never show word diffs or manual rating controls. The loop retains the 16 px Quiet Focus dot grid and stone palette and fits 1440×900 and 390×844 without horizontal scrolling or browser errors.
