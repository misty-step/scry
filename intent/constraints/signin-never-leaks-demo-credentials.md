---
surface: https://scry.mistystep.io/signin
covers: [internal/web, internal/app, cmd/scry]
checks:
  - test: go test -count=1 ./internal/web -run 'TestUX_F14_'
---
# Sign-in never leaks demo credentials

## Journey

Open sign-in on a seeded instance, submit an incorrect password and inspect the form and startup logs.

## Contracts

The demo account's email and password never appear on `/signin`, before or after a failed attempt, and never in the startup or seed logs. The seeded account still works for anyone who reads the constants in the code.
