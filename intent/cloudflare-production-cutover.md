# Live Production Cutover to Cloudflare Workers, D1, Better Auth, and R2

Move live `scry.mistystep.io` production traffic cleanly onto the already-verified Cloudflare Workers + D1 + Better Auth + R2 implementation on `master`, eliminating Clerk and Hetzner from the live serving path with zero data loss and full rollback safety.

## User Stories & Experience

- **Zero-loss production data migration:** Migrate all real production Scry users, decks, cards, review histories, and Stripe subscription entitlements cleanly into production Cloudflare D1 and R2 with verified row-count and integrity parity checks before switching traffic.
- **Live production parity verified end-to-end:** Confirm live `scry.mistystep.io` serves `/` (`HTTP 200`), standalone Light/Dark `/privacy`, `/terms`, `/LICENSE`, `/api/health` (live semver + commit SHA), passwordless email & passkey sign-in via Better Auth, live Stripe billing, live `typesafe/jev-1.16` conceptual recall grading, card drafting, and private backups—with zero Clerk dependency remaining.
- **Instant rollback & strict permanent-host boundary:** Leave permanent Hetzner hosts (`scry-prod` and `scry-preview`) completely untouched and running as a cold rollback target; NEVER delete, wipe, or shut down Hetzner servers from this run (Phaedrus/Skydive will decommission Hetzner separately after confirming live Cloudflare stability).
