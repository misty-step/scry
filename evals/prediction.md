# Does an answer help predict another card?

Run the offline check for one learner on two standalone Scry backup snapshots from the same database. Pick the earlier snapshot and the evaluation horizon before inspecting the later answers. Keep both snapshots and the report private. The command opens the snapshots read-only, never opens the live service, reads no answer text and sends nothing over the network. Use complete snapshots made with Scry’s backup command. Copying a live SQLite file without its write-ahead log can lose reviews.

```sh
go run ./evals/cmd/scry-predict --before earlier.db --after later.db --learner-id 1
go test -count=1 -v ./evals/cmd/scry-predict
```

The tests generate their own synthetic histories. One checks that a correct answer for NATO A can increase the forecast for B when other pairs tend to succeed together. Reversing the association reverses the prediction. Another uses the real SQLite scheduler and a later miss to show how extra confidence can hurt. Neither example estimates a real learner's transfer.

## What the comparison measures

The earlier snapshot fixes concept membership, variant groups and fitted coefficients. Its scored event history must be an exact prefix of the later snapshot, in commit order with nondecreasing review times. An item created after the cutoff gets the baseline peer forecast even if its new concept looks informative. A later merge cannot rewrite earlier membership.

A success is a direct **Correct** answer. Almost and Incorrect count as failures for this prediction, even though the scheduler maps Almost to Hard. Practice is excluded. Reveal affects the recorded and replayed schedules but supplies neither a test outcome nor peer evidence. Items without a complete sequence from their first direct transition are excluded. Only reviews recorded since the introduction of the commit journal can enter the evaluation. The exclusion counts span both periods.

For every eligible later answer, compare three probabilities before using that answer to update history.

* **Baseline** replays direct-only FSRS at the observed timestamps. For a first graded attempt, FSRS has no previous state. Use the learner’s earlier first-attempt rate with one added success and one added failure. During training this estimate uses only preceding outcomes. Freeze it at the split.
* **Recorded** uses the previous recorded direct stability and any intervening positive implicit credits at their original commit positions, anchored to the last direct review. First attempts have the same prior as baseline. This measures the combined historical trajectory, including effects carried into later transitions.
* **Peer model** adjusts baseline log odds by `β × (outcome − baseline) × R`. The observation comes from the most recent different recall target in the same concept. Its outcome and baseline are from that earlier answer. R is its direct-only FSRS retrievability now. The two most recent distinct targets are retained, and same-second peers are ignored. Alternate phrasings share a target. No available evidence gives exactly the baseline. The model pools concepts within the learner and fits separate coefficients for first and repeat attempts on the earlier prefix. It minimizes total log loss plus `β²/2` over −2 to 2 in steps of 0.25. This bounded, zero-centered model is a testable hypothesis.

The JSON groups first and repeat attempts separately. Compare `held_out` with the overlapping subsets `with_peer` (nonzero peer signal) and `with_credit_since_last_direct`. Empty cohorts have null metrics. Lower is better for mean log loss in nats (probabilities clipped at 10⁻¹² for the logarithm), Brier score (mean squared probability error), and ECE (frequency-weighted absolute gap between observed and predicted success in ten equal-width bins).

## Limits

[Butler’s experiments](https://pubmed.ncbi.nlm.nih.gov/20804289/) found transfer to some new questions. [Anderson and colleagues](https://pubmed.ncbi.nlm.nih.gov/11082860/) observed poorer recall of competing items. Neither study supplies a coefficient for Scry. A positive association can reflect shared familiarity, difficulty, cueing or timing.

[PREDICT-2](../intent/stories/prove-implicit-credit-before-it-acts.md) calls for ECE ≤ 0.05 and log loss no higher than baseline in both cohorts. Sparse bins and correlated reviews make small differences unreliable. This report tests predictions at the times the learner actually reviewed. It cannot estimate outcomes at alternative review times, verify a prospective prediction ledger, or measure minutes to mastery in a randomized 30-day trial. No result here changes schedules or authorizes promotion.
