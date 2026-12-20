# Restore Dec 18 Cobalt Globe Landing Hero & Engraved FAQ Footer

## Why
Before the Cloudflare Workers cutover (`edge/`), live `https://scry.mistystep.io` served the redesigned Cobalt Globe landing page from unmerged branch `codex/scry-study` (HEAD `edc77c7a`, verified live on 2026-12-19). Cutting over from `master` silently regressed `/` back to the retired Nov 26 Ozymandias specimen and pixelated blue `field.js` canvas dots.

## User Story
As a newcomer visiting `https://scry.mistystep.io` on desktop or phone in Light or Dark mode:
1. Above the fold is the restored full-bleed Cobalt Globe hero (matching `codex/scry-study@edc77c7a` visually and editorially):
   - Serif `Scry` wordmark with the fanned deck mark, clean `Sign in` pill, and working appearance toggle.
   - Engraved hand-holding-crystal-globe plate (`globe`) paired with crisp display serif `Remember everything.`, copy `"Tell Scry what you want to learn. It builds short lessons and asks you questions just as the answers start to fade."`, cream pill CTA `Start the 7-day trial ->`, and plain terms line (`7 days free · no card needed · $5/month after`).
2. Below the hero sits the warm Umber Gable editorial band: large cobalt serif `Scry` / `By Misty Step` beside clean expandable FAQ disclosures (`What can I learn?`, `How does practice work?`, `What happens after 7 days?`) anchored by the subtle engraved mountain landscape frieze along the bottom, plus clean links to `/privacy`, `/terms`, and `/LICENSE`.
3. Clicking the appearance toggle from an OS-light default **visibly switches to Dark on the very first click** (no dead `system -> light` no-op click), and both Light and Dark themes pass WCAG AA contrast across the hero, FAQ band, and footer while still defaulting to OS `prefers-color-scheme` and reacting live to OS changes.

## Scope & Subtraction
- Port ONLY the public landing hero, FAQ/footer surface, required artwork assets, and 1-click theme toggle fix onto the live Cloudflare Worker (`edge/`) on `master`.
- Do **not** pull in the other ~95 commits of Atlas, transfer trials, or storyboard from `codex/scry-study` in this slice (those will be audited separately).
- Delete the retired Nov 26 Ozymandias specimen markup and `field.js` canvas dots from `edge/` so zero dead landing assets remain.
- Preserve Better Auth sign-in/sign-up, `/api/health`, Socratic Explain-Back, placement diagnostics, D1/R2 bindings, CSP headers, and zero third-party trackers.

## Verification
- Independent blind review inspects desktop (`1440x900`) and mobile (`390x844`) screenshots in both Light and Dark modes, explicitly comparing the restored `/` hero and FAQ footer against `codex/scry-study@edc77c7a` (zero Ozymandias specimen, zero `field.js` dots, crisp WCAG AA contrast in Dark and Light).
- Verified recording proves 1-click OS-light -> Dark toggle transition with zero layout shift, smooth FAQ disclosure open/close, and working `Start the 7-day trial` + `Sign in` navigation.
- Release live to `https://scry.mistystep.io` with bumped semver tag and live `/api/health` verification.
