# Does an earlier idea explain the third miss?

**Regular study stays unchanged.** The opt-in terminal pilot is ready for learners. No one took part in the rehearsal. We used six simulated learners to exercise assignment, timing, grading and the return visit.

| 30 simulated pairs | Standard retry | Prerequisite first |
|---|---:|---:|
| Right unaided the next day | 16/30 | 15/30 |
| Third miss | 5/30 | 5/30 |
| Median study time | 40.5 s | 58.5 s |

The extra question met the time limit (+18 s). Recall changed by −3.3 percentage points. In eight pairs only the prerequisite arm recalled the target, in nine only the standard arm did, and thirteen tied. Only one simulated learner missed the prerequisite question. They then answered the target correctly.

FSRS models each idea separately. Practising division cannot improve its estimate for solving an equation. These differences come from simulated answers and timing. They cannot establish whether a missing prerequisite explains human errors.

## Try a pair

Sign in with the Scry terminal against a server running this version. When two ideas in the same topic have each been missed twice today, leave study before the retries. From this checkout run

```sh
node scripts/prerequisites/run.ts --opt-in
```

Run it again on the same computer the next study day **before studying**. The command checks outstanding recall questions first and can enrol one new pair per invocation. Without the flag it exits before contacting Scry. To stop participating, return to ordinary study. Answers and lessons already submitted count as usual.

The pilot saves IDs, assignments, timings and outcomes in a private file per account and server under Scry's terminal state directory (`~/.local/state/scry/prerequisites-*.json` by default). No answers or prompts go in that file. Keep one terminal open at a time for the pilot. At 30 complete pairs, the command writes a separate Supercortex ledger in the same directory and prints its path. Nothing uploads it automatically.

## How a pair counts

- Match two distinct ideas from the same learner, study day, topic, idea kind, repetition count, rung and retry format or available explanation. Both must have exactly two consecutive misses today and be up for an easier retry in Scry's plan.
- Both must have a previously learned, active `needs` link in that topic with no outstanding misses. The two targets and two prerequisites must be distinct. Each needs a ready, single-idea, free-recall question without media. Questions under repair and comparisons are excluded.
- Flip a coin before either retry. Keep Scry's alternate explanation when available, then ask its usual retry. On one side only, insert one question about the earlier idea and show feedback immediately before retrying. Include time reading the explanation and feedback, answering the retry and doing the extra question. Exclude network waits and the next-day measurement.
- Next day starts at 4 a.m. in the learner's time zone. Before other practice, ask the selected target question without hints or choices. Only a first **Right** counts. Close and giving up count as failures. Skip a probe after intervening recorded practice or a lesson, a missing question or a change of time zone. The pilot cannot detect outside help.
- Compare the two recall rates and subtract the standard arm's median time from the prerequisite arm's median. The gate requires 30 complete human pairs, at least three additional right answers and less than 30,000 ms added. Keep incomplete assignments visible. Never reroll an interrupted pair or substitute a simulation. The result cannot change normal study automatically.

## Replay the rehearsal

```sh
node scripts/prerequisites/simulate.ts
npx vitest run test/prerequisites.test.ts
```

The simulator starts a temporary local Scry server with zero model allowance. Each learner gets five matched pairs of equations with division prerequisites. Both targets start with two misses. Fifteen pairs have a second explanation ready. The seeded draws use Scry's default FSRS-7 probabilities and the clock advances by Scry's default times. The 95% interval resamples whole pairs and only describes this simulation.

The [complete run](../../evals/ledger/runs.json) uses Supercortex's `studio-evals/v1` format. Each replay refreshes the matching run. The file includes assignments, questions, probabilities, draws, times, outcomes and the separate human participation count. For ingestion append the run object to Supercortex's existing `runs` array once, preserving other entries.
