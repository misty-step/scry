---
# Source: scry-ultimate-vision-audit-2026-12-09. Walking Study ruling: decision-battery-evals-2026-12-09.
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/speech, intent/invariants/no-self-grading.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_WALK|TestNoSelfGradingControls'
---
# Walk and study hands-free [WALK-1]

Status: Accepted North Star intent (2026-12-09 vision audit). Not built yet.

**Ruling: the walker answers out loud and a model grades the answer; the walker never grades themselves.** Walking Study keeps [no-self-grading](../invariants/no-self-grading.md) with no exception. The calibrated `google/gemini-decision-1` decisions model grades each spoken answer. In `decision-battery-evals-2026-12-09` it reached an AUROC of 1.000 and auto-graded 98.9% of answers. When it abstains or is not confident enough, the answer goes to one frontier model call, the same escalation as [S113-1](../overview.md#user-stories). Gestures steer the session and never grade. This overrides the grade-gesture bindings for Walking Study in supercortex `docs/research/radial-menus-and-tango-ux-spec.md` (audit amendment A4 item 7). That spec must bind Reveal, Hint, Replay, Visual aid and Snooze instead.

## Journey

On a walk, phone in one hand, I hear the question, say my answer, and hear Scry's verdict and one-line reason. One-thumb gestures give me Reveal, Hint, Replay, the visual aid and Snooze, never a grade.

## Contracts

- **[WALK-1] Spoken answers, model verdicts.** Walking Study reads the waiting card aloud, takes a spoken answer and transcribes it. `google/gemini-decision-1` grades the transcript as Correct, Almost or Incorrect with a one-line reason, which is also spoken. If the model abstains or its confidence is low, the answer escalates to one frontier model call before any grade applies. The learner never gives a grade. The one-thumb gesture menu offers only Reveal, Hint, Replay, Visual aid and Snooze. It has no grade gestures, no Again, Hard, Good or Easy, and no 1–4 rating. Each spoken answer keeps its transcript in review history and counts as one judgment.
