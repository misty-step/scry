# Scry Cloudflare Workers + D1 + Better Auth + R2 Migration (Preview-Staged)

Eliminate both **Clerk** and **Hetzner (`scry-prod`)** in one clean move by recompiling Scry from its intents, `PRODUCT.md`, and `DESIGN.md` onto Cloudflare Workers + D1 + Better Auth D1 + R2, staged and parity-verified on a Cloudflare preview environment **without touching live `scry-prod` or production DNS** until owner cutover approval.

## Hard Safety Boundaries
- **DO NOT touch, modify, or stop `scry-prod` or `scry-preview` on Hetzner**, and **DO NOT change production DNS (`scry.mistystep.io`)** during this run.
- Stage the new Cloudflare Worker + D1 + R2 runtime on a dedicated Cloudflare preview URL (`scry-cf-preview` or Boat/CF preview) alongside live `scry.mistystep.io`.

## Outcomes
1. **Pure Cloudflare Runtime (TypeScript Worker + D1 + R2):** Recompile Scry's full product surface from `intent/*`, `PRODUCT.md`, and `DESIGN.md` (preserving the calm Umber Gable Light/Dark aesthetic, private libraries, spaced-repetition study engine, model-judged recall upgraded from `gemini-decision-1` to `google/gemini-decision-2` / `liquid/d1.3-ultra`, AI-drafted cards, headless API + CLI compatibility, and `/agents.md`).
2. **Self-Hosted Better Auth D1 (Zero Clerk):** Replace Clerk completely with Better Auth on D1 (passwordless email sign-in links + passkeys), preserving existing user libraries, study history, Stripe subscriptions, and scoped API keys with zero Clerk SDK or env dependencies.
3. **Idempotent SQLite -> D1 Migration Tool + Parity Proof:** Include a tested, idempotent migration script that transfers a production SQLite snapshot (users, decks, cards, review logs, API keys, Stripe mappings) into D1 with row-count and checksum verification, plus automated + isolated blind browser verification proving full desktop and 390px mobile parity on the preview URL, stopping at `AWAITING_VOTE` for Phaedrus's live DNS cutover & Hetzner retirement approval.
