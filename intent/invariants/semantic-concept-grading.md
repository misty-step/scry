---
surface: https://scry.mistystep.io/study
covers: [DESIGN.md, intent/overview.md, internal/ai/jev.go, internal/ai/escalate.go, evals/speech.go, internal/app/study.go, internal/web, scripts/verify-no-self-grading.mjs, go.mod, go.sum]
checks:
  - test: go test -count=1 -run 'TestSemanticConceptGradingUI|TestStory_S113_1_|TestStory_SCRY38_|TestStory_S113_2_' ./internal/ai ./internal/app ./internal/web
---
# Semantic concept grading

## Journey

Answer a conceptual card correctly in different words, then try a semantically wrong answer using reference keywords. Inspect each verdict and compare the review with an exact-text review.

## Contracts

Conceptual cards are graded on semantic understanding by Jev with LLM escalation. They never use verbatim word matching. A learner who conveys the concept accurately earns Correct even with zero words in common with the reference answer. Keyword repetition without demonstrated understanding earns no credit.

Conceptual post-answer review sheets never render red/green or token-by-token verbatim word-diff highlights comparing the learner's answer with the reference answer. Verbatim word-diff highlighting is reserved strictly for explicit Exact-Text (`exact`) memorization cards.

[S113-1](../overview.md#user-stories) fixes the order. The primary is `typesafe/jev-1.14`. Unavailable, errored or unreadable responses try the configured decisions fallbacks in order (by default `openai/gpt-6-luna-decisions`, then `google/gemini-decision-1`). A low-confidence, low-probability, thin-margin or abstaining response immediately escalates to one capable LLM call (default `google/gemini-4-hydrogen`). Exhausting the decisions chain also escalates once. Every conceptual submission, including a verbatim answer, uses a model. Exact cards alone use word-by-word comparison.

The judgment exposes one plain reason and the three-way verdict. Raw rubrics, criteria and provider payloads stay private across review, Why, tutor, API and telemetry. A successful scored submission commits one verdict and one FSRS update with at most one learner charge. A retry of a committed attempt reopens its saved review. Total failure preserves the full draft and focus for retry.

Checking keeps the field and prompt stable and suppresses duplicate submits. At 400 ms a live status shows “Reviewing your answer…” with a pulse, changing to “Taking a little longer…” after three seconds. Under `prefers-reduced-motion` the status still changes and the indicator stays still.
