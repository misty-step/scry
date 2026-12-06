---
surface: https://scry.mistystep.io/
covers: [internal/web, cmd/scry, scripts/verify-ux-review.mjs]
checks:
  - test: make build >/dev/null && DISPLAY=${DISPLAY:-:0} RECORD=0 node scripts/verify-ux-review.mjs bin/scry "$(mktemp -d)" desktop-light,desktop-dark,phone-light,phone-dark
---
# Every screen fits a desktop and a phone

## Journey

Move from sign-in through Study, review and Done, then open Library, the Map, Create, Settings and Billing at both viewport sizes in each theme.

## Contracts

Every screen fits at 1440×900 and at 390×844, in light and in dark, with 0 px of sideways scrolling. Moving through sign-in, Study, the review, Done, the Library, a card, the Knowledge Map, Create, Settings and Billing raises no console errors, no Content Security Policy violations and no unexpected HTTP errors. A real headed Chrome measures this against the real binary.

The signed-in top bar keeps the mark at the left and centers four icon-only destinations. Study, Library, Create and Settings each have an accessible name and a dark hover and focus tooltip. The current destination shows a 4 px signal dot. Billing opens through Settings.
