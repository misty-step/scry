# Scry · Cloudflare Worker

This is the live application. The Worker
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

## Preview parity

Use **Email a sign-in link**. Choose a new library or an imported synthetic
one. The server allocates the address; no arbitrary email is accepted. A
signed, five-minute browser cookie grants access to that inbox only. The
verification URL is issued and consumed by Better Auth. Save a passkey
before leaving; no real messages are sent. The imported examples are
single-claim, including when a link is abandoned. Never attach real data.

An ended example keeps its history but Study returns 402. In Billing,
**Subscribe** opens a test checkout on the preview itself: a declined test
card leaves the plan intact; paying sends signed, Stripe-shaped events
(checkout completed, subscription started, payment received) through the
production webhook handler, each delivered twice to show the repeat is
ignored. **Manage plan** opens the matching test portal (cancel, keep, end
now, renew, fail a payment). No card is accepted and no Stripe call is made.
With `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_PRICE_ID` and
`STRIPE_WEBHOOK_SECRET` bound, a preview uses real Stripe test mode instead.
`test/billing.test.mts` replays signed webhook fixtures (forgery, stale
timestamps, wrong mode, retries, reordering, failed and late payments).

After the local setup above, generate the insert-only rehearsal with:
`node migration/preview.mts > /tmp/fixtures.sql 2> /tmp/manifest.json`.
Inspect the manifest for matching counts and hashes. The generator migrates
64 synthetic SQLite accounts into isolated D1 and emits only the five
base tables for an initialized preview. IDs 10001–10064 must be unused.
Never replay against a populated range. The existing triggers maintain derived
tables. On local D1 apply with `npx wrangler d1 execute DB --local --file=/tmp/fixtures.sql`.
Run `node test/preview.mjs` to test isolation, link replay, plan expiry,
decline, recovery, original review history and cancellation.

Only bind separately authorized inference secrets to the preview.
Use a preview-only ceiling of 12 KB of notes and 2,000 output tokens per draft ($1.50 and $7.50 per million, respectively), a 50,000-microdollar draft hold and a 30,000-microdollar decision hold (262,144 tokens at up to $0.10 per million).
DECISIONS_KEY is for Jev 1.16 text recall and Gemini Decision 2 attachments (MP3, WAV,
JPEG, PNG, PDF); an uncertain text judgment can escalate to Decision 2.
AI_KEY enables the Gemini Helium draft adapter. Choice models cannot
generate card prose. The preview admits at most 100,000 microdollars of
reported usage plus outstanding reservations across all learners; this is
an admission guard, not a provider-side spending limit. Missing or invalid
inference never grades by resemblance. Tests intercept provider calls.
Use /api/health for binding availability and release identity, not proof
of successful inference. Never promote this test environment.

## Private cutover checks

Use the [cutover runbook](migration/RUNBOOK.md) for the fenced operator drill
and [snapshot verification](migration/README.md) for the offline procedure.
Live mail requires an explicit `PREVIEW=0`, `ORIGIN=https://scry.mistystep.io`,
a verified sender address in `FROM` (`scry@forms.mistystep.io`) and Cloudflare
Email Sending (`SEND_EMAIL` binding), with an optional `RESEND_API_KEY` fallback.
Use a separate production auth secret; never reuse preview credentials.
The preview inbox cannot send real mail. An accepted send is not proof of
delivery: the intended recipient must use the link, recover the original
library and verify passkey sign-in. Test with an approved inbox only.

The importer's Stripe comparison is read-only. Production billing, legal
copy, health and the test-route boundary are described in the runbook's
section 2; deploy only `wrangler.production.jsonc`, and only in the fenced
window. Never deploy the preview configurations to production.

## 0.11.1 · Restored Cobalt Globe landing hero, FAQ footer & 1-click theme toggle

Restores the Dec 18 Cobalt Globe full-bleed hero, Umber Gable editorial colophon FAQ band (`What can I learn?`, `How does practice work?`, `What happens after 7 days?`) with `/privacy`, `/terms`, and `/LICENSE` links, and the engraved Delphi landscape frieze onto the Cloudflare Worker (`edge/`). Removes the retired Nov 26 Ozymandias specimen markup, `field.js` canvas dots, and specimen scripts/styles from `edge/`. Fixes the appearance toggle to switch visibly to Dark on the very first click from an OS-light default while continuing to follow OS `prefers-color-scheme` live and replacing glyph characters with Scry's inline line-art SVG theme icons.

