---
surface: https://scry.mistystep.io/study
covers: [DESIGN.md, internal/web, scripts/tutor-smoke.cjs]
checks:
  - test: SCRY_BROWSER_SMOKE=1 go test -count=1 ./internal/web -run "^TestFB1StickyViewportAndSTUDIO1TutorBrowser$"
---
# Reach review actions in the first viewport

## Journey

Grade a card and reach the result and its disclosure in the first viewport at desktop and phone sizes.

## Contracts

At 1440×900 and 390×844, in light and dark, the normal review shows a primary continuation and one disclosure within the initial viewport. Opening it reveals the comparison, Learn this concept and the card menu with Edit card, Snooze and Delete. Preserve keyboard access and scroll freely for long material. A compact comparison keeps the full learner answer and expected answer reachable in the same document. The prompt stays anchored when checking resolves. The action row wraps to fit without horizontal overflow. Copy ID is not on Study or its review (owner ruling 2026-12-08); it lives on the card's own page and in Topics rows, where it announces the copied stable reference without moving focus.

Edit changes the current card and concept in place while preserving the original scored review and FSRS state. Snooze until tomorrow uses the learner’s time zone, records no review on a waiting card, and only defers eligibility or the post-answer next date. Sustained parent suspension uses bridge holds and explicit release. Delete advances to the next eligible card or Done and has a 30-day undo in Recently removed. History remains in original order with immutable review text and grades.
