---
surface: https://scry.mistystep.io/
covers: [internal/web, cmd/scry, scripts/verify-ux-review.mjs]
checks:
  - test: make build >/dev/null && DISPLAY=${DISPLAY:-:0} RECORD=0 node scripts/verify-ux-review.mjs bin/scry "$(mktemp -d)" desktop-light,desktop-dark,phone-light,phone-dark
---
# Every screen fits a desktop and a phone

## Journey

Move from sign-in through Study, review and Done, then open Topics, a concept's page, Create, Settings and Billing at both viewport sizes in each theme.

## Contracts

Every screen fits at 1440×900 and at 390×844, in light and in dark, with 0 px of sideways scrolling. Moving through sign-in, Study, the review, Done, Topics, a concept's page with its one-hop neighborhood, a card, Create, Settings and Billing raises no console errors, no Content Security Policy violations and no unexpected HTTP errors. A real headed Chrome measures this against the real binary.

The signed-in top bar keeps the mark at the left and centers two icon-only destinations, Study and Topics ([LEARN-4]). Each has an accessible name and a dark hover and focus tooltip. The current destination shows a 4 px signal dot. Create sits in the Topics header and Settings in the footer. Billing opens through Settings.

The complete [design contract](../../DESIGN.md) governs CSS tokens, type, icons, color and contrast, spacing, brand, motion, component layout, interaction and error states. The signed-in architectural footer has Study, Library, Account and Colophon columns above the wordmark, with a two-by-two grid on phones. Colophon links directly to the repository’s DESIGN.md. Sign out remains visible, focusable and clickable at the footer, clear of the fixed Feedback control. Keyboard and touch navigation preserve all primary destinations and respect safe-area insets and reduced motion.