Technical changelog: adds `edge/public/landing/{globe.jpg,delphi.jpg,grain.svg,plates.js,press.css}` scoped to `/`, removes `field.js` from `edge/assets.sh` and `edge/src/page.ts`, removes `.specimen` markup/styles/script from `landing.html`/`edge.css`/`screen.js`, and switches `theme.js`/`screen.js` to unset `data-theme` in system mode and flip directly to the opposite of the active OS scheme on click 1.

## 0.11.0 · Placement

On a new topic, choose **Test out what I already know**. Each answer schedules
one new conceptual card. Correct recalls return in four days; other cards
return tomorrow. The check samples another concept after success or a second
example after a gap. It ends at six questions, two consecutive misses,
or **Finish**. Placement scores average the sampled answers per concept (5 correct,
2 partial, 0 missed, rounded). They appear alongside the long-term state
from Topics, not instead of it. A single
success is Learning, not Mastering. There is no credit for unseen cards.

Placement never draws from the standard daily introduction allowance. (0.11.0
also shipped Explain-Back, where the learner picked the next interval. 0.18.0
removed it: Scry alone judges and schedules.)

Technical changelog: new Worker routes under /api/v1/recall use the existing
session, transactional FSRS and allowance records; no migration. Placement
uses study_mode 6. Decision 2 takes complete answers and misses at 90% or higher;
the same fast request identifies the kind of mistake and pairs it with the
reference on a clear miss. Helium checks partial answers and ambiguity and asks a follow-up question.
A failed judge does not move a card.

Run `node --test test/recall.test.mts` for eight labeled examples and the
placement histories. The offline test replays the captured
Decision and Helium responses in case order, including a correct but uncertain
paraphrase. It tests the recorded judgments and routing, not future provider
quality. Set RECALL_HISTORY to a file prefix to save history summaries.

The check resumes by topic across reloads. When the sample for a concept
is entirely correct, its unseen conceptual siblings are spread over the
next two to three days. This is a reversible snooze, not a review. The
result page lets the learner restore those cards today. Already reviewed,
previously presented and exact-text cards are not moved. On a clear miss,
**Explain why & try a follow-up** requests a detailed explanation and one
practice question. No additional inference runs unless requested.

## 0.12.0 · Readwise highlights

In Settings, connect Readwise and choose **Sync now**. Each highlight becomes
a short word-for-word completion under its source in Topics. Open a card for
the full passage, note, author and source link. Sync again for new passages
and edits without losing your review schedule. Disconnect keeps your cards.

Technical changelog: apply the additive `migration/readwise.sql` once before
updating an existing Worker. Fresh local databases use `npm run schema`.
A partial unique index on the learner and Readwise highlight ID in the card
source enforces identity. Export pages are fetched before one guarded D1 batch
writes the edits, new cards and start-of-sync cursor. An expired request
cannot overwrite a newer sync. Replacing a token starts a full pull; Readwise
deletions do not remove Scry cards. The connection is excluded from backup
and export. Tokens use AES-GCM with per-learner HKDF keys derived from
AUTH_SECRET; rotating that secret requires reconnecting. PREVIEW=1 injects
sample requests without network access; live requests are pinned to Readwise.

## 0.13.0 · Saved Reader articles

In Settings, check **Include saved Reader articles** and choose **Sync now**.
Scry remembers that choice after a successful sync. Highlights still work on
their own. Open an article to see its source and notes, study a short completion
or, when drafting is available, review the notes before requesting more cards.
Removing the check stops future article updates without removing your cards.

Technical changelog: apply the additive `migration/reader.sql` once after
`migration/readwise.sql` and before updating the Worker. The Reader flag records
whether the previous successful sync included v3. First inclusion, re-enabling
and token replacement all backfill saved locations. Otherwise both APIs use
the previous start time. Reader IDs are namespaced within the existing unique
indexes. A single guarded batch writes both imports and the next watermark;
errors on any page leave both libraries and the last success intact. Upstream
deletions never delete a learner's copies.

