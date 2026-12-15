# Scry

- Work strictly from this repository; never fetch or reference the legacy Scry app.
- External services use test-mode fakes without keys. Stripe is pinned to one explicit mode: live Stripe in live mode, test Stripe in test mode, or test Stripe in live mode only with `SCRY_STRIPE_MODE=test` (surfaced in `/healthz`). Test mode never accepts live Stripe.
- Answers are model-judged with a one-line reason; never add keyword, fuzzy, or heuristic matchers except for texts explicitly marked `exact`.
- Keep `cmd/scry-watch` and `internal/watch` durable incidents and restarts separate from app SQLite.
