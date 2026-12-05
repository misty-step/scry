---
proof: property
check: go test -count=1 -run '^TestNoSelfGradingControls$' ./internal/web
covers: DESIGN.md intent/overview.md internal/web internal/app/study.go scripts/verify-no-self-grading.mjs go.mod go.sum
---
# No self-grading

Scry never renders manual self-grading controls on the study screen, post-answer review sheet, landing Specimen, or in any design concept. Again, Hard, Good, Easy, Knew it, Missed it, and 1–4 ratings are never choices for scoring recall.

A graded recall always starts with an answer the learner produces (text, voice, code, cloze, or other recall input). Scry grades the submitted answer with a word-for-word diff for exact texts or an AI verdict of Correct, Almost, or Incorrect. Scry applies the grade to FSRS scheduling automatically for scheduled reviews.
