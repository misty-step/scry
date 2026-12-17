# When should one question become two?

Ask whether the learner could recall one answer and miss the other. A book’s author and publication date are independent. The difference between storage and retrieval strength is one relationship.

## Review on 16 December 2026

The read-only screen covered all 683 conceptual questions in the 30 starter sets at `3bb0fbf9`. It excluded exact passages. Of 41 candidates, the drafter abstained on 9 and a second call rejected 6. The remaining 26 drafts included 25 the model judged safe and one it marked for review. This is a count of suggestions. It cannot establish recall or precision.

An early pass turned the defining properties of a public good into cues that revealed those properties. Both model calls now explicitly preserve recall direction and jointly defining properties. Automatic application additionally requires that both answers already appear in order and that the new questions use the original vocabulary. Neither safeguard guarantees accuracy. Review is the default.

The separate [ten examples](datasets/splits.jsonl) produced three expected pairs and seven keeps. Six keeps stopped at screening. The drafter abstained on the unsupported date. This small, hand-selected set includes a contrast, a mechanism, a calculation and adversarial text. The live Study path skips screening because a learner has already flagged a candidate.

An editorial pass separated 13 of the 26 starter prompts for new imports. The changes cover mountain and range, two astronomical objects and distances, authorship and dates or ideas, terms of office, amendment facts, exhibition city and year, tempo and unit, and a text and its recipient. The remaining suggestions include comparisons, tightly coupled definitions and prompts that need further editorial judgment. Public shelf changes never propagate into a learner’s existing copies.

## Reproduce

Run with the configured OpenRouter key in the environment. The ceiling is in microdollars and covers the whole command. Each row includes the original text. Keep output private. The command cannot apply proposals. A nonzero exit after inference means the run may be incomplete.

```sh
go run ./evals/cmd/scry-splits -ceiling 235000 > shelf.jsonl
go run ./evals/cmd/scry-splits -stdin -ceiling 32000 < evals/datasets/splits.jsonl > controls.jsonl
```

The current shelf includes the edits above. For a like-for-like comparison use the original starter data. Expect model variation. Inspect every `safe` or `review` pair for direction of recall, missing qualifications and unsupported content. Count `unexamined`, `candidate`, `draft_error` and `check_error` separately from actual abstentions.
