# Scry — Night Shift Hardening, Live Hero Recall Card & Conversion Craft

## Why
Independent first-time user walkthroughs of `https://scry.mistystep.io` praised the hero's taste, dark-mode parity, and mobile fold, but flagged one major conversion wall and four sharp UX bugs: visitors cannot try a single recall card without hitting an email wall, the passkey error appears 203px below the artwork instead of beside the button, `/signup` reads like a login screen, dead URLs silently return HTTP 200 `/signin`, and several polish details leak rough edges.

## Pure User Outcomes
1. **Playable recall card right in the hero (no account):**
   - A first-time visitor immediately experiences Scry's core loop on the landing page — one atomic concept question, answer input, real verdict + concise 1-line rationale, and next review interval (e.g. "next review in 3 days") — with crisp, purposeful flip/transition motion.
   - Move the core explanation out of a collapsed below-the-fold accordion into immediate visual proof. Keep the hero concise and uncluttered on both `1440×900` and `390×844`.
2. **Inline, honest passkey errors:**
   - When a visitor attempts passkey sign-in with no passkey on the device, display the message directly underneath the button: `"No passkey found. Use an email link."` Never show `"Auth cancelled"` beneath the illustration column.
3. **Unmistakable free-trial signup (`/signup`):**
   - Label the primary action `"Start my free trial"`, clearly repeat `"7 days free · no card needed"`, explain that entering an email creates an account, and move passkey sign-in onto `/signin` so brand-new visitors aren't offered a credential they don't yet have.
   - Ensure the Scry mark on `/signup` reads cleanly as Scry rather than a generic blue book icon.
4. **Real 404 page:**
   - Unknown paths (`/nope-404`, `/demo`, `/study`, etc.) return a true HTTP `404` status with a calm branded recovery page and clear link home — never HTTP `200` disguised as `/signin`.
5. **Visual craft & polish:**
   - Eliminate the black-to-blue first-frame art flash on `/signup`.
   - Align mobile CTA side gutters (`23px`) with the content column below it (`390×844`).
   - Make raw MIT `LICENSE` text readable and wrapped cleanly on `390px` mobile screens (zero `980px` horizontal shrink).
   - Standardize `"Scry"` casing across `/privacy` and legal pages, and ensure inline legal links (including `"Back to Scry"`) meet comfortable `≥44px` tap height on mobile.
   - Spend motion budget on meaningful card feedback rather than idle infinite orbital loops; preserve cobalt-ink on warm paper (`#F7F3EA`) Light and deep ink (`#0E1115`) Dark parity honoring OS `prefers-color-scheme`.
6. **Honest `v0` SemVer & release hygiene:**
   - Maintain honest `v0` pre-1.0 versioning posture (do not claim `v1+` readiness before verified PMF) and eliminate unused font preload warnings during navigation.

## Done Means Seen
Verified independently in a fresh browser across `1440×900` and `390×844` in both OS Light and Dark themes: zero horizontal overflow, zero console/page errors, playable hero recall card without login, true HTTP 404 on unknown routes, inline passkey error placement, and clear free-trial `/signup` flow.
