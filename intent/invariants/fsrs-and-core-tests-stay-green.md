---
proof: property
check: go vet ./... && go test -count=1 ./...
covers: cmd internal evals skills testdata go.mod go.sum
---
# FSRS and the core tests stay green

`go vet ./...` and `go test ./...` pass on every commit, including FSRS scheduling, exact-text judging, billing, auth and every story and rule test the README names.
