---
# ID kept for stability (as with send-signed-feedback-to-chimera): the whole-library Knowledge Map page was retired by the owner ruling of 2026-12-08 ([LEARN-4]); this unit now governs the Topics outline and a concept's one-hop neighborhood.
surface: https://scry.mistystep.io/library
covers: [internal/web, internal/store, internal/app]
checks:
  - test: go test -count=1 ./internal/web ./internal/store -run 'TestUX_F10_|TestStory_MAP1_'
---
# Browse Topics with roll-ups and one-hop neighborhoods

## Journey

Open Topics and read its honest totals. Select a parent with cards in child concepts and read its rolled-up counts. Open a concept, follow a prerequisite in its one-hop neighborhood, preview its questions and study it. Open the retired map link and land back on Topics.

## Contracts

Topics states honest topic, concept and card totals and the concepts in each mastery state ([LEARN-4]). Each concept shows its place on the one mastery ladder ([LEARN-2]: Queued · Learning · Mastering) and separates new cards available to learn from scheduled reviews due today. An ungraded card is new, even if its introduction date is today. There is no second, competing mastery scheme.

A concept's own page shows its one-hop neighborhood (How this idea connects): its prerequisites, what builds on it and its related concepts, with links I can follow, questions I can preview and an action to study that concept. The whole-library Knowledge Map page is retired, and `/library?view=map` opens Topics. The agent topology JSON (`GET /api/v1/ideas/map`) is unchanged.

A parent folder includes the cards, including new cards and reviews due today, of every concept beneath it. A folder whose cards live in sub-concepts shows their count, and a screen reader hears how many cards sit in sub-concepts. Mastery reflects scored review history, FSRS stability and due dates, derived on read.
