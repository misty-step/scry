---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/study
covers: [internal/ai, internal/app, internal/web, intent/overview.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_MNEMO'
---
# Mnemonics and longer explainers [MNEMO-1] [MNEMO-2]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge. Audio and video stay under **Not now** until [EARN-1] shows a gain for text and SVG.

## Journey

After answering a card I keep missing, I can ask for a mnemonic or a longer explanation than Why?. It appears after the answer, never before. It is grounded in the card and kept with it, so I see the same one next time.

## Contracts

- **[MNEMO-1] Mnemonic on request.** After a graded answer, **Make a mnemonic** asks the explanation model for one short, grounded memory hook (in words). It is stored with the card and shown only after an answer, never on a waiting card. It is charged once and reused. The learner or an agent can edit or remove it.
- **[MNEMO-2] Distilled explainer.** A concept can carry one stored explainer longer than Why? (≤ 250 words, one worked example). It is drafted on request, grounded in the concept's cards and sources, and offered under [EARN-1].
- Audio mnemonics and short 3Blue1Brown-style animations remain **Not now**. The Not now line in `overview.md` names [EARN-1] as their gate.
