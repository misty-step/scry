# Scry cutover window

**Rehearsal only in this release.** Kaylee runs the credentialed window from
Persephone, under a separate go decision. Leave live traffic, DNS, `scry-prod`
and `scry-preview` alone now. Do not shut down, rebuild, delete or decommission
either machine. This kit cannot change routing or control services.

The decision is **can we account for every write?** Keep exactly one writer.
Keep the old library intact. Until the first write on Cloudflare, prove the
two copies still match before reverting. After a difference, stop: a routing
reversal alone would lose data.

## 1. Rehearse offline

From a clean checkout, use Node 24 and Python 3.11+ with SQLite. Use a private
directory on encrypted storage. No SSH, provider keys or network after
dependency installation. Do not put an actual backup in a web directory.

```sh
cd edge
npm ci
umask 077
export WRANGLER_SEND_METRICS=false
DRILL=$(mktemp -d)
node migration/sample.mts "$DRILL/source.db"
node migration/window.mts --local "$DRILL/window" "$DRILL/source.db"
```

At the **held** prompt, enter one command per line, waiting for each receipt:

```text
sync
auth
verify
rollback
quit
```

- **sync** takes the final state captured at lock acquisition into a fresh
  D1/R2 pair. It compares all included source and destination rows, including
  image bytes read back from R2, then repeats the verification read-only.
  This is a full final copy, not a merge into an older rehearsal.
- **auth** installs just the reviewed Better Auth schema after parity. It
  does not send mail, sign in, or create test users. Retry is safe with the
  same input and destination. Require `authInstalled: true`.
- **verify** rechecks the fence, original snapshot, schema, owner links,
  row counts and digests, sequences, foreign keys, empty identity tables
  and exact R2 inventory. **rollback** runs the same read-only comparison;
  `unchanged-data-only` means the data check passed, not that routing moved.
- **quit** releases the SQLite lock. Closing the terminal, losing SSH or
  an error also ends the session. A past receipt cannot prove a current lock.
  A nonzero exit, missing receipt or any mismatch means **stop**.

For the synthetic example expect two libraries, two plan rows, one review,
one image and the same manifest throughout. `stripeVerified: null` is correct
offline only. Reopen the same window and repeat `sync`: it must not duplicate
anything. The private snapshot and target remain in the drill directory.
For tests of interrupted transfers, concurrent writers, corruption and
post-switch changes, run:

```sh
npm run check
node --test migration/*.test.mts test/image-import.test.mts
bash migration/replay.sh "$DRILL/histories"
```

For a private, already closed snapshot, use [the offline importer](README.md)
instead of the sample generator. Never copy a running SQLite main file.
Keep the real snapshot, hashes, SQL and reports private. Publish only aggregate
counts, parity results and synthetic test histories.

## 2. Preconditions for a later live window

**No-go until all items are satisfied.** The Worker now has production
billing, legal copy and health, but the preview configurations are not
production. Deploy only [`wrangler.production.jsonc`](../wrangler.production.jsonc):
`PREVIEW=0`, no workers.dev or preview URLs, live Stripe pinned. With
`PREVIEW` other than `1` the Worker serves no test inbox, instant library or
simulated Stripe (each path 404s), never calls Clerk, and `/api/health`
reports `version`, `commit` (from `RELEASE`), `environment: production`,
`stripe: live`, `clerk: false` and `test_routes: false`.

Billing: **Subscribe** opens Stripe Checkout for the signed-in learner's own
customer; **Manage plan** opens the Customer Portal. Plans change only
through signed events at `POST /webhooks/stripe`, the same path as the old
service, so the existing endpoint and its signing secret keep working.
Subscribe it to `checkout.session.completed`, `customer.subscription.*`,
`invoice.paid` and `invoice.payment_failed`; other events are acknowledged
and ignored (the Worker offers no top-ups). Each event is re-read from
Stripe, applied once (recorded in `processed_events` with its effects) and
never revives an ended plan. Without a complete live key set billing is
`disabled` and webhooks are refused, so Stripe retries instead of dropping.

1. Record the approved Git SHA, semantic version, release owner, maintenance
   deadline and abort authority. Rehearse timing on fresh, unbound resources
   with synthetic data. Budget for repeated reads. If behind, abort before
   routing. Check the source revision and schema again.
