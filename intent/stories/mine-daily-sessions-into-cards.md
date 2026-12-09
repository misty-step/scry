---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/api/v1
covers: [internal/web/api.go, internal/store, intent/knowledge-topology.md, intent/stories/create-and-transfer-decks.md, mirari.yaml]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_CAPTURE' && go test -count=1 ./internal/store -run 'TestFindBeforeCreate'
---
# What I meet during the day lands in Scry [CAPTURE-1] [CAPTURE-2] [CAPTURE-3]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge.

## Journey

I read, talk with my agents and work. Without opening Scry, the few things worth remembering show up as Queued concepts the next morning. Each one says where it came from, and none duplicates a card I already have.

## Contracts

- **[CAPTURE-1] Daily session mining.** A scheduled job, declared as a standing loop in `mirari.yaml`, proposes at most 10 cards a day from the learner's opted-in session transcripts and highlights through the agent API. Each card carries source provenance (source kind, title, link, excerpt). Cards are added directly and can be undone in one step; there is no approval queue (S106-4).
- **[CAPTURE-2] Find before create.** Before adding a card, Create, import and the API check the learner's library for the same recall target (model-judged, not keyword). They link to the existing concept instead of duplicating it and report "already in Scry".
- **[CAPTURE-3] Readwise provenance.** `knowledge-topology.md` defines the Readwise provenance contract that `create-and-transfer-decks.md` cites (book, author, highlight location, highlight text, import time), and export → import round-trips it.