## 0.14.0 · Usage counts and error reports

Scry's production server now records anonymous usage counts in PostHog and
sends error reports to Sentry. Nothing new loads in the browser and no
analytics cookie is set. The privacy page explains what is counted.

Technical changelog: `src/telemetry.ts` sends `$pageview` for rendered HTML
and the `study_started`, `card_reviewed`, `readwise_synced` and
`signup_completed` milestones to PostHog (`POSTHOG_API_KEY`, optional
`POSTHOG_HOST`, default US) through `waitUntil`. Every event carries
`$host: scry.mistystep.io`, `project`, `repo`, `environment`, `release`,
`$process_person_profile: false` and `$geoip_disable: true`. Learners are a
keyed hash of their numeric ID; visitors a keyed hash of address, browser
and day. `MistyStep-Simulacra` and `MistyStep-QA` user agents add
`traffic_source`. Uncaught exceptions and 5xx responses become Sentry
envelopes (`SENTRY_DSN`) with release, route tag, type and scrubbed stack. `POST /api/client-error` (same origin, 8 KB, five a minute
per visitor and 60 per isolate) forwards fatal browser errors reported by
`theme.js`, which sends only allowlisted error types, the page path and
same-origin script line/column locations, never the message or function
names; the server drops all client-supplied function names and keeps a closed
vocabulary of types, pages and scripts. Error messages are never forwarded from the Worker
either: the Sentry value is the type plus method and route. Nothing is sent when `PREVIEW=1`, the key or DSN is missing, or the host is local, `*.workers.dev`, or `*.on.boat.dev`. With `PREVIEW=1` the most recent 500 payloads that production would have sent (including full newline-delimited Sentry envelopes with headers and item headers) are kept in memory and listed, newest first, at `/preview/telemetry` (linked from the preview footer) and `/api/preview/telemetry`; signed-in activity is isolated to that session's learner account and never visible to signed-out requests or other accounts. `/preview/crash` throws on purpose to show an uncaught exception envelope. All three are 404 in production. A report that is not a JSON
object gets 400. `/api/health` reports `telemetry.analytics` and
`telemetry.errors`, plus `telemetry.preview_outbox` on previews. Run `node --test test/telemetry.test.mts`.

## 0.14.1 · Telemetry secret trimming and delivery status diagnostics

Trims surrounding whitespace/newlines from `POSTHOG_API_KEY`, `POSTHOG_HOST`,
and `SENTRY_DSN` before outbound delivery, drains subrequest response bodies
cleanly inside `waitUntil`, and logs only non-secret HTTP status codes or error
names on failed telemetry delivery.

## 0.15.0 · Illustrated Study and saved posts

Restored the owl catalog, /shelf entry, authenticated colophon and first-paint
theme. The Study desk now reserves space while /due loads. Added manual X
excerpt cards to Settings alongside on-demand Readwise sync. No schema change.
Run `node test/visual.mjs` with headed Chrome against a disposable local Worker;
screenshots go to /tmp/matrix. The checks include link sign-in, reload, sign-out,
slow Study, search, exact review, sync and a pasted post. Inspect the results.

## 0.16.0 · Sort the queue, Bridge this, Moby-Dick words

**Sort the queue** (`/queue`, also under each waiting card) snoozes cards for a
day or a week, archives them, pins topics so they come first, and undoes the
last step. **Bridge this** explains a card you keep missing by connecting it to
cards you already have. The **Moby-Dick words** starter set adds *quoins* and
*unctuous*, each with its chapter, root and a memory hook.

Technical changelog: no schema migration. Archive is `snoozed_until` set to the
end of time, which every due query already honours; triage writes only that
column, so FSRS state is untouched. New routes: `GET /api/v1/queue`,
`POST /api/v1/triage`, `POST /api/v1/items/{id}/bridge` (Helium, metered as a
draft). Snoozing no longer overwrites `due_at`. Pins now order due cards first
and replan the open session. Memory aids are `learning_resources` explainers.
Run `node --test test/triage.test.mts`.

