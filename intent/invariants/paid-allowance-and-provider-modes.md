---
surface: https://scry.mistystep.io/billing
covers: [internal/billing, internal/app, internal/store, internal/web, cmd/scry]
checks:
  - test: go test ./internal/billing ./internal/app ./internal/web ./cmd/scry -run "Test.*(Stripe|Billing|Trial|Allowance|Topup|TopUp|Margin|Reservation)"
---
# Keep the paid plan within its cost envelope

## Journey

Start a no-card trial, add a card before expiry, consume the capped allowance, top up, and cancel. Replay a payment request and a webhook.

## Contracts

Scry has a seven-day capped trial and no perpetual free tier. The $5/month plan covers service and capped AI costs plus a small margin. Billing shows remaining time and allowance, charges nothing for adding a card during the trial, explains exhaustion and offers the next action. Top-ups are $5 each with a $20 UTC calendar-month cap. Retried requests and signed webhook replays cause at most one charge or credit; stale payment attempts cannot replace newer attempts.

The provider cost guard reserves bounded estimated cost before dispatch, settles against reliable provider usage when available, and accounts for every leg of the grading chain. Provider-native OpenRouter usage supplies the primary pricing evidence. Cloudflare AI Gateway is an eligible provider-native route only after approval and equivalent proof of cost visibility, quality and data handling. A proposed pricing or routing change needs evidence of positive margin at the full offered allowance, including payment fees and operating costs, before rollout.

Live uses Stripe live keys and live signed events. Test mode uses the fake unless all four Stripe settings select test Stripe and always rejects live Stripe. An explicit `SCRY_STRIPE_MODE=test` stages the live app on Stripe test, visible in health. Keys and webhook events must match the pinned mode. Live adapter credentials stay in the environment. Ordinary test runs use fixture model and speech adapters and send no operator alerts.
