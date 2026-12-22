# Pin Canonical Project Identity & Scrub Stale Book-Reading Copy

## Goal

Give every human and agent landing in `misty-step/scry` an unmistakable 12-line canonical **Project Identity** card at the root of the repo and align `README.md`, `DESIGN.md`, and `intent/overview.md` with what Scry actually is today.

## Canonical Project Identity Card

Place this canonical 12-line identity card cleanly in `IDENTITY.md` (and link/mirror it at the top of `README.md` — keeping a single clear source of truth so `PRODUCT.md`, if absent, doesn't duplicate prose):

1. **Tagline:** Learn anything, remember everything — the Anki killer.
2. **Core loop:** Atomic 1-concept prompt → typed or spoken recall → AI verdict + 1-line why → FSRS scheduling.
3. **Unit of study:** Concept (one atomic idea per card).
4. **Modality:** Text-first; multimodal (image, audio, diagram) when the concept earns it.
5. **Grading:** Model-judged recall with a concise 1-line rationale; learners never self-grade pass/fail buttons.
6. **Architecture:** Headless REST API + `scry-cli` as first-class engine; opinionated web and future clients consume the API.
7. **Scheduler:** FSRS reference scheduler for durable spaced repetition.
8. **Design spine:** Umber Gable world with cobalt ink, OS `prefers-color-scheme` Light & Dark, calm editorial craft.
9. **Input flexibility:** Works for any domain or source material — books are only one possible ingestion source, not the product.
10. **What Scry is NOT:** Not a book-reading app, not long-form passages, not streaks or social leaderboards, not manual flashcard decks.
11. **Canonical truth:** `IDENTITY.md` governs product framing across docs, UI copy, and agent briefs.
12. **Live surface:** `https://scry.mistystep.io`

## Scope

1. Add root `IDENTITY.md` containing the canonical 12-line Project Identity card above.
2. Update the top of `README.md` to lead with this canonical identity card (keeping technical Go/kernel/API instructions intact and accurate).
3. Audit and scrub stale book-reading framing (and any framing that presents books, passages, or manual self-grading as Scry's primary identity) from `README.md`, `DESIGN.md`, and `intent/overview.md`. Keep genuinely useful ingestion/source mentions scoped cleanly as optional concept sources (e.g., Moby Dick or articles as sample fixtures/sources).
4. Also check `AGENTS.md` / GitHub-facing doc copy touched by the same repo sweep and align only clearly stale product-identity sentences if present; keep code and runtime behavior unchanged unless a trivial user-facing header/meta tagline directly contradicts the identity card.
5. Keep the change surgical and well-verified (tests/docs checks pass, independent review passes, merge to `master`, deploy only if user-facing files changed).

## Done Looks Like

- `IDENTITY.md` exists at repo root with the crisp 12-line card.
- `README.md`, `DESIGN.md`, and `intent/overview.md` consistently reflect **Learn anything, remember everything — the Anki killer** (atomic concept recall, model-judged verdict + 1-line why, FSRS, headless REST API + `scry-cli`, Umber Gable + cobalt ink).
- Zero stale framing describing Scry as a book-reading or long-form-passage app remains in those three files.
