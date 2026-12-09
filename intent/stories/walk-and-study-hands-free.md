---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/speech, intent/invariants/no-self-grading.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_WALK|TestNoSelfGradingControls'
---
# Walk and study hands-free [WALK-1]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge. It corrects a drift outside Scry: supercortex `docs/research/radial-menus-and-tango-ux-spec.md` binds Good / Hard / Again grade gestures for "Scry Walking Study", which would violate [no-self-grading].

> [!WARNING]
> **Owner Decision Needed: the Walking Study self-grading conflict.** Two owner-side sources disagree. This restore does **not** resolve the conflict, and nobody should build Walking Study until Phaedrus rules.
>
> - **Scry intent says no self-grading.** `intent/invariants/no-self-grading.md`: "Again, Hard, Good, Easy, Knew it, Missed it, and 1–4 ratings are never choices for scoring recall." The overview says "Manual ratings never appear in Study", and the retired North Star said "You never grade yourself, and a prediction is never a verdict."
> - **supercortex Track J4 binds grade gestures.** `docs/research/radial-menus-and-tango-ux-spec.md` (2026-12-08) uses "one hold-to-flick recognizer across Overmind Judge, Scry Walking Study and Time Thread" and binds grade gestures to it, for example "0° | Good | Grade the current revealed card and advance after success" and "300° | Again | Grade for repeat and advance after success".
>
> The audit drafted [WALK-1] below on the invariant's side (no grade gestures). It is recorded here verbatim as the audit's **proposal**, not as a ruling. Options for the owner:
>
> 1. **Keep no-self-grading.** Adopt [WALK-1] as written, and amend the J4 radial spec to bind Reveal, Hint, Replay, Visual aid and Snooze instead of grades (audit amendment A4 item 7, outside this repository).
> 2. **Carve out an exception.** Allow gesture grades in Walking Study only. This means amending `intent/invariants/no-self-grading.md`, the overview's **No self-grading** rule and [S113-1], and rewriting [WALK-1].
> 3. **Hybrid or other.** For example, a spoken answer stays model-judged and the gestures only steer (Replay, Hint, Reveal), or another ruling.

## Journey

On a walk, phone in one hand, I hear the question, say my answer, and hear Scry's verdict and one-line reason. One-thumb gestures give me Reveal, Hint, Replay and the visual aid, never a grade.

## Contracts

- **[WALK-1] Spoken answers, model verdicts.** Walking Study reads the waiting card aloud, takes a spoken answer, transcribes it, and has the model judge it with a one-line reason that is also spoken. The gesture menu offers only Reveal, Hint, Replay, Visual aid and Snooze. There are no grade gestures, and no Again, Hard, Good or Easy. Each spoken answer keeps its transcript in review history and counts as one judgment.
