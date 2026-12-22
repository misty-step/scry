---
name: scry
description: Change or verify Scry’s Cloudflare Worker, study desk, starter catalog and private reading imports.
---

# Scry

A returning learner has a few minutes. Show **one question** and how to answer it.
A new learner needs a starting point, not scheduling terminology. Read AGENTS.md,
DESIGN.md and the relevant intent before changing either path.

## What runs

- Production is `scry-production` in **edge/**, not the Go server. Hono
  (`src/index.ts`) serves the shell (`src/page.ts`) and APIs. D1 owns users,
  Better Auth and study history; R2 holds private backups. Wrangler serves
  `public/` via ASSETS. Run `npm run assets` after a clean install: it copies
  shared fonts and CSS, Manaburn primitives/feedback and bundles passkeys.
  Go templates are **not** included; starter JSON is imported at build time.
- Use Node 24, `make build`, `npm --prefix scripts ci`, then in edge/
  `npm ci && npm run assets && npm run check && npm test`. Follow edge/README.md
  for a disposable local D1 and test inbox. Never seed production or reuse its keys.
- Match live /api/health to git history before release. Deploy only the reviewed
  master revision, with the production config and full RELEASE SHA. Check live
  version, bindings, assets and telemetry again. No DNS or old host changes.

## Non-negotiables

- Manaburn in cobalt ink: engraved globe, Atlas, owl, Delphi and its still orbit mark. Instrument
  Serif for the question, Plex for answers and counts. Keep controls touch-sized,
  focus visible, motion optional. System follows the OS live; resolve saved
  appearance before paint. Use real layout tracks for skeletons, never a false empty state.
- /study waits for /api/v1/due. Only a genuinely empty library opens Starter sets
  (/starter-sets; /shelf redirects). Distinguish caught up, blocked, failed and
  finished. Add by slug, resume the returned idea. Never expose the reference
  before recall or ask for self-grading. Only exact cards use word comparisons;
  conceptual answers require model judgment. Practice must not rewrite review history.
- Settings → Readwise is manual sync: v2 highlights, optionally v3 Reader New,
  Later and Archive (including saved X posts). Preserve per-user IDs, cursors,
  notes and schedules. Disconnect removes credentials, not cards. A pasted X
  excerpt is a new manual exact card via /api/v1/items, not a feed or a deduplicated
  sync. Show the completion first. Keep only the permalink; never fetch X.
- Use verified Better Auth sessions, same-origin writes and scoped bearer access.
  Cloudflare Email Sending delivers magic links. Keep tokens encrypted and never
  log keys, links, cookies, answers or imported text. Only approved counts and
  scrubbed errors go to PostHog/Sentry. PREVIEW=1 uses isolated fixtures and
  local receipts; production must reject test routes.

## Visual release gate

1. Capture the **served** revision, not just master. For cutover expectations see
   edc77c7a in this repo (layout.html, study.html, shelf.html). Compare the actual
   screen, not an HTTP 200 or the existence of app.css.
2. Run `node test/auth.mjs`, `node browser.mjs` and `node test/visual.mjs` in
   edge/ against the local preview. Use MistyStep-QA/1.0 in automated browsers.
   Inspect both widths (1280+, 390), both themes, cold slow loads, live theme
   changes, reduced motion, overflow, type, link targets and failed asset requests.
3. Walk landing → sign-in → empty Study → search/add → populated recall → reload →
   review. Check old bookmarks, Topics, disconnected/synced imports, footer and
   sign-out denial. Compare skeleton and final positions. Require a fresh blind
   reviewer to inspect real screenshots against that baseline before release.
