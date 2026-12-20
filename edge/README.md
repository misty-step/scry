# Scry · Cloudflare preview

This is a parallel candidate, not an instruction to switch traffic. The Worker
runs TypeScript only. It imports the existing licensed type, theme, field and
starter material at build time; it does not call the Go service. The root
application and its operating files remain intact for rollback and comparison.
This revision has no PRODUCT.md: see intent/vision.md, intent/overview.md and
DESIGN.md for the learner experience.

## Reproduce locally

Node 24, Go per ../go.mod, Chrome and the repo's browser tooling:

    (cd .. && make build && cd scripts && npm ci)
    npm ci
    npm run assets
    npm run check
    npm test

For a fresh local database only, run the following from this directory. Use
a new local secret, not a deployed secret. Do not overwrite an existing file.

    (umask 077; set -C; printf 'ORIGIN=http://localhost:8787\nAUTH_SECRET=%s\n' "$(openssl rand -hex 32)" >.dev.vars)
    npm run schema
    npm run dev -- --port 8787

In a second terminal: `node test/auth.mjs`, then `DISPLAY=:0 node browser.mjs`.
The browser check uses a virtual authenticator in headed Chrome, a fresh private
account, the real D1 and R2 bindings of the selected target, and the original CLI.
The optional URL argument allows only this run's workers.dev candidate. These
are builder tests, not independent review.

## Boundaries

* wrangler.jsonc is local. wrangler.preview.jsonc contains only resources created
  for run 20433793; no routes, custom domains, payments, schedules or production
  secrets. Build assets before packaging. The only required preview secret is
  AUTH_SECRET. Never bind a production snapshot to this public test surface.
* Better Auth stores sessions, passkeys and hashed magic-link tokens in D1.
  The preview action creates a random synthetic mailbox, not an address the
  caller chooses. The returned link signs in only that new test user. Add a
  passkey before signing out. Keys are scoped to this origin, not transferable to
  the production domain. The passkey test does not prove physical device support.
* In an environment with an authorized sender, EMAIL (Cloudflare send_email)
  and FROM enable mailbox delivery. Outside preview, the first verified email
  can link to an existing numeric owner; later sessions use the immutable
  identity mapping. A production rollout still requires a private identity
  reconciliation, bounce handling and a recovery rehearsal.
* AI_KEY enables metered OpenRouter requests. No key means no semantic grades
  or generated cards. This preview uses real word comparisons only on explicitly
  exact material, not as a substitute for judging concepts. No paid calls in tests.
* A signed-in learner can save, replace, download and delete a private R2
  library export. API tokens never control backups or passkeys. Do not enter
  personal information. Preview data is not production data.
* See [snapshot rehearsal](migration/README.md) for counts, hashes, reruns
  and safety constraints. No replication, cutover, DNS or retirement operation
  is part of this candidate.

## Remaining release gates

Do not promote this build as a production replacement. Subscription records
are retained but live billing, payment event handling and reconciliation are
not connected. Live email, live judgment and generation are unproven.
The independent review must cover the complete request, not just the smoke
path. Remaining gaps include tutor and voice, full curriculum, graph and
visual learning workflows, reminders, account deletion, feedback, full agent
discovery/MCP and schedule equivalence. A separate authorized data rehearsal
and catch-up plan are required before any zero-downtime claim.

### Preview integration checks

The judging adapter uses the OpenRouter Decisions choice protocol and validates
confidence and probabilities. Drafts use the repository's generative model,
not a choice model. Neither provider is enabled on the public preview.
The billing page reads D1. A separate STRIPE_TEST_KEY can open a Stripe **test**
portal only for an already mapped customer. There is no checkout or live event
processing in this Worker. Automated tests use intercepted provider transports
and an in-memory mailbox; they prove protocol handling, not provider delivery.
