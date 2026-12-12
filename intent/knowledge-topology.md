---
surface: https://scry.mistystep.io/library
covers: [intent/overview.md, internal/app, internal/store, internal/web, evals/cmd/scry-predict]
checks:
  - test: go test -count=1 ./...
---
# Knowledge topology and implicit-review credit

## Journey

Answer an advanced card correctly. Its foundations receive a little more time before review. Another phrasing of the same fact waits until a later session. After a miss, open **Learn this concept** and follow a prerequisite. When three fragments of a concept become one, open the cards in their new home and inspect their original schedules and reviews.

## Contracts

### Typed connections

All endpoints belong to one learner. Each relation joins distinct live endpoints. An edge and its inverse view identify a single fact.

| Relation | Meaning | Review effect |
| --- | --- | --- |
| `prerequisite(A, B)` | Understanding concept A is foundational to B. The stored arrow runs A → B. | A correct answer on B can credit A upstream. |
| `builds_on(B, A)` | B builds on A exactly when `prerequisite(A, B)` holds. From A, **Builds on this** lists each such B. | The inverse view creates no second credit path. |
| `same_concept_variant(i, j)` | Distinct cards test the same recall target within a concept, through alternate phrasings or angles. Membership in the same variant group induces a symmetric edge for every distinct pair. | Direct peers share credit and session spacing. |
| `related_sibling(A, B)` | A and B are lateral neighbors. Either concept links to the other. | Informational only, with zero credit and zero review blocking. |

The prerequisite graph is a DAG. Inserting A → B requires A ≠ B and no existing path B → A. Check and insert against one serialized graph state. Reject a cycle atomically, including one formed by concurrent edits. Outline nesting, shared materials and membership in the same concept alone establish no credit-bearing edge.

### One scored recall

A committed, direct, scored **Correct** answer (automatic FSRS Good or Easy) supplies one event. Let `ΔS = max(0, S_direct_after − S_before)` in days on the answered item, taking absent prior stability as zero. Its own FSRS transition proceeds normally. Credit uses only this gain. Optional practice, Reveal and unscored attempts grant no credit or burial.

- **Variants.** For a proven peer the candidate gain is `lambda_variant × ΔS`, with `lambda_variant = 0.50`. Mark the answered group as seen in this session. Skip every competing variant when selecting or resuming a waiting card, including unseen peers, even when the gain is zero. Session end expires the marker. Burial alone never moves a due date or spends an introduction.
- **Foundations.** Follow incoming prerequisite edges once or twice from the answered concept. For path length h the candidate gain is `lambda_prereq_h × ΔS × product(edge confidences)`, with `lambda_prereq_1 = 0.20` and `lambda_prereq_2 = 0.06`. Each edge carries confidence in [0, 1]. Each reached concept can credit one proven item, the earliest directly due, breaking ties by stable item ID. A proven item is live, unheld and has Correct as its latest direct scored verdict. An unseen item receives no inferred schedule.
- **Overlapping paths.** Exclude the answered item. Take the largest candidate per target item across all eligible paths and relations. Apply it once. Credited items emit no review events.
- **A miss.** Almost or Incorrect on B follows B’s usual FSRS transition. It can surface A as a quiet **Prerequisite** link on B’s Concept page or as an optional review hint. Every neighbor retains its stability, due date, verdict and eligibility. Following the link is the learner’s choice.

### Testing transfer on later answers

NATO A and B are distinct targets even when filed together. Knowing A may help predict B, or the two may interfere. Test this separately from credit for another phrasing of A. A learner's earlier snapshot fixes concept membership, variant groups and fitted parameters. Replay later answers in commit order, forecasting each before using its result. Compare direct-only FSRS, the recorded schedule including credit, and a same-concept prediction using the last answer on a different target. No effect and negative effects are valid outcomes.

Score Correct against all other directly judged answers, excluding practice and Reveal. Report first attempts separately using a training-only base rate because FSRS has no initial recall estimate. Report sample counts, log loss, Brier score and calibration error, including the cases where transfer could matter. This local [prediction evaluation](../evals/prediction.md) changes no schedules, mastery or eligibility. It cannot establish a causal benefit or satisfy the randomized trial in [PREDICT-2](stories/prove-implicit-credit-before-it-acts.md).

### Readwise provenance

Amendment A4 item 4 of the 2026-12-09 vision audit adds this section, which `stories/create-and-transfer-decks.md` cites. It records what a Readwise archive import preserves today. [CAPTURE-3] adds richer fields (book, author, highlight location, highlight text and import time), which are not imported yet.

