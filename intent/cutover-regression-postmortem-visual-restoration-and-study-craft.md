# Cloudflare Cutover Regression Postmortem, Visual Restoration, Study Craft & SKILL.md

Scry regressed visibly after the Cloudflare Workers cutover (see `intent/production-cloudflare-cutover.md`). Diagnose the exact root cause first, restore and elevate Scry's craft across every surface, verify Better Auth and ingestion hooks, and add a canonical root `SKILL.md`.

## Mandatory First Step: Forensic Cutover Postmortem
- Run a thorough `git log` / diff comparing **pre-Cloudflare-cutover Scry** against the **current live Cloudflare Worker version** on `master`.
- Document **exactly** how `/study`, Starter Sets, visual hierarchy, spacing, component design, loading states, and the footer regressed — including which assets, stylesheets, layouts, routes, or Worker bindings dropped or diverged — **AND** explain honestly why prior blind verification missed it.
- Save a concise, evidence-backed **postmortem proof artifact** with concrete commit/diff citations and before/after visual comparison.

## Outcomes

1. **Full Visual & Functional Restoration + Craft Elevation**
   - Restore and elevate `/study`, **Starter Sets**, visual hierarchy, spacing, typography, and component craft across desktop (`1280px+`) and mobile (`390px`).
   - Add crisp, intentional **loading states** (smooth skeletons and subtle motion, zero jarring empty flashes or layout jumps).
   - Follow **expressive Manaburn adherence** (NO flat-beige slop — visual-first craft with rich depth, clear focal hierarchy, and live OS `prefers-color-scheme` support across both **Light and Dark** themes).
   - Ship a **signature animated footer** including clean ToS, Privacy, and Contact (`hello@mistystep.io`) links.

2. **Better Auth Parity & Low-Friction Ingestion Hooks**
   - Verify Better Auth sign-in/session persistence/sign-out works cleanly on Cloudflare Workers with zero regressions or leaked secrets.
   - Audit existing Readwise sync intents (`intent/readwise-highlight-sync.md`, `intent/readwise-reader-v3-document-sync.md`) and current implementation; cleanly inspect and wire low-friction **X bookmark / Readwise → daily card ingestion hooks** (graceful disconnected/empty states, honest status feedback, no fake data or brittle scraping).

3. **Canonical Root `SKILL.md`**
   - Create a concise, accurate root `SKILL.md` documenting Scry's Cloudflare Workers architecture, Manaburn visual craft invariants, `/study` + ingestion contract, auth/telemetry boundaries, and the strengthened visual verification checklist that prevents another silent cutover regression.

## Verification & Done Criteria
- Deliver the forensic postmortem proof artifact **before** claiming restoration complete.
- Visually inspect live/preview rendered pages for landing, `/study` (loading + populated + empty), Starter Sets, ingestion setup, and footer across desktop (`1280px+`) and phone (`390px`) in **both Light and Dark themes** — verifying zero flat-beige regression, zero missing CSS/assets, and zero unstyled flashes.
- Require an independent blind reviewer with fresh context and zero builder context (explicitly comparing against pre-cutover expectations and checking real rendered screenshots, not just HTTP 200s!).
- Ship cleanly from `master` and verify live production routes and telemetry.
