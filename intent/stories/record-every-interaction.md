---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/study
covers: [internal/store, internal/app, internal/web, cmd/scry, intent/invariants/private-and-recoverable-data.md]
checks:
  - test: go test -count=1 ./internal/store -run 'TestLedger' && go test -count=1 ./internal/app -run 'TestLedger' && go test -count=1 ./internal/web -run 'TestStory_LEDGER'
---
# Record every interaction [LEDGER-1] [LEDGER-2] [LEDGER-3]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge.

Source: the North Star's Pillar 1 ("This pillar ships first, because it is the only one with lead time"), and Phaedrus's "white whale", the Memory Engine (supercortex `projects/musings.md`).

## Journey

I study as usual. Nothing about Study changes on screen. Behind it, every answer, reveal, Teach me, tutor turn, Why?, plate opened, edit, snooze, delete and agent action is written down as an event with the time it happened and how long I took. When I export my library, my events come with it. When I delete a card or my account, its events go too.

## Contracts

- **[LEDGER-1] Append-only interaction ledger.** Every state-changing route, in the browser, the API, the CLI or MCP, writes exactly one event in the same transaction as its change. Each event records the actor (the learner, or the token by name), the card and concept, the kind, the verdict or effect, and a server timestamp. Events are never updated in place. Replaying a learner's events onto an empty library rebuilds every card, Learn run and FSRS state exactly.
- **[LEDGER-2] Response time is evidence.** For each answer Scry records server-measured latency from first paint of the waiting card to submit, adjusted for tab-hidden time, with typing and idle time kept apart. A 7 s wait records 7 s ± 1 s. Recording adds ≤ 5 ms p95 to the answer route. A correct answer after 2 s and one after 40 s are stored as different evidence.
- **[LEDGER-3] Private and portable.** Events are per-learner, included in the export, restored from backup, and deleted with their card or account. No event leaves the learner's store, and model prompts never receive another learner's events.
