---
surface: https://scry.mistystep.io/library
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/references, internal/store, internal/studio, internal/web, scripts/studio-smoke.cjs]
checks:
  - test: go test -p 2 -count=1 ./internal/references ./internal/web -run '^TestConceptStudio(References|RoundTrip|Private|Uses|Explorer)' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 -v ./internal/web -run '^TestConceptStudioBrowserSmoke$'
---
# Learn and practice a concept [STUDIO-1]

## Journey

Open Learn this concept from review, explore the diagram and references, and return to the same review. Reopen the concept from Library and start focused practice.

## Contracts

After an answer or Reveal I can open **Learn this concept →**. The private page has one row with the Scry mark and **← Review** or **← Library**. A framed paper sheet on the stone dot grid shows the concept title, summary, mastery dots, real card and review counts, and **Practice concept →**.

I can choose any card in the concept’s practice scope, including cards in its sub-concepts. The explorer shows its question, answer, available notes and card link. A device with a local speech voice can read the answer aloud. Further study brings together saved materials, verified or curated references, diagrams and worked examples. External sources open in a separate tab. Selecting a diagram stop highlights its lesson section. Directional bridge cards appear under Prerequisites or Builds on. Empty sides disappear.

Returning to review preserves my queue position and pending answer. Practice uses scoped recall, ordinary scheduled admission and supplemental practice that preserves FSRS. Conceptual cards never show word diffs or manual rating controls. The page supports keyboard and touch, light and dark themes, and fits 1440×900 and 390×844 without horizontal scrolling or browser errors.