- **Origin.** Each imported concept carries the origin `readwise:<article id>/<concept key>`. Keys are unique within an archive, so a re-import of the same archive is idempotent and resolves to the same concepts.
- **Source material.** The article becomes the concept's `article` study material with its title, URL and the concept's evidence excerpt. The concept's card cites the article URL as its source and links to that material.
- **Edges.** Each `builds_on` declaration becomes a `prerequisite` edge with confidence 1. Declarations may refer forward, across articles in the archive, or to a concept from an earlier Readwise import. The DAG rule above holds.
- **Atomic and safe.** The whole archive imports in one transaction. An unknown prerequisite, a cycle (including across articles), a removed imported concept or a title already owned by a different origin rolls back everything. A preview runs the identical writes and rolls them back.

### Bounded work and direct verification

Use indexed, ordered adjacency. At each expansion take at most the first eight incoming edges by descending confidence, then ascending foundation ID. Read at most eight variant peers by ascending item ID for credit. The session marker covers the entire group in one write. Maintain the target-item ordering and neighbor indexes on edits and schedule changes so a review never enumerates a concept’s cards or sorts a hub’s neighbors. For source degree d, prerequisite traversal reads at most `min(d, 8) × (1 + 8)` edges. Including variants, graph work is O(deg(v)) with constant overhead for an isolated source. The review path has no global walk, transitive closure or PageRank recomputation. At both 100,000 and 1,000,000 or more concepts, the local propagation step per review must take < 5 ms, including target selection and recording its effects. Exercise a high-degree hub at both sizes.

For each eligible target let D be the stability at its last direct scored review and T that review’s timestamp. Fix the maximum implicit stability ratio at 1.5. Between direct reviews, `S_max_implicit_cap = 1.5 × D` and `S_after = min(S_max_implicit_cap, S_before + candidate)`. Thus every implicit transition satisfies `0 ≤ S_before ≤ S_after ≤ S_max_implicit_cap`. Only a new direct review resets the baseline. Its ordinary FSRS transition may lower stability after a lapse.

Compute the credited due date from T and the capped stability using the retention settings of that direct review. Keep it at least as late as the directly scheduled date and at most the later of that date and the FSRS date computed from T at the cap. A credit never advances T. Once this upper date arrives, the target remains due until direct verification. At the next group presentation, give a variant awaiting verification priority over every other peer, oldest verification deadline first, then ascending item ID. A session marker still spaces competing variants for the rest of that session.

### History and replay

The learner’s explicit `reviews` sequence is immutable and append-only. An implicit effect has a distinct `implicit_credit` record keyed by learner, source review ID and target item ID, with its applied stability delta. It supplies neither a scored verdict nor a direct review timestamp. Commit the explicit event, its effects, session marker and schedule updates atomically. Duplicate delivery of the same review ID returns the committed result, including after a lost response. In state terms, `apply(apply(state, event), event) = apply(state, event)`.

Replay in original per-learner commit order, using the recorded event time, session, direct transition and resolved target deltas and due dates from that commit. Later graph edits, merges and coefficient changes cannot alter a historical effect. Replay from the same initial state yields identical review rows, credits, schedules and session eligibility.

### Concept page

On the punch-out Concept page, show **Prerequisites → [This Concept] → Builds on this** as a quiet mini-map. Use the current title at the center and keyboard-accessible links for the immediate upstream and downstream concepts. Omit an empty side and its connector. With neither side present, omit the entire section, including its heading, wrapper and any “Bridges” chrome.

### Lossless consolidation

Merge **Letters A–I**, **Letters J–R** and **Letters S–Z** into **NATO Phonetic Alphabet** in one learner-scoped transaction. Re-parent every source item, including held and removed items, by changing only its concept reference. Cards retain their identities and recall angles. Distinct letters remain independently reviewable. Only alternate prompts for the same recall target qualify as variants.

Redirect external concept edges to the destination, collapse duplicate edges using maximum confidence and drop edges internal to the merge. Reject the entire merge if the resulting prerequisite graph would contain a cycle. On commit, the set of item IDs, every item’s FSRS schedule fields and the complete multiset of `reviews` rows equal their pre-merge values. This preserves 100% of history, including review IDs and their item references. Existing implicit credits retain their source and target identities. SQLite’s `PRAGMA foreign_key_check` returns zero rows. A failed merge leaves the original concepts, items, connections, schedules and history intact.
