---
proof: property
check: make build >/dev/null && DISPLAY=${DISPLAY:-:0} RECORD=0 node scripts/verify-ux-review.mjs bin/scry "$(mktemp -d)" desktop-light,desktop-dark,phone-light,phone-dark
covers: internal/web cmd/scry scripts/verify-ux-review.mjs
---
# Every screen fits a desktop and a phone

Every screen fits at 1440×900 and at 390×844, in light and in dark, with 0 px of sideways scrolling. Moving through sign-in, Study, the review, Done, the Library, a card, the Knowledge Map, Create, Settings and Billing raises no console errors, no Content Security Policy violations and no unexpected HTTP errors. A real headed Chrome measures this against the real binary.
