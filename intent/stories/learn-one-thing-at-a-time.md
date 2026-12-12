---
surface: https://scry.mistystep.io/study
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/store, internal/studio, internal/web]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_LEARN' && go test -count=1 ./internal/app -run 'TestLearnMastery' && go test -count=1 ./internal/ai -run 'TestLearn_' && go test -count=1 ./internal/store -run 'TestLearnRuns'
---
# Learn one thing at a time [LEARN-1] [LEARN-2] [LEARN-3] [LEARN-4] [LEARN-5]

Owner ruling 2026-12-08 (Phaedrus): Scry has two nouns, Topics and the Concepts inside them, and a 0–5 mastery ladder with three states.

## Journey

Open Study. A new card gives me a choice. **Teach me** explains the idea here. **Try from memory** lets me answer without seeing a hint. I can ask a follow-up or check my understanding, then recall the same card with the lesson hidden.

## Contracts

- **[LEARN-1] Learn stage.** A new non-exact card opens with the spoiler-safe prompt, one session count and the two actions above. No preliminary quiz, reference answer, generated lesson, or grade on arrival. Teach me opens a short explanation with a visual when available. Follow-ups and any available comprehension checks stay in place, one question at a time. Show me during a check explains the point without grading. The model judges other replies with one line of feedback. Tutor turns never change the review schedule. On a previously reviewed card, Teach me first records a Reveal. Keep Study usable at 1440×900 and 390×844 with no horizontal scrolling.
- **[LEARN-2] Mastery ladder.** Queued is level 0; Learning is levels 1–3; Mastering is levels 4–5 from FSRS stability (≥ 21 days). A missed review pulls a card back to Learning (level ≤ 2). A concept is Queued until any card is studied and Mastering only when all are. Card level from FSRS stability: under 2 days is 1, under 7 is 2, under 21 is 3, under 60 is 4, otherwise 5. A latest Missed verdict caps a card at 2. The tutor places a card at 1–3 only. A concept's level is the floor of its cards' mean; a concept is Mastering only when every card is. The state word is derived on read and never stored. *(Amendment A1 of the 2026-12-09 vision audit. The thresholds match NOTES.md and the code. Check: `go test -count=1 ./internal/app -run 'TestLearnMastery'` with boundary cases at stabilities 20.9 and 21.0 days.)*
- **[LEARN-3] Plates.** A card's own supplemental aid, else a curated self-hosted plate, else (when image generation is configured) a Nano Banana 3 plate drawn on request through the existing visual-aid pipeline: same-origin proxy, D-187 budget cap, content-addressed reuse. `img-src 'self' data:` stays intact. A plate is shown large beside the text on desktop and full width after the answer on phones; while one is drawn, its 4:3 space is already reserved with a calm generating state, so the diagram arrives without moving anything (CLS 0), and a drawn plate can be enlarged.
- **[LEARN-4] Two tabs and Topics.** Navigation is Study and Topics. Topics states honest topic, concept and card totals and the concepts in each state up front, with each concept's mastery bars, search, Focus (Study this idea), Pause in Study, and the concept's one-hop neighborhood. The whole-library Knowledge Map page and Copy ID on Study cards are retired.
- **[LEARN-5] Learn within five minutes.** A Learn stage counts as 60 s of the five-minute session budget ([S111-1]). A session introduces at most two Queued concepts' Learn stages, after due reviews. One press returns to recall at any point in a lesson. *(Amendment A3 of the 2026-12-09 vision audit. Check: a headed walk of a session with one Learn stage plus due reviews completes in ≤ 5 minutes of simulated learner time.)*
- **[LEARN-6] Sub-second cadence, dithered thinking & animated low-text diagrams.** Prefetch the next due card and transition snooze/answer actions optimistically so advancing or snoozing feels immediate (<150 ms perceived). Replace static `"Thinking..."` text beneath the study input with a tactile dithered thinking animation that honors `prefers-reduced-motion`. In **Teach me**, generate multi-step animated visual diagrams with playable step controls and minimum text in Scry's cohesive ink-on-paper craft (anchored to `DESIGN.md`), never walls of prose or heavy static text boxes.
