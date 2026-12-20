# Scry Edge Production Worker Readiness

Upgrade Scry's Cloudflare Worker (`edge/`) from its verified preview baseline to a production-ready runtime so Persephone can execute the fenced, lossless live cutover from Hetzner (`edge/migration/RUNBOOK.md`) with zero remaining engineering blockers.

## User Stories & Experience

### 1. Live Subscription Billing & Webhook Integrity on Cloudflare Edge
- **Checkout & Customer Portal:** Signed-in learners on Scry Edge can start a paid subscription via Stripe Checkout and manage or cancel an existing plan via Stripe Customer Portal, keeping their exact subscription tier and limits synchronized in D1.
- **Signed Webhook Handling:** Verify Stripe webhook signatures using standard HMAC verification and apply subscription create/update/cancel events idempotently into D1 so billing state never drifts or double-applies across retries.
- **Test-Mode Verifiability:** Support isolated Stripe test-mode configuration and signed webhook fixtures in CI and preview environments so independent blind QA can verify full checkout, portal, and webhook behavior without requiring live Stripe keys in a build sandbox.

### 2. Production Legal Pages, Health Telemetry & Clean Preview Boundary
- **Production Legal Copy:** Serve standalone, plain-English `/privacy` and `/terms` pages in Light and Dark themes (desktop and 390px phone) accurately identifying Misty Step, Tennessee governing law, `hello@mistystep.io`, 30-day deletion, Better Auth email/passkey sign-in, Stripe billing, and zero advertising trackers—replacing any preview-only disclaimers.
- **Honest Release Health:** Serve `/api/health` reporting the live semantic version, Git commit SHA, production runtime flags, and zero Clerk dependencies.
- **Strict Production vs Preview Boundary:** When running in production (`PREVIEW=0`), expose zero preview/test helper routes, zero test auth shortcuts, and zero Clerk network calls. Keep automated test/preview helpers strictly gated behind `PREVIEW=1` so blind reviewers can exercise every flow end-to-end without weakening production security.

### 3. Hard Operational Boundary (No Live Cutover in This Run)
- Leave live `scry.mistystep.io` traffic, Cloudflare DNS records, `scry-prod`, and `scry-preview` completely untouched. Do not deploy to the production `scry.mistystep.io` route or modify Hetzner hosts; Kaylee runs the fenced migration window separately from Persephone after this branch settles to `master`.
