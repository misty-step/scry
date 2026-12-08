---
surface: https://scry.mistystep.io/library
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/references, internal/store, internal/studio, internal/web, scripts/studio-smoke.cjs, scripts/tutor-smoke.cjs]
checks:
  - test: go test -p 2 -count=1 ./internal/references ./internal/web -run '^TestConceptStudio(References|RoundTrip|Private|Uses|Explorer)' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 -v ./internal/web -run '^Test(FB1StickyViewportAndSTUDIO1TutorBrowser|ConceptStudioBrowserSmoke)$'
---
# Learn and practice a concept [STUDIO-1]

## Journey

Open **Learn this concept →** after an answer or Reveal. Read the tutor’s explanation, read an inline worked example, and follow external resources. Dismiss the drawer to continue the pending review. Reopen the concept from Library to start focused practice.

## Contracts

The drawer leaves the review in place. Escape, Close and the backdrop restore focus to the launch link without moving the review. The private lesson uses the exact reviewed question and expected answer, the learner’s submission and recent struggles, and mastered connected concepts. It supplies a deterministic lesson and curated resources when providers are unavailable. External sources open in a separate tab and the tutor never asks the learner to self-grade.

Direct visits show the same lesson and a contextual return action. Practice uses scoped recall, ordinary scheduled admission and supplemental practice that preserves FSRS. The tutor supports keyboard and touch, respects reduced motion and fits 1440×900 and 390×844 without horizontal scrolling or browser errors. Existing Studio explorer and diagram bookmarks use the /studio subroute.
