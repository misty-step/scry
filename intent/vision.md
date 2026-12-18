---
# Source: scry-ultimate-vision-audit-2026-12-09.
surface: https://scry.mistystep.io/
covers: [intent/overview.md, intent/stories, intent/invariants, intent/constraints, intent/knowledge-topology.md, DESIGN.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestIntent_VisionPillarsResolve'
---
# Scry's vision [VISION-1]

Status: Accepted North Star intent (2026-12-09 vision audit).

This file is the present-tense home for Scry's ultimate vision. It restores the North Star that was dropped from `docs/NORTH-STAR.md` (#537) and retired from supercortex (#179). It records which of the North Star's parts still stand after the owner ruling of 2026-12-08. Every pillar either links to the stories that realize it or is marked **Not yet**.

## Journey

<!-- Restore note: the audit draft titled this section "Thesis". Mirari requires every unit to have "## Journey" and "## Contracts", so the heading is renamed and the thesis text is kept verbatim. -->

**Thesis.** I tell Scry what I want to know. Scry gets it into my head and keeps it there, for the fewest minutes a day. It measures the gap between what I want to know and what I know now, and spends my next few minutes where they close the most of it. The unit of intent is the concept, not the card: cards are probes that Scry and my agents add, retire and reword.

## The learner’s work

**If a motivated learner must understand how Scry works to get a good result, Scry has failed.** The learner names a purpose, engages with the material, and steers when necessary. Scry carries that purpose across interruptions. It selects the sequence, checks the material, teaches the smallest missing distinction, returns to the original problem, and looks for independent use later. People and their agents can curate. Everyone gets a capable teacher without having to become a curator.

Keep the effort of remembering, predicting, explaining, applying and correcting an idea. Remove the work of picking a format, filing cards, interpreting a plan or deciding which teaching tool to open. Every visible step must teach, elicit evidence that changes what happens next, or protect meaningful control. Make consequential choices legible, especially help, stopping, money, privacy, recording and durable edits. The system can do its own bookkeeping.

Judge each change by replaying a real request during an unfinished session. Count administrative decisions before useful teaching, check the return path and inspect what the record claims. The long-term test is independent performance on a relevant new task after a delay, at equal learner time including navigation. For exact material the test is faithful reproduction. A fluent assisted repeat is weak evidence of durable learning.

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
| One honest mastery ladder: Queued · Learning · Mastering | [LEARN-2], [LADDER-1] | Live; MAP-1 reconciled by amendment A1 (ladder thresholds in [LEARN-2]) |
| Topics → Concepts → cards, with typed edges | knowledge-topology, [LEARN-4], [GRAPH-1], [GRAPH-2] | Partly live |
| Descend to a missing prerequisite, then return | [BRIDGE-1], [DESCEND-1] | Bridges live; descent Not yet |
| Visual understanding that earns its place | [LEARN-3], visual-learning-aids, [EARN-1]–[EARN-3] | Plates live; Earned Not yet |
| Mnemonics, audio and animation | [MNEMO-1] | Not yet (audio and video gated on [EARN-1]) |
| Agents are first-class curators and study partners | [AX-1]–[AX-6], [AX-7], [ATTRIB-1] | Partly live |
| Ambient capture from my day | [S106-2]–[S106-4], [CAPTURE-1], [CAPTURE-2] | Partly live |
| Ramp up a new domain | [RAMP-1] | Not yet (domains open, see [RAMP-1]) |
| Every interaction recorded as evidence | [LEDGER-1]–[LEDGER-3] | Not yet (ships first: only pillar with lead time) |
| Prediction proven before it acts | [PREDICT-1], [PREDICT-2] | Drifted: implicit credit acts today |
| Hands-free walking study | [AGENT-BATCH], [WALK-1] | Partly live; ruled: model-graded spoken answers (`gemini-decision-1`, frontier escalation on abstention), steering-only gestures, no self-grading (see [WALK-1]) |
| Word-perfect recitation of fixed texts | exact-text rules, [RECITE-1] | Partly live; fading cues Not yet |
| Feedback straight into the factory | [FB-1] | Live |

## Contracts

- **[VISION-1] One vision home.** `intent/vision.md` is the only place Scry's long-range direction is written down. Each pillar row names story IDs that exist in `intent/` or says **Not yet**. A check fails when a cited ID has no story, or when a story ID is cited by no pillar and is not listed as housekeeping.

## A first test of independent use [VISION-1]

A learner can try one short public problem from Topics, predict what changes and see the reason. A fresh situation calling for that same distinction becomes available after three days. Study and Topics can offer it quietly on return. Preserve the learner's place, never reveal the answer before the attempt and let them leave. An optional comparison assigns a prediction or worked example before the same later task. Keep each first attempt, version, assignment and timing private and exportable. Separate late, missed and assisted work from first independent attempts. Never use this pilot for recall grades, scheduling, mastery, notifications or library edits. A useful outcome is better independent application for the same learner time. See the [experiment design](../design/research/2026-12-18-speedrun-marble.md).

During an ordinary review a learner can also keep a follow-up question for another day, with a path back to its source. It takes an explicit choice to save it or turn it into study material. Let curiosity travel across subjects without adding work to the review queue.

In Atlas a learner can follow a connection already recorded between two topics. Use one existing related concept as a route into another active topic. Keep prerequisites and mastery separate. Returning must restore the original selection.
