---
# Source: scry-ultimate-vision-audit-2026-12-09.
surface: https://scry.mistystep.io/study
covers: [intent/knowledge-topology.md, internal/store/topology.go, internal/app, evals]
checks:
  - test: go test -count=1 ./internal/app -run 'TestPredict' && go test -count=1 ./evals/... -run 'TestPredictShadow'
---
# Prove prediction before it acts [PREDICT-1] [PREDICT-2]

The [offline evaluation](../../evals/prediction.md) compares held-out predictions. The prospective ledger, randomized trial and automatic gate are still open. The existing variant and prerequisite coefficients in `knowledge-topology.md` still move schedules. The experimental sibling prediction runs only in the evaluation.

## Journey

Scry estimates my chance of answering a card right now, including cards I have never seen whose neighbours I clearly know. It shows me nothing and changes nothing until that estimate has beaten plain FSRS on bars written down in advance. Once it has, Scry skips what I surely know and shores up prerequisites first. It tells me in words when it did, along with its track record.

## Contracts

- **[PREDICT-1] Silent first.** Before each graded answer, the engine writes its predicted probability of Correct to the ledger ([LEDGER-1]). Implicit-review credit (the knowledge-topology coefficients) runs in shadow: Scry computes it and logs it but does not apply it to schedules until [PREDICT-2] passes. Every credit event names its source answer, edge and coefficient.
- **[PREDICT-2] Pre-registered gate.** An `evals/` report compares predictions with outcomes on held-out time. It shows calibration error ≤ 0.05, and log loss at or below the FSRS baseline, for both seen and never-seen cards. A per-learner randomized arm (credit on vs FSRS only) reports minutes-to-mastery at 30 days. Credit acts only while every bar holds, and switches itself off, with an operator note, when one fails. Estimates are never shown as a score. A credit applied to a card is explained in one line on its page ("Credited from …").
