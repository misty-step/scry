# Scry Cloudflare Workers + D1 + Better Auth + R2 Migration (Preview-Staged — Parity Completion)

Complete the zero-downtime preview-staged Cloudflare migration (`scry-cf-preview`) so Scry eliminates **both Clerk and Hetzner (`scry-prod`)** cleanly, upgrading Scry's AI grading to our brand-new empirically proven Decision-Model winners (`typesafe/jev-1.16` for text recall, `google/gemini-decision-2` for multimodal — retiring `gemini-decision-1` and `Gemini Transcribe 1`!).

## Hard Safety Boundaries
- **DO NOT touch, modify, or stop `scry-prod` or `scry-preview` on Hetzner**, and **DO NOT change production DNS (`scry.mistystep.io`)** during this run.

## Outcomes (Closing the Exact Gaps From `20433793`)
1. **Full Preview Parity Bindings:** Reuse the working CF Worker + D1 + Better Auth + R2 implementation from `20433793` (where private libraries, passkeys, exact recall, backups, and local synthetic SQLite→D1 migration already worked) and wire preview-safe bindings so isolated blind verification exercises **every** flow end-to-end on the preview URL:
   - **Live AI Recall Grading & Card Drafting:** Wire OpenRouter preview inference using **`typesafe/jev-1.16`** (29/29 Scry recall bake-off winner, Brier `0.0065`) for text recall and **`google/gemini-decision-2`** for multimodal/audio/PDF (zero `gemini-decision-1` or `Gemini Transcribe 1` references anywhere!).
   - **Passwordless Email Sign-In:** Wire a preview-only mailbox sink endpoint (guarded to preview env only, matching Leyline/Chrondle pattern) so isolated blind verification completes real email magic-link sign-in + passkey enrollment.
   - **Synthetic Migrated Accounts & Billing:** Seed synthetic migrated legacy accounts via the SQLite→D1 migration tool into the preview D1 and verify checkout/entitlement gating cleanly (using test Stripe/entitlement fixtures on preview).
2. **MIT License, Legal & Health:** Ensure `MIT` `LICENSE`, standalone `/privacy` & `/terms`, and `/api/health` release version are verified, stopping cleanly at `AWAITING_VOTE` for Phaedrus's live DNS cutover & Hetzner retirement approval.
