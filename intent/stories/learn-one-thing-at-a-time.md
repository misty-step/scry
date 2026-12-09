---
surface: https://scry.mistystep.io/study
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/store, internal/studio, internal/web]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_LEARN' && go test -count=1 ./internal/app -run 'TestLearnMastery' && go test -count=1 ./internal/ai -run 'TestLearn_' && go test -count=1 ./internal/store -run 'TestLearnRuns'
---
# Learn one thing at a time [LEARN-1] [LEARN-2] [LEARN-3] [LEARN-4]

Owner ruling 2026-12-08 (Phaedrus): Scry has two nouns, Topics and the Concepts inside them, and a 0–5 mastery ladder with three states.

## Journey

Open Study. A card I have never studied opens in its Learn stage instead of quizzing me cold. The tutor asks what I already know, one question at a time; I answer, say I don't know, or press Just tell me. I read a two-sentence intuition (why it matters, a concrete analogy) beside a diagram, ask a quick follow-up if I want, answer a devil's-advocate check, then go back to recall. On any other card I press Teach me (or `?`) on the front of the card, before revealing anything, and land in the same stage.

## Contracts

- **[LEARN-1] Learn stage.** Queued cards are never cold-quizzed. Teach me sits on the front of every non-exact waiting card. Strictly one tutor question at a time, with I don't know and a Just tell me escape hatch; a three-question diagnostic on a brand-new concept; a 2–3 sentence micro-intuition; devil's-advocate checks; optional inline chat (Why?, Another example, Compare to…) with crisp deterministic replies in test mode. Replies are judged by the model with a one-line reason, never by keyword; I don't know is not judged. No feedback praises. The tutor never moves the FSRS schedule and never shows a reference answer before a reply. Teach me on a reviewed card is an honest Reveal first. Everything happens in place on the Study page: no drawer, modal or page jump, fitting 1440×900 and 390×844 with no horizontal scroll.
- **[LEARN-2] Mastery ladder.** Queued is level 0; Learning is levels 1–3; Mastering is levels 4–5 from FSRS stability (≥ 21 days). A missed review pulls a card back to Learning (level ≤ 2). A concept is Queued until any card is studied and Mastering only when all are.
- **[LEARN-3] Plates.** A card's own supplemental aid, else a curated self-hosted plate, else (when image generation is configured) a Nano Banana 3 plate drawn on request through the existing visual-aid pipeline: same-origin proxy, D-187 budget cap, content-addressed reuse. `img-src 'self' data:` stays intact. A plate is shown large beside the text on desktop and full width above it on phones; while one is drawn, its 4:3 space is already reserved with a calm generating state, so the diagram arrives without moving anything (CLS 0), and a drawn plate can be enlarged.
- **[LEARN-4] Two tabs and Topics.** Navigation is Study and Topics. Topics states honest topic, concept and card totals and the concepts in each state up front, with each concept's mastery bars, search, Focus (Study this idea), Pause in Study, and the concept's one-hop neighborhood. The whole-library Knowledge Map page and Copy ID on Study cards are retired.
