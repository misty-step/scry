---
surface: https://scry.mistystep.io/healthz
covers: [internal/watch, internal/alert, internal/web, internal/app, cmd/scry-watch, deploy]
checks:
  - test: go test ./internal/watch ./internal/alert ./internal/app ./internal/web -run "Test.*(Health|Monitoring|Sentry|ClientError|CSP)"
---
# Detect and recover service incidents

## Journey

Break a disposable preview, observe the alert and bounded recovery, and correlate the recovered service with its build SHA.

## Contracts

`/healthz` exposes build SHA, SQLite and adapter health, effective provider modes, model chain and staged-cutover warnings without secrets. JSON logs carry route, request ID, status and timing, with bounded telemetry and no model inputs or learner answers. Sentry receives redacted live failures and client telemetry keyed to a release. Test fixtures never emit operator alerts.

The independent watcher probes continuously, makes durable incident records outside app SQLite, deduplicates alerts, bounds restart attempts and closes recovered incidents. Operators triage by release and redacted fingerprints and substantiate proposed fixes with reproducible checks. A disposable fault drill proves detection, alert and recovery without touching production. Deploy acceptance checks the expected SHA, existing decks and the landing page at both reference viewports.
