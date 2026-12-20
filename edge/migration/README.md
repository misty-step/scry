# Rehearse a Scry snapshot import

For a **fenced final copy**, use the [operator runbook](RUNBOOK.md).

For the operator checking a proposed move: two successful runs on the same
snapshot must produce the same per-table counts and SHA-256 values. The second
run must say `"replay":true`. Neither result means live traffic can switch.

**Never attach a real snapshot to the public preview.** This tool reads one
already supplied, private, closed SQLite snapshot. It has no host, DNS, export,
rollout, or service-control operations. A copied main database from an active
WAL directory is not a snapshot. Use a consistent standalone backup such as
the file produced by Scry's `Store.Snapshot`. Protect it, its destination and
the report as private data. Do not copy raw data or SQL into run proofs.

## Local check

From `edge/`, Node 24, after `npm ci`:

```sh
node --test migration/*.test.mts test/image-import.test.mts
migration/replay.sh "$(mktemp -d)"
```

The tests use an isolated, ephemeral Wrangler D1 database. The replay script
first runs a deliberately counts-only verifier in a disposable copy. It must
miss a scope change and fail the test. The original implementation must detect
that same change. A second pair of histories tests an interrupted upload and
a same-size change to a private object. A reader that trusts just the key must
fail; the real reader must also reject missing bytes and keep the last good
backup. The third pair catches a verifier that would lose a new sign-in
account on rollback. Only the synthetic summaries are suitable for publication.

To rehearse the CLI with a closed test snapshot and private local D1 state:

```sh
umask 077
work=$(mktemp -d)
node migration/cli.mts "$SNAPSHOT" --local "$work/d1" > "$work/first.json"
node migration/cli.mts "$SNAPSHOT" --local "$work/d1" > "$work/second.json"
jq -e '.status == "verified" and .replay and .source == .destination' "$work/second.json"
```

This does not use or modify the app's development database. The snapshot-only CLI
refuses remote writes. The production window in the runbook requires
explicit authorization, scoped `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`, and a dedicated **empty and unbound** D1 and R2
pair with the same `scry-import-*` name. Confirm exclusive access, private
bindings, no public domains and no lifecycle expiry before starting. The CLI
checks domain settings but cannot exclude other clients or bindings. It does
not create or delete resources. Local success does not prove remote limits,
permissions or production parity.

A remote run also checks paid subscriptions against live Stripe using
`STRIPE_SECRET_KEY` (prefer a restricted read key) and `STRIPE_PRICE_ID`.
It only reads the referenced subscriptions. Customer, price, quantity, status,
period end, cancellation and mode must match. Unfinished payments, outstanding
usage holds or missing plans block transfer. Reconcile discrepancies at the
source; do not edit the imported data. `stripeVerified: null` means offline:
no provider parity claim. Even a match does not test checkout or renewals.

## What is compared

The import requires the current store's table shape. `schema.sql` is generated
from an empty store by `go run generate.go > schema.sql` in this directory.
For the deployed revision edc77c7a, `live.sql` adds question repairs,
application checks, kept questions, topic focus and reminder timing. Only
the known Litestream metadata tables are ignored alongside the excluded
authentication and device state. Review schema changes before accepting a
new snapshot. The source supplies
data, not executable SQL. The importer refuses missing or unexpected app tables,
invalid foreign keys, cross-owner references and active write contexts.
It copies by column name in dependency order, resolves self/cyclic links,
retains increment counters and installs triggers last so historical actions
are not generated twice.

* Numeric library ownership, emails, opaque legacy subject IDs, topics, cards,
  review logs, schedules, history, agent token hashes and permissions, billing
  references and payment event receipts remain intact.
* Browser sessions, test credentials and device push permissions do **not**
  migrate. Their original counts are reported under `excludedRows`.
  Push subscriptions must be empty at the destination.
* Store non-null visual image bytes under the owner's private prefix in R2,
  since some exceed the D1 row limit. D1 stores their SHA-256 reference.
  Verification reads back the bytes before comparing the original row.
  JSON exports and saved backups include the original image, not its pointer.
  These objects are library data, separate from the replaceable backup.
  Do not point the command at a replica or existing application bucket.
* Both ends are read independently in primary-key order. Each digest includes
  the ordered column names/types, then newline-delimited JSON arrays, preserving
  NULL, integer digits, real values and the bytes of text and binary fields.
  A mismatch fails closed. No result rows are emitted by the CLI.

## Operational boundary

Use one writer, no traffic, no payment or background workers. **Do not run
the app's schema setup first.** The import initializes an empty destination.
Only after both passes, use the window's `auth` command to install
`edge/auth.sql` on an isolated candidate. Verification permits that exact
empty schema, not unrelated tables or new sign-ins. Test mailbox ownership
and library access on synthetic data before the live window.

A private import marker records the expected manifest and load phase. An
interrupted load after marker initialization can resume with the same snapshot.
A completed replay only reads. If initialization was interrupted before the
marker was populated, if the source changed, or if any check fails, quarantine
the destination; do not bind it or force an overwrite. Use a fresh authorized
destination for a new snapshot.

This is a point-in-time copy, not replication. Changes since the snapshot,
in-flight billing and jobs require separate reconciliation before any cutover.
Routing alone does not stop the Go service's scheduled jobs. Require proof
of a final source transaction boundary, drained writers, and a rollback drill
including writes after cutover. A DNS reversal after accepting new writes
would otherwise return learners to a stale library. Neither change nor stop
the permanent hosts as part of this procedure. Without these controls,
do not switch traffic.
