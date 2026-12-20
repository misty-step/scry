# Rehearse a Scry snapshot import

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
node --test migration/migrate.test.mts
migration/replay.sh "$(mktemp -d)"
```

The tests use an isolated, ephemeral Wrangler D1 database. The replay script
first runs a deliberately counts-only verifier in a disposable copy. It must
miss a scope change and fail the test. The original implementation must detect
that same change. The script writes the two JSON summaries and a checksum
manifest for the synthetic fixture. To rehearse the CLI with a closed test
snapshot and private local D1 state:

```sh
umask 077
work=$(mktemp -d)
node migration/cli.mts "$SNAPSHOT" --local "$work/d1" > "$work/first.json"
node migration/cli.mts "$SNAPSHOT" --local "$work/d1" > "$work/second.json"
jq -e '.status == "verified" and .replay and .source == .destination' "$work/second.json"
```

This does not use or modify the app's development database. The equivalent
remote selector is `--remote D1_UUID` and requires explicit authorization
for data transfer, a dedicated **empty and unbound** database named
`scry-import-*`, and scoped `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
in the environment. No resources are created by the CLI. Local success does not
prove remote limits, permissions or production data parity.

## What is compared

The import requires the current store's table shape. `schema.sql` is generated
from an empty store by `go run generate.go > schema.sql` in this directory.
Review schema changes before accepting a new snapshot. The source supplies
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
  Push subscriptions must be empty at the destination. App tables retain
  binary fields; this is not an R2 object migration.
* Both ends are read independently in primary-key order. Each digest includes
  the ordered column names/types, then newline-delimited JSON arrays, preserving
  NULL, integer digits, real values and the bytes of text and binary fields.
  A mismatch fails closed. No result rows are emitted by the CLI.

## Operational boundary

Use one writer, no traffic, no payment or background workers. **Do not run
the app's schema setup first.** The import initializes an empty destination.
Only after both passes, apply the separate `edge/auth.sql` on an isolated
candidate and test mailbox ownership and library access. The importer refuses
unrelated tables, including the later sign-in schema. This is intentional;
it cannot overwrite an active instance.

A private import marker records the expected manifest and load phase. An
interrupted load after marker initialization can resume with the same snapshot.
A completed replay only reads. If initialization was interrupted before the
marker was populated, if the source changed, or if any check fails, quarantine
the destination; do not bind it or force an overwrite. Use a fresh authorized
destination for a new snapshot.

This is a point-in-time copy, not replication. Changes since the snapshot,
in-flight billing and jobs require separate reconciliation before any cutover.
Keep production unchanged pending owner approval. Do not treat this rehearsal
as proof of zero downtime or authorization to switch traffic.
