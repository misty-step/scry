---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/
covers: [intent/overview.md, intent/stories, intent/invariants, intent/constraints, intent/knowledge-topology.md, DESIGN.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestIntent_VisionPillarsResolve'
---
# Scry's vision [VISION-1]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge (MIS-1215: a contract merge is a human gate).

This file is the present-tense home for Scry's ultimate vision. It restores the North Star that was dropped from `docs/NORTH-STAR.md` (#537) and retired from supercortex (#179). It records which of the North Star's parts still stand after the owner ruling of 2026-12-08. Every pillar either links to the stories that realize it or is marked **Not yet**.

## Journey

<!-- Restore note: the audit draft titled this section "Thesis". Mirari requires every unit to have "## Journey" and "## Contracts", so the heading is renamed and the thesis text is kept verbatim. -->

**Thesis.** I tell Scry what I want to know. Scry gets it into my head and keeps it there, for the fewest minutes a day. It measures the gap between what I want to know and what I know now, and spends my next few minutes where they close the most of it. The unit of intent is the concept, not the card: cards are probes that Scry and my agents add, retire and reword.

## What never changes

- I never grade myself, and a prediction is never a verdict ([no-self-grading], [semantic-concept-grading]).
- Facts, not scores: Scry reports what it has stored and how sure it is, in words. There are no streaks, points, badges, sharing, classrooms, public decks or celebration. *The 2026-12-08 ruling permits one honest 0–5 mastery ladder* ([LEARN-2]). It is shown as bars and a state word, and it is never a figure to raise.
- Five minutes: Study opens on a card and a session fits about five minutes ([S111-1], [SCHED-1]).
- My library is private, exportable and gone when deleted ([private-and-recoverable-data]).
- Prices cover costs plus a small margin, and nothing expensive runs unasked ([paid-allowance-and-provider-modes], D-187).

## Pillars

| Pillar | Realized by | State |
|---|---|---|
| Learn before quiz: the Socratic, one-thing-at-a-time tutor | [LEARN-1] | Live |
| One honest mastery ladder: Queued · Learning · Mastering | [LEARN-2], [LADDER-1] | Live; MAP-1 reconciled by amendment A1 (ladder thresholds owner to confirm) |
| Topics → Concepts → cards, with typed edges | knowledge-topology, [LEARN-4], [GRAPH-1], [GRAPH-2] | Partly live |
| Descend to a missing prerequisite, then return | [BRIDGE-1], [DESCEND-1] | Bridges live; descent Not yet |
| Visual understanding that earns its place | [LEARN-3], visual-learning-aids, [EARN-1]–[EARN-3] | Plates live; Earned Not yet |
| Mnemonics, audio and animation | [MNEMO-1] | Not yet (audio and video gated on [EARN-1]) |
| Agents are first-class curators and study partners | [AX-1]–[AX-6], [AX-7], [ATTRIB-1] | Partly live |
| Ambient capture from my day | [S106-2]–[S106-4], [CAPTURE-1], [CAPTURE-2] | Partly live |
| Ramp up a new domain | [RAMP-1] | Not yet (owner to confirm) |
| Every interaction recorded as evidence | [LEDGER-1]–[LEDGER-3] | Not yet (ships first: only pillar with lead time) |
| Prediction proven before it acts | [PREDICT-1], [PREDICT-2] | Drifted: implicit credit acts today |
| Hands-free walking study | [AGENT-BATCH], [WALK-1] | Partly live; **Owner Decision Needed** on self-grading gestures (see [WALK-1]) |
| Word-perfect recitation of fixed texts | exact-text rules, [RECITE-1] | Partly live (owner to confirm fading cues) |
| Feedback straight into the factory | [FB-1] | Live |

## Contracts

- **[VISION-1] One vision home.** `intent/vision.md` is the only place Scry's long-range direction is written down. Each pillar row names story IDs that exist in `intent/` or says **Not yet**. A check fails when a cited ID has no story, or when a story ID is cited by no pillar and is not listed as housekeeping.