The labels and the day and week snoozes changed in 0.18.0, below.

## 0.17.0 · Try a card before signing up

The home page now has one real card. Answer it without an account and Scry
checks it, says why in one line and shows when it would ask again. Sign-up says
plainly that it is a free trial, passkey errors appear under the button, wrong
addresses get a proper not-found page, and the licence is readable on a phone.

Technical changelog: no schema migration. `POST /api/sample` judges one fixed
card through `decide` in `src/study-engine.ts` (extracted from `judge`; same
models and thresholds) and dates it with `next`. Each criterion the model can
pick carries its one-line reason. The answer is not stored. Better Auth's
`rateLimit` table holds two daily counters under `sample:<date>`: 20 per
address (keyed hash) and 1,000 in all, at most two Decisions calls each; older
days are deleted. Without `DECISIONS_KEY` and `AI_KEY` the card is not rendered.
Unknown paths, and a learner's own pages when signed out, return 404 rather than
redirecting to `/signin`. `/LICENSE` is HTML; the raw text stays at
`/static/LICENSE.txt`. Removed the font preloads that browsers reported as
unused, the print shimmer timer and both endless CSS animations.
Run `node --test test/sample.test.mts test/landing.test.mts`.

## 0.17.1 · A stricter, clearer sample card

The home page card no longer rewards an answer that is false, contradicts
itself or only names a topic, and off-topic text gets a verdict instead of an
error. The whole answer is shown beside its verdict. **Check** stays readable
under the pointer. A check that fails doesn't use up one of the day's answers,
and running out offers a free trial. Closing the passkey prompt is described as
that. The card says an AI provider checks the answer, and the privacy page
explains **Bridge this**.

Technical changelog: no schema migration. `POST /api/sample` asks
`google/gemini-decision-2` alone, as Study does first; Jev 1.16 was confidently
wrong on answers like "physics". Its descriptions split false claims from
incomplete ones, and the verdict with the most total probability wins, so doubt
between two reasons is no longer a 503. A failed check is returned to the
visitor's count but not the day's. Both limits answer 429, each reply says how many answers are `left`, and `/`
reads the same counters so a spent card offers the trial from first paint. On a
preview, the answer `demo-outage` rehearses a failed check. Other callers of
`decide` keep their thresholds. `test/sample-gold.json` holds real replies to
right, false, empty and hostile answers for the exact rubric; after changing it,
record again with `SAMPLE_GOLD_KEY=… node --test test/sample.test.mts`.
Manaburn is pinned to 603198f.

A local preview behind a public address needs
`wrangler dev --host <name> --upstream-protocol https`; otherwise wrangler
rewrites the Origin header and every write is refused.

## 0.18.0 · Scry judges, you recall

Study asks one plain question: what do you remember? Scry reads the answer,
says why in one line and sets the next review. Nobody grades themselves or
picks an interval anywhere. After a miss, **Explain what I missed** goes over
the gap and asks one practice question that never changes the schedule. The
other choices say what they do: **Explain with cards I know**, **Study this
topic first**, **Archive this card**, **Test out what I already know** and
**Sort the whole queue**. Study and Topics turn like facing pages, and a page
holds its shape while it loads. The NATO alphabet is one topic of 26 cards.
Settings finds your time zone on the first visit, keeps everyday choices first
and puts Readwise, X bookmarks and API keys under **Optional integrations**.

Technical changelog: `POST /api/v1/recall/check` is placement only and accepts
no rating; `/recall/practice` needs a saved answer. `users.tz = 'UTC'` means
nobody has chosen yet, so the first signed-in page saves the browser's zone;
choosing UTC stores `Etc/UTC`. The agent API keeps its documented snooze
routes. `public/theme.js` opts Study and Topics into cross-document view
transitions before any stylesheet loads, and not under reduced motion.
`api-shelf.ts` joins the NATO sections for new libraries. For libraries that
already have the set, run this once at release, before the deploy (safe to
repeat): `npx wrangler d1 execute DB --remote -c wrangler.production.jsonc
--file=migration/nato.sql`. Manaburn is pinned to 193b718.
Run `node --test test/recall.test.mts test/nato.test.mts`, then
`node test/visual.mjs`.
