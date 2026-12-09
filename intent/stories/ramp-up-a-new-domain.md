---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/learn
covers: [internal/app, internal/ai, internal/web, intent/knowledge-topology.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_RAMP'
---
# Ramp up a new domain [RAMP-1] [RAMP-2]

Status: DRAFT from the 2026-12-09 vision audit. The evidence is thin (a walk prompt, a bookmark, a Math Academy spark). **Owner to confirm** the domains and whether this belongs in Scry or in an agent ("Ontology Gardener").

## Journey

I'm starting on a new field, say CNC machining. I tell Scry the domain. It drafts the minimum viable ontology of that field: the 20–40 concepts whose vocabulary unlocks the rest, ordered by prerequisite. I approve it in one step, and Study introduces them in order, Learn first.

## Contracts

- **[RAMP-1] Minimum viable ontology.** Given a domain name (and optional sources), Create drafts a topic of concepts with prerequisite edges. The edges form a DAG with no cycles, each concept has a one-line why-it-matters, and each has at least one atomic card. The learner approves or trims it in one step.
- **[RAMP-2] Prerequisite-ordered introduction.** Within a ramp-up topic, a concept is not introduced before its prerequisites reach Learning level ≥ 2, unless the learner focuses on it directly. Due reviews still come first ([SCHED-1]).
