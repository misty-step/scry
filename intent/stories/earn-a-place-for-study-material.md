---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/study
covers: [internal/app, internal/web, internal/ai, evals, intent/stories/visual-learning-aids.md, intent/stories/learn-one-thing-at-a-time.md]
checks:
  - test: go test -count=1 ./internal/app -run 'TestEarned' && go test -count=1 ./evals/... -run 'TestPlateGrounding' && node scripts/verify-live.mjs --learn-plate
---
# Material earns its place [EARN-1] [EARN-2] [EARN-3]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge.

Source: North Star, "Earned. Each kind of material must show, from the ledger, that people who open it do better on the next review. A kind that does not is removed."

## Journey

I keep missing a card because I never understood the idea. Scry offers a plate, a worked example or a reference, and it learns whether they actually help me on the next review. Kinds that don't help stop being offered. Every generated diagram I see says only what the card and its sources say.

## Contracts

- **[EARN-1] Earned, from the ledger.** For cards with a repeated miss, each material kind (plate, worked example, reference, Why?, mnemonic) is offered on a random half of eligible cards. A report shows the next-review Correct rate for opened vs never-offered. A kind that shows no gain after 200 offers is retired from automatic offers, and it stays available on request. No new kind (audio, animation) ships before text and SVG kinds have shown a gain.
- **[EARN-2] Grounded visuals.** A blind evaluation over sampled generated plates (Nano Banana 3) shows that ≥ 95% make no claim absent from the card, its concept summary and its sources. They also carry no spelling errors in labels and leak no answer on a quiz front. A failing plate is hidden and regenerated within the D-187 cap.
- **[EARN-3] Live plate proof.** On production, a Learn stage for an uncurated concept renders a generated plate from the same origin within 5 s p95 in its reserved 4:3 frame (CLS 0). Otherwise the plate's column closes without blocking the lesson. The settled cost is recorded. (As of 2026-12-09 no live plate has ever been generated: the build's key was rejected with a 401.)
