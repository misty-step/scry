# Scry Production Cloudflare Edge Cutover (Fresh D1 + R2 + Cloudflare Email Sending)

## Why
Phaedrus explicitly approved cutting `https://scry.mistystep.io` over to Cloudflare Workers on fresh infrastructure (no external users yet; no legacy Hetzner SQLite export needed; `scry-prod` and `scry-preview` stay untouched as permanent hosts). Fresh Cloudflare resources are already provisioned in Misty Step's Cloudflare account:
- **D1 Database:** `scry-prod-cf` (`database_id: "a9aa13fa-9fc5-47d4-93b6-f971b7aa67bc"`)
- **R2 Bucket:** `scry-prod-cf`
- **Live Stripe Price ID:** `price_1Ue7CTDIyumDtWyUjTMkY6sP`

During pre-flight, the `resend api key` in 1Password returned `400 API key is invalid`, whereas Cloudflare Email Sending (`send_email` binding, e.g., `scry@forms.mistystep.io`) already runs natively across Poppycock, Proviso, and PitchRail with zero external mail key dependency.

## User Story
As Misty Step's operator cutting Scry onto Cloudflare Workers (`scry-production`):
1. `edge/src/auth.ts` supports Cloudflare Email Sending (`SEND_EMAIL` binding, sender `scry@forms.mistystep.io`) cleanly as primary magic-link delivery (retaining `RESEND_API_KEY` as fallback if bound), so production sign-in works natively on Cloudflare.
2. `edge/wrangler.production.jsonc` is bound cleanly to the real fresh production D1 (`scry-prod-cf`, `a9aa13fa-9fc5-47d4-93b6-f971b7aa67bc`), R2 (`scry-prod-cf`), `SEND_EMAIL` (`scry@forms.mistystep.io`), `PREVIEW: "0"`, `ORIGIN: "https://scry.mistystep.io"`, and `STRIPE_PRICE_ID: "price_1Ue7CTDIyumDtWyUjTMkY6sP"` (with `workers_dev: false`, `preview_urls: false`, zero Clerk, zero test routes).
3. Boat initializes the fresh D1 schema (core Scry tables + `auth.sql`), runs all unit/browser/production-mode verification checks (using isolated preview/test bindings for verification), and deploys the `scry-production` Worker with `--var RELEASE:<sha>` — without modifying `scry-prod`, `scry-preview`, or DNS yet (Persephone will bind the production secrets via Cloudflare API and flip the `scry.mistystep.io/*` route immediately after `scry-production` is deployed and verified!).

## Business Rules & Safety Constraints
- **NEVER touch `scry-prod`, `scry-preview`, or live DNS** from inside Boat.
- **Zero raw secrets** in config, commits, or proofs. Leave runtime secrets (`AUTH_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `AI_KEY`, `DECISIONS_KEY`) bound out-of-band via `wrangler secret put` / Cloudflare API.
- **Production posture (`PREVIEW=0`):** All preview-only test inbox, instant library, and simulated Stripe routes return `404`; `/api/health` returns `version`, `commit` (`RELEASE`), `environment: "production"`, `auth: "better-auth"`, `clerk: false`, `test_routes: false`, and `mail: "ready"` when `SEND_EMAIL` (or valid `RESEND_API_KEY`) is bound.
- **Email delivery:** Follow the clean Cloudflare `send_email` MIME message pattern proven in `misty-step/poppycock` (`EmailMessage` from `cloudflare:email` + `SEND_EMAIL` binding sending from `scry@forms.mistystep.io` — verify `wrangler.production.jsonc` `send_email` binding syntax and `mailReady()` check so `mailReady()` returns `true` when `env.SEND_EMAIL` is bound!).

## Acceptance Criteria
- Unit tests verify `mailReady()` and `sendLink()` work cleanly with `env.SEND_EMAIL` (Cloudflare Email Sending) as well as `RESEND_API_KEY` fallback, and fail closed when neither is present.
- All `edge/` tests, TypeScript check, and independent blind review pass cleanly (verifying Light/Dark desktop & 390px mobile on `/`, `/privacy`, `/terms`, `/LICENSE`, Better Auth sign-in flow, `PREVIEW=0` 404 on test routes, and zero Clerk calls).
- Fresh D1 `scry-prod-cf` (`a9aa13fa-9fc5-47d4-93b6-f971b7aa67bc`) has the production Scry + Better Auth schema applied cleanly, and Worker `scry-production` is deployed to Misty Step's Cloudflare account at the merged `master` commit SHA so Persephone can bind live secrets and flip `scry.mistystep.io/*` immediately.