2. Require an independent review of this production Worker at the approved
   SHA: no Clerk calls, live Stripe checkout, portal and signed webhook
   handling, production legal copy, private R2 backups, live version/SHA
   and **no** test endpoints.
   Test with synthetic accounts on separate bindings. Never reuse either
   preview configuration. Keep workers.dev, preview URLs, cron, queues and
   other ingress off for the production target.
3. In the [Cloudflare dashboard](https://dash.cloudflare.com/), confirm the
   Misty Step account and `mistystep.io` zone. Export the exact current
   `scry.mistystep.io` proxied CNAME (ID, target, proxy flag and TTL), Worker
   routes, custom domains, cache and maintenance rules privately. Check for
   wildcard or alternate paths to the origin. Abort on unexpected routing.
   Record the previous working build and health response.
4. Allocate an empty, unbound D1 database and a private R2 bucket **with
   the same unique name** `scry-import-<window>`. Record the database UUID
   as `D1_UUID` and name as `BUCKET`. No public bucket domains, lifecycle
   deletion, other writers or application schema. Never use the Litestream
   backup bucket. Test backup recovery separately on disposable storage.
5. On Persephone use 1Password Agents, never literal credentials in commands,
   history, source, recordings or receipts. Inject scoped `CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`, live `STRIPE_PRICE_ID` and the existing
   `MASTER_STRIPE_SECRET_KEY` as `STRIPE_SECRET_KEY` into the operator
   process. Do not forward them to SSH. Require the existing production
   Better Auth secret and verified Resend sender/key, Stripe secrets and
   webhook signing secret, and approved OpenRouter bindings **on the Worker
   only**. Map `OPENROUTER_API_KEY__scry_prod` to `AI_KEY`; confirm authorization
   for `DECISIONS_KEY` separately. Never substitute a personal or preview key.
6. Verify SSH host key and the `scry-prod` alias, noninteractive sudo as
   `scry`, Python 3.11+, `/srv/scry/data/scry.db`, sufficient private RAM
   for the backup, and the three systemd units below. Check the real service
   uses that database. Confirm a fresh restorable off-host replica, its last
   transaction, and no pending paid work. **Never connect to scry-preview.**

## 3. Fence all writers — later approved window only

1. Announce maintenance. Freeze deployments and external restart automation.
   In Cloudflare, return a non-cacheable **503** for all traffic to the exact
   hostname, including API, sign-in and Stripe callbacks. Do not acknowledge
   webhooks as successful. Verify from outside and check there is no direct
   origin bypass. Record the Stripe event cursor and confirm retry handling.
   Wait for requests, drafts, model calls and payments to drain. Do not kill
   in-flight jobs.
2. Only the authorized operator, **not the rehearsal**, may gracefully
   pause these application units. Keep the machine running. First pause the
   restart watcher, then the service including background jobs; wait for
   Litestream to catch up before pausing replication:

```sh
ssh -T scry-prod sudo -n systemctl stop scry-watch.service
ssh -T scry-prod sudo -n systemctl stop scry.service
# Confirm last replicated transaction and inspect clean shutdown first.
ssh -T scry-prod sudo -n systemctl stop litestream.service
ssh -T scry-prod systemctl show scry-watch.service scry.service litestream.service \
  -p Id -p ActiveState -p Result -p MainPID
```

3. Require inactive, successful, PID 0. Keep restart and reboot automation
   fenced. From `edge/` on Persephone start the following in a private,
   persistent terminal. **Do not pipe commands in production.**

```sh
umask 077
WORK=$(mktemp -d)
node migration/window.mts --production "$WORK" "$D1_UUID" "$BUCKET" --confirm-scry-prod-window
```

The helper checks the hostname and stopped services, holds SQLite's only
writer slot, proves a second writer is rejected, and takes a consistent
backup including committed WAL data. The SSH pipe transfers it to
`$WORK/snapshot.db`. No host files are deployed. Leave the session running.
If the connection drops, keep maintenance and the application pauses in
place. Re-establish the fence; never interpret a disconnect as approval.

## 4. Final copy and decision

1. Require `production: true` and `fence: held`. Run **sync**. Compare the
   counts for users, ideas (topics), items (cards), reviews, interactions,
   subscriptions and processed events with the final snapshot. Check
   `imageCount`, all exclusions and the receipt against your private record.
   Browser sessions, test credentials and push permissions are deliberately
   not transferred. Learners sign in again. Stop on any unexpected exclusion.
2. Require `status: matched`, `readOnlyReplay: true` and a numeric
   `stripeVerified` equal to the count of processor-backed subscriptions.
   Compare pending events to the Stripe dashboard again; no unresolved
   writes, charge attempts, reservations or missing plans. If Stripe or the
   source changed, reconcile before using a **fresh pair**. Never patch
   mismatched rows. A matching snapshot does not prove webhook delivery.
3. Run **auth**, then **verify** and **rollback**. Require the same manifest,
   empty identity state, no extra objects and `unchanged-data-only`.
   Confirm the actual old build and CNAME can be restored. Keep the
   maintenance barrier closed.
4. For interrupted preparation only, inspect the destination and use the
   same working directory, unchanged source, database UUID and bucket.
   **sync** resumes a recognized loading marker; **auth** can finish a
   partial, known, empty auth schema. If verification fails or the effects
   of a provider call are uncertain, quarantine the pair and investigate.
   No force, reset or overwrite. A changed source requires a new window.

## 5. Route only after the clean checkpoint

1. With ingress still closed, bind the reviewed production Worker to this
   D1 as `DB` and R2 as `BUCKET`. Require `PREVIEW=0`,
   `ORIGIN=https://scry.mistystep.io`, `RELEASE` equal to the approved SHA
   and the previously validated bindings. No alternate routes or jobs.
2. In Workers & Pages → production Worker → Settings → Domains & Routes,
   add the exact [Worker route](https://developers.cloudflare.com/workers/configuration/routing/routes/)
   `scry.mistystep.io/*` on the existing proxied record, fail closed. No
   origin fallback. Do **not** create a Custom Domain over an existing CNAME.
   With maintenance still enforced, replace only that CNAME with a proxied
   AAAA `100::` [originless record](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
   Save the new record and route IDs. Stop on conflicts or uncertain API
   responses. Confirm no request reaches the old origin.
3. Allow only the operator's read-only probes. Require 200 from `/`,
   `/privacy`, `/terms`, `/LICENSE`, `/api/health`. Check the actual MIT
   text, standalone light/dark pages at desktop and phone widths, live
   version/SHA, Better Auth, no Clerk requests, Stripe live, Jev 1.16 and
   drafting. Block probes from creating accounts, sessions or trial data.
   Run **rollback** again before authorizing any writer.
4. **Point of no simple return:** record the decision before the first
   Worker write, including a sign-in or webhook. Only now enable writes on
   Cloudflare. Keep the old application and watcher paused. Use a designated
   inbox for real Resend delivery, passkey enrollment and return; confirm
   library ownership, due cards, review history, Stripe plan and portal.
   Reconcile missed Stripe events exactly once. Check conceptual grading
   with `typesafe/jev-1.16`, a real draft, private backup download, and
   signed-out denial. Do not charge a learner for a test.
5. Open traffic only after these checks, monitor errors, mail, payment
   delivery and backups. Record the release, then **quit**. Keep the old
   host and storage intact and its writers disabled under operator control.
   Retirement is a separate owner action.

## 6. Recovery

- **Before routing**, if the new side has never accepted traffic: leave it
  unbound, inspect any partial copy, quit the fence and restore the old
  application under maintenance. Do not promote a partial target.
- **After routing, before writes**, close all ingress, disable Worker jobs
  and drain requests. Run **rollback** while still fenced. Only if the
  comparison passes and external events are reconciled, restore the saved
  proxied CNAME and original route configuration, unbind the candidate and
  verify the old target. Quit the fence before resuming the old service.
- **After any unmatched write or uncertain result**, keep maintenance,
  freeze both sides, preserve D1 recovery points, R2 objects, the source
  snapshot and Stripe event cursor privately. Do not restart the old writer
  or change DNS back. Reconcile the delta (including new accounts, passkeys,
  reviews, billing and backups) under a separately reviewed recovery plan
  or fix forward on Cloudflare. This tool deliberately has no destructive
  reverse-import mode.
- To restore the old application after an authorized clean reversal, start
  `scry.service`, verify the saved SHA and database health locally, then
  start `litestream.service` and `scry-watch.service` with
  `ssh -T scry-prod sudo -n systemctl start UNIT` for each unit in order.
  Verify replica progress, watcher health and old routing, release maintenance,
  and reconcile queued Stripe deliveries against the old writer only.
