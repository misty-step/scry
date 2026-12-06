---
surface: cli:go
covers: [cmd, internal, evals, skills, testdata, go.mod, go.sum]
checks:
  - test: go vet ./... && go test -count=1 ./...
---
# FSRS and the core tests stay green

## Journey

Run Go vet and the full test suite from the checkout. Inspect the FSRS scheduling and billing results alongside the story and rule tests.

## Contracts

`go vet ./...` and `go test ./...` pass on every commit, including FSRS scheduling, exact-text judging, billing, auth and every story and rule test the README names.
