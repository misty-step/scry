---
# Source: scry-ultimate-vision-audit-2026-12-09.
surface: https://scry.mistystep.io/study
covers: [internal/exact, internal/web, intent/stories/review-exact-and-almost-answers.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_RECITE'
---
# Recite fixed texts as cues fade [RECITE-1]

Status: Accepted North Star intent (2026-12-09 vision audit). Not built yet. It comes from the 2026-10-20 direction (scry VISION.md, retired), which concept-first superseded. Before building, check that fading cues still fit the concept-first direction.

## Journey

<!-- Added on restore: the audit draft had no Journey, which Mirari requires. Worded from the audit's P15 source ("He then recites it unit by unit as the cues fade", scry VISION.md@824a4703^:36). -->

I am learning a fixed text word for word, such as a Creed, a prayer, a poem or the NATO alphabet. I recite it unit by unit as the cues fade, and each attempt is judged by the word diff. Once no cues remain, I recite the whole text from memory. Again is practice and never moves my schedule.

## Contracts

- **[RECITE-1] Fading cues.** An exact text offers recitation: each line shows fewer cue words after each word-perfect recall, down to none. At the top level the whole text is recited from memory and judged with the word diff. Again stays practice only and never moves FSRS.
