# Does the lesson give enough information to solve a new problem?

On 18 December 2026, four independent, fresh model sessions each read one 15-task packet. Each saw a different version of each lesson and no key. The instruction was to answer only from the task, the lesson, ordinary arithmetic and logic, quote support or identify the missing information, and flag trivial or ambiguous checks. I compared their answers against the [frozen tasks](datasets/transfer.jsonl) and [lesson texts](datasets/teaching.jsonl). The reference was the existing explainer question and expected answer, a narrower baseline than the live Why explanation.

| Text supplied | Solver said it could justify an answer | What to inspect |
| --- | ---: | --- |
| Existing question and answer | 13 of 15 | The nil-map answer never defines the zero value of a boolean. Naming photosynthesis products leaves their roles unexplained. |
| A short contrast | 15 of 15 | Several are direct restatements. A perfect count here can hide poor questions. |
| Contrast with the decisive part removed | 1 of 15 | Quicksort supplied its own derivation. |
| No lesson | 3 of 15 | Quicksort, compounding and P/E. Solvers sometimes supplied an unstated assumption or definition. |

**Decision.** Keep this as a diagnostic. Reject automatic approval based on solver success. For example, one solver correctly computed P/E as 4 without any text. The task never defined P/E. A reviewer should reject the claim that this answer was supported by teaching. Another solver assumed the rate applied to each new balance. A different solver explicitly identified that assumption. Quicksort can be solved by summing the passes in the question itself. Exclude all three from comparisons until rewritten.

Most promising is the Go case. One solver stopped at the phrase “zero value” because the lesson never specified what it meant for a boolean. Another could trace the exact read, branch and failing write using the contrast. That identifies a missing teaching step. The trial in Scry uses integers and gives their zero value explicitly. For seasons, match latitude and time of observation. A learner should never need to guess the geography.

Exercise caution with the remaining tasks. The peace settlement, translation and German case questions largely reward direct recall. The ACID reference gave the name without defining isolation, and the solver inferred the rest. The contrast texts also give more information than the references. One model judgment per cell cannot isolate the effect of length, order or presentation. The same author wrote the two fixture sets in sequence. The solvers were independent. This was a check of lesson coverage with synthetic material. No human learning effect was measured.

## Repeat the blind exercise

Run from the repository root. Give each solver only its own numbered file. Keep the answer key and other packets outside its context.

```sh
out=$(mktemp -d)
for part in 0 1 2 3 key; do
  node evals/transfer.mjs "$part" river3 > "$out/$part.jsonl"
done
```

Original yes/no responses in packet order, before reviewing their evidence

| Packet | Verdicts |
| --- | --- |
| 0 | `YNYNNYYNYYNNYYY` |
| 1 | `NNNYYNYYYNYYNNY` |
| 2 | `YYYNNNYNYNNYYNN` |
| 3 | `YNYYNYYYNNNYYNN` |

A reviewer should reconstruct the argument from the exact text, withhold credit for missing premises, and ask whether the task would still work if the answer could no longer be copied. Keep the learner trial separate. These offline tasks never enter Scry's prompts.

## Read the optional learner comparison

Run `sqlite3 -readonly -header -column "$SNAPSHOT" < evals/transfer.sql` on an authorized private snapshot. The query groups by problem version and format. It emits no answers, names or user IDs. Keep small groups private. Bind `:as_of` to Unix seconds for a past cutoff.

- The optional comparison alternates formats to balance a learner's opted-in cases, breaking ties randomly. Ordinary practice is excluded. Returning to the original problem cannot change assignment.
- After 72 hours the question is available. For comparable results wait until seven days after the reveal. Count an assignment with no lesson reveal after seven days among mature assignments. Someone who resumes it starts a fresh observation window. Always inspect total assigned, unfinished lessons and pending windows alongside the mature set.
- A return means opening the problem in that window. A late answer remains a missed window. Self-reported help and later practice can overlap. Only an on-time first attempt with neither counts as independent. Success means that attempt received the model verdict right. A missing denominator yields an empty cell.
- Elapsed time uses Begin to Done plus opening to submitting, only for fully timed attempts. Idle tabs can inflate it. Prior familiarity, interruptions and exposure through the public storyboard remain uncontrolled. Check real grading quality and measure active time and uncertainty before making effectiveness claims. Do not expand automatically on the strength of this report.
