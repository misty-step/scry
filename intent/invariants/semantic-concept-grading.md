---
proof: property
check: go test -count=1 -run '^TestSemanticConceptGradingUI$' ./internal/web
covers: DESIGN.md intent/overview.md internal/ai evals/speech.go internal/app/study.go internal/web scripts/verify-no-self-grading.mjs go.mod go.sum
---
# Semantic concept grading

Jev and LLM escalation grade conceptual cards purely on semantic understanding. Conceptual grading never compares answers word for word. A learner who conveys the concept accurately earns Correct even with zero words in common with the reference answer.

Conceptual post-answer review sheets never show red/green or token-by-token verbatim diff highlights comparing the learner's answer with the reference answer. Only explicit Exact-Text (`exact`) memorization cards show verbatim word-diff highlights.
