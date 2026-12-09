---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/study
covers: [internal/app, internal/web, intent/overview.md, intent/knowledge-topology.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_BRIDGE|TestStory_DESCEND'
---
# Descend to what's missing, then come back [BRIDGE-1] [DESCEND-1]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge. **Owner usability bar:** in 2026-09 Phaedrus rejected an earlier "foundations experience" as "bad, awkward, and clunky". Any descent flow needs his hands-on approval, not just passing tests.

## Journey

I keep missing a card because something underneath it is missing. From the Learn stage or the review, one quiet link takes me to that prerequisite's own Learn stage. When I finish it, I'm back at the original card exactly where I left it.

## Contracts

- **[BRIDGE-1] Strugglometer, with an ID.** The existing bridge-card story in `overview.md` (3+ lapses, or the latest two graded answers Incorrect → drafted prerequisite bridges, with the parent held until the bridges are mastered) gets this stable ID. Bridges can be drafted, accepted and released through the agent API under the same hold rules as the browser.
- **[DESCEND-1] Descend and return.** When a card has a prerequisite edge whose concept is below Learning level 2, its Learn stage offers **Learn the foundation first**. That opens the prerequisite's Learn stage in place, at most two levels deep. Finishing it returns to the original card at the same step. Nothing changes FSRS except recalls.
