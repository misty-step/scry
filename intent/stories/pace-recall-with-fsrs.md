---
surface: https://scry.mistystep.io/study
covers: [internal/srs, internal/app, internal/store, internal/web, specs]
checks:
  - test: go test ./internal/srs ./internal/app ./internal/store ./internal/web -run "TestSched2|TestSCHED2|TestSched|TestS106_5|TestTopology|TestSlice75|TestRule_"
---
# Pace daily recall with FSRS

## Journey

Open Study with due and unseen cards, score a review, reach Done, and continue in the same scope.

## Contracts

Study resumes one interleaved or focused session. Up to 200 due candidates compete for a five-minute, 15-card session (20 seconds per ordinary card and 30 per exact line). Eligible FSRS reviews take capacity first by lowest retrievability then earliest due. Unseen cards fill spare capacity with deliberate priority, learning goals and then age guiding otherwise eligible choices. Deck changes break streaks where possible and exact lines keep their order. Held, removed and snoozed cards are ineligible.

First presentations spend one of ten daily introductions in the learner’s time zone, atomically at presentation across devices. A pending first grade reserves headroom. The scored working set caps automatic introductions at 15 overall or 7 in focused Study. Learning/relearning, stability under seven days, or a latest scored Almost or Incorrect keeps a live unheld reviewed card active. The server rechecks admission on resume. Practice records history without moving the schedule, latest scored verdict or introduction count. The one-session introduction override bypasses only the working-set gate. API and browser use the same gate.

Finish always stops. Done distinguishes reviews and introductions, shows outcomes and the next eligible review, and prioritizes remaining due work. At a full working set with unseen cards and no due reviews, it offers practice first and shows the override only while daily allowance remains. [SCHED-1 and SCHED-2](../overview.md#user-stories) give the full ordering and continuation rules. The [topology contract](../knowledge-topology.md) defines bridge holds and bounded implicit credit.
