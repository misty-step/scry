---
surface: https://scry.mistystep.io/study
covers: [DESIGN.md, intent/overview.md, internal/ai/jev.go, internal/ai/escalate.go, evals/speech.go, internal/app/study.go, internal/web, scripts/verify-no-self-grading.mjs, go.mod, go.sum]
checks:
  - test: go test -count=1 -run '^TestSemanticConceptGradingUI$' ./internal/web
---
# Semantic concept grading

## Journey

Answer a conceptual card correctly in different words, then try a semantically wrong answer using reference keywords. Inspect each verdict and compare the review with an exact-text review.

## Contracts

Conceptual cards are graded on semantic understanding by Jev with LLM escalation. They never use verbatim word matching. A learner who conveys the concept accurately earns Correct even with zero words in common with the reference answer. Keyword repetition without demonstrated understanding earns no credit.

Conceptual post-answer review sheets never render red/green or token-by-token verbatim word-diff highlights comparing the learner's answer with the reference answer. Verbatim word-diff highlighting is reserved strictly for explicit Exact-Text (`exact`) memorization cards.
