---
surface: cli:scry
covers: [deploy/host, internal/store, internal/web, cmd/scry]
checks:
  - test: go test ./internal/store ./internal/web -run "Test.*(Durability|Restore|MineAlone|TwoLearners|Export)"
---
# Recover durable private learner data

## Journey

Write reviews and cards, restore production backup data into disposable storage, and verify history and account isolation.

## Contracts

The deployable app is one Go service with keyboard-first server-rendered HTML and light enhancement. SQLite enables foreign keys, WAL and FULL synchronous commits before acknowledgment. Tests may reduce sync on disposable databases. Mutations use transactions, browser writes require CSRF protection, session cookies are HttpOnly and SameSite, and API tokens are stored as hashes. Owned operations scope every read and write to the learner. The first customer uses the same product rules as anyone else.

The host streams the live database’s WAL with Litestream to restricted encrypted off-host storage and maintains consistent snapshots. Restore runs in isolation first, verifies SQLite integrity, and starts the app to check login, library and scored history. Whole restore preserves damaged files and their WAL/SHM for recovery and stages the verified replacement before reopening. Same-lineage selective restore replaces only the chosen learner’s owned data in one transaction. Reconcile billing and credentials before reopening restored accounts. The [recovery runbook](../../README.md#durability-privacy-and-backup) gives commands.
