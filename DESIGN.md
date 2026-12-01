# Scry: design

Scry is for someone who wants what matters to stay in their head, for about five minutes a day. It should feel like a precise, warm instrument: closer to Warp and Supermemory than to a book or a game. [PRODUCT.md](PRODUCT.md) owns what Scry does. This file owns how it looks and feels.

The Active Folio is the design contract, including Phaedrus’s 2026-11-29 rulings and the 2026-12-01 post-answer review ruling.

## Principles

- **Words first.** Every state is said in words. Color, highlight and strike back the words up and never carry the meaning alone.
- **One thing at a time.** Each screen has one job and one main action.
- **Calm, not ambiguous.** In review the verdict is unmistakable by weight and placement, not chrome.
- **Keyboard first, touch equal.** Navigation and study actions have dedicated keys. Everything else is reachable by Tab and Enter. Every action has a 44 px touch target.
- **Simple is not plain.** Type, spacing and line icons distinguish the primary task, learning content and metadata. Icons accompany words; instructional media earns space by serving the concept.
- **Never:** streaks, confetti, mascots, achievement badges, points, glows, violet gradients, gradient text, shadows under cards, filled or colored icon tiles, emoji as interface, stock imagery, eyebrow labels over every heading, or the Inter typeface. Copy is concrete: no "unlock", "elevate", "seamless" or "effortless".

## Type

| Role | Face | Use |
| --- | --- | --- |
| Text | Geist | Prompts, answers, reading, titles, buttons |
| Mono | Geist Mono | Labels, counts, keys, sources, due dates, verdict tags, the wordmark |

Both are SIL Open Font License faces, served from Scry itself. No third face. Hierarchy comes from size and weight.

| Step | Size / line height | Weight | Use |
| --- | --- | --- | --- |
| Judgment | 96–160 px / 1.0 (fluid; 72 px on phones) | 600 | The struck answer and the right answer on a miss in the landing Specimen |
| Display | 40–48 px / 1.1 (32 px on phones) | 500 | The current prompt, page titles |
| Title | 24 px / 1.25 | 500 | Idea titles, set titles |
| Answer | 22 px / 1.5 (18 px on phones) | 400 | The learner's answer as it is typed or dictated in Study |
| Body | 16–17 px / 1.55 | 400 | Reading, rows, the one-line why |
| Meta | 13 px / 1.4, mono | 400 | Labels, counts, sources, keys |
| Micro | 11 px / 1.4, mono, +0.04em | 400 | Keyboard hints only |

Answers the learner types or dictates are set in Text at Answer size in a multiline field (see Study session: the answer field), large enough to carry weight under the prompt and small enough to write several sentences or a paragraph in comfortably; the review then sets them as a readable, compact comparison at Body size. Mono labels are sentence case or short uppercase tags; never long uppercase sentences.

## Icons

One family of inline SVG line icons, drawn on a 24 px grid: `stroke="currentColor"`, stroke width 1.75, round caps and joins, no fill, `aria-hidden="true"`. They are served inline in the page (no icon font, no sprite request, no emoji) and rendered at 16 px in the navigation and inline labels, 18 px in buttons and verdicts, and 20 px on starter tiles. An icon takes the color of the text it sits beside and always has that text next to it, so it never carries meaning alone.

- **Navigation:** every destination has one: Study (a stack of cards), Library (books on a shelf), Create (a sparkle), Billing (a card), Settings (sliders).
- **Starter tiles:** each set has an icon for its subject in ink-muted beside its title (a radio mast for the NATO phonetic alphabet, layers for mental models, a ruler for kitchen numbers, a globe for geography, a beaker for chemistry, an atom for physics, a scroll for the Creeds, and so on). A tile stays a typographic hairline tile; the icon is a glyph on the title line, not a picture or a filled badge.
- **Subject header ([S131-1]):** every Study card's header shows its deck's subject icon at 16 px in ink beside the deck's name (see Study session: Subject header). A starter set uses its tile's icon (the radio mast for the NATO phonetic alphabet, layers for mental models, the ruler for kitchen numbers); a sub-idea uses the icon of the top-level deck it sits in; a deck the learner made in Create, imported or added through the API uses one neutral deck icon, a tag (a label with a punched hole), distinct from the Study icon's stack of cards and from every starter icon.
- **Counts:** an item count is a compact card-stack icon and the number in tabular figures ("26 cards").
- **Actions and verdicts:** Add (plus), Added (check), Start studying and Next card (arrow), Why (question mark), Edit card (pencil), Snooze (a crescent moon), Delete (a bin); Correct (check in a circle), Almost (a tilde in a circle), Incorrect (a cross in a circle).
- **Bridge cards:** Repeated miss and Build bridge cards (a bridge: a deck on two piers over an arch), Held by N bridges (a pause mark in a circle), Release hold (a play mark in a circle), Remove a drafted bridge (a cross). 16 px beside their words, in the words' color.
- **Schedule facts:** Next review (calendar), Interval (a span between two stops; stopwatch in the review strip), Stability (an anchor), Difficulty (a gauge), Reviews (a clock with a turning arrow). Outside the review strip, render these at 14 px in ink-muted beside their mono label; in the strip only the calendar and stopwatch appear.
- **How Scry works:** the landing page's four rows each have a 20 px icon beside the Title: a clock (the five-minute daily loop), a check in a circle (judged on understanding, and exact texts), layered books (starter sets, Markdown capture, imports), a lock (private, exports, API tokens).

## Color

Ink steps are the base ink at fixed opacity, so both modes keep the same hierarchy.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| page | `#FFFFFF` | `#12101A` | Page ground |
| raised | `#FFFFFF` | `#1A1522` | Panels, hovered rows |
| sunken | `#F4F4F6` | `#241E2F` | Fields, wells, the shelf hover |
| ink | `#0B1015` | `#FFFFFF` | Primary text |
| ink-body | ink at 75% | ink at 75% | Reading text |
| ink-muted | ink at 60% | ink at 60% | Labels, sources, receded items, upcoming items |
| ink-ghost | ink at 20% | ink at 22% | Control hairlines, disabled, the dot grid; never visible text |
| line | ink at 12% | ink at 16% | Hairlines and rules |
| accent | `#0562EF` | `#4D8DFF` | Signal Cobalt: the one main action, anything due, concept links, focus ring (the brand mark's top card uses its own fixed `#0562EF` / `#3B82F6`; see Brand mark) |
| right | `#1E7F4E` | `#5FD39A` | The "right" tag |
| close | `#EEF17C` fill, ink text | `#EEF17C` at 30% fill, ink text | Highlighter mark behind missing words in an exact text, and matched words in search; underline only for key or missing phrases in post-answer review |
| missed | `#C23B26` | `#FF7A66` | The strike through a wrong answer and the "missed" tag |

The accent appears at most once as a filled control per screen. Controls come in three weights: the one filled accent action, bordered secondary buttons (ink text, a ghost hairline that turns ink on hover), and quiet text links. Text inputs carry a 1 px `line` hairline border at rest (turning `ink` on focus) so field boundaries remain legible in both modes. Hover and focus are crisp, never soft: a fill or border change in 120 ms and a 2 px accent focus ring; a pressed button moves down 1 px (see Motion). The focus ring is for the keyboard only (`:focus-visible` after Tab or arrow navigation): a control Scry focuses by script after a tap, a click or typing in a field ("Next card" when a review opens) shows no ring, and no control ever wears two rings at once (a ring around an accent fill, or a ring beside a focus border). Without script the browser's own `:focus-visible` rule applies. Hover fills apply only on hover-capable pointers (`@media (hover: hover)`) so tapped controls never stick highlighted on touch devices. Mode follows the system setting, with a toggle in Settings. Contrast: every visible text, the upcoming items included, meets 4.5:1 in both modes; ghost opacity is never used for visible text.

## Shape, space and texture

- Surfaces are square (radius 0). Controls and fields are 4 px. Nothing is a pill.
- 1 px hairlines separate things; no shadows, no gradients, no blur.
- Spacing steps: 4, 8, 16, 24, 32, 48, 64, 96 px. Section padding is 56 px on desktop, 40 px on phones.
- Reading pages have a measure of at most 68 characters. Draft and study scrollback rows are exempt. The page frame is at most 1120 px.
- Only the waiting Study screen and the landing hero have texture: a faint 22 px dot grid (ink-ghost at 6–8%) with calibrated ruler ticks along the left and right edges; the hero adds a `sunken` drafting band in a 1 px `line` frame. On phones (760 px and below) the landing hero drops its side ruler ticks and side frame lines (see Landing: Phones, [S135-1]); the study session keeps its ticks. Never a gradient, glow or shadow; text on it meets 4.5:1 in both modes.

## Motion ([S113-2])

Every action and every state change moves, subtly. Each is one deliberate transition of 120–240 ms on a crisp ease-out (`cubic-bezier(0.2, 0, 0, 1)`), moving at most 8 px and never scaling text, controls or cards (underlines and strikes draw by clip). No springs, bounces, overshoot, parallax, staggered cascades or decorative loops. Motion backs up what the words already say: nothing waits on an animation (keys, input and focus act at once), and a new transition takes over from wherever the last one is. Only opacity, transform, color, border and a drawn stroke animate, plus the answer field's height, the Edit card drawer and the Study materials disclosure ([S139-2]).

| Moment | Motion |
| --- | --- |
| Hover (hover-capable pointers) | Fill or border change, 120 ms |
| Press | Moves down 1 px, 120 ms; back on release. The phone header stays still (see Phones) |
| Keyboard focus | The 2 px accent ring fades in, 120 ms |
| Answer field grows | Height eases to the new row, 120 ms, measured without collapsing the visible field, so it never flickers, shrinks mid-word or moves the prompt above |
| Checking | After 400 ms "checking" fades in (160 ms) and breathes between 60% and 100% opacity on a slow 1.6 s cycle; "still checking" cross-fades in place after 3 s |
| Verdict | The inline verdict, reason and comparison fade in with a 4 px rise (200 ms); the highlight, when present, draws once. The landing Specimen retains its drawn mark |
| Card advance | The review fades out (120 ms); the next card fades in with an 8 px rise (200 ms); focus moves at once. The subject header does not rise with it: it holds its place and only its content changes (next row) |
| Subject header ([S131-1]) | When the next card comes from a different deck, the header's icon and name cross-fade in place: the old ones fade out (120 ms) and the new ones fade in (160 ms), opacity only, ease-out, no rise, slide or scale. From the same deck they stay still. The count changes at once. Under reduced motion the new header simply appears |
| Destination switch | Same-origin navigation cross-fades the main content (view transition, 160 ms); the header and navigation stay still and the active underline draws in under the new label (160 ms) |
| Edit card | The drawer opens and closes in height and opacity (200 ms); "Saved" fades in (160 ms) |
| Study materials ([REV-2]) | The disclosure opens and closes in height and opacity (200 ms, ease-out), as the Edit card drawer; under reduced motion it opens and closes at once |
| Snooze, Delete | The card fades out with an 8 px move left (180 ms); the next card arrives as above with its one Meta line |
| Status lines | Fade in with a 4 px rise (160 ms) and out (120 ms); they never cover content or push the layout below |
| Error | The status line appears as above and the field or control it names nudges once, 4 px to the side and back (180 ms, never repeated) |
| Idea links | An idea's link lines draw in once when its page opens (240 ms) |
| Landing Specimen | Stages cross-fade (200 ms) every 3.5–4.5 s (see Landing) |

Only three things repeat: the landing Study Specimen (the one ambient demonstration), the checking pulse, and the two processing marks of the card and billing forms (a 14 px spinner and a 2 px progress line; see "Card and billing forms: processing"), which import shares.

**Reduced motion.** Under `prefers-reduced-motion: reduce` every transition becomes its final state or a plain opacity fade of at most 120 ms: nothing translates, scales, nudges, pulses, draws or loops (the strike shows already drawn, "checking" sits still, the Specimen rests on Judged, the spinner and progress line are still), and every state still says itself in words.

## Brand mark and wordmark ([S113-3], restored exactly in [S125-1])

Scry's mark is **L3-S3, the Fanned Scry Reveal · Cobalt Tilt**, exactly as Phaedrus approved it in Visual Lab 1: three solid portrait playing cards fanned up and to the right, the top one in Signal Cobalt tilted 10° clockwise to reveal its prompt bar, a quiet nod to scrying, turning up the top card of a deck. It pairs with the lowercase Geist Mono wordmark (`scry`, ink). It replaces both the earlier scrying-lens mark and the interim flat-outline deck of PR #515 on every surface; neither may ship anywhere.

**Canonical SVG (binding, verbatim).** This geometry is the mark. Every surface draws it from these numbers on a 32 × 32 grid, with no reinterpretation, redrawing, re-proportioning or rounding: three solid **portrait** cards, each `width="16" height="19" rx="2.5"` (taller than wide), stacked back to front, the top card rotated **10° clockwise** around (19, 14). Only the fills change between light and dark.

Light (`page` `#FFFFFF`):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">
  <rect x="5" y="10" width="16" height="19" rx="2.5" fill="#CBD5E1"/>
  <rect x="7" y="7.5" width="16" height="19" rx="2.5" fill="#1E293B"/>
  <g transform="rotate(10 19 14)">
    <rect x="11" y="3.5" width="16" height="19" rx="2.5" fill="#0562EF"/>
    <rect x="14.5" y="7" width="9" height="2" rx="1" fill="#FFFFFF" opacity="0.85"/>
  </g>
</svg>
```

Dark (`page` `#12101A`):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">
  <rect x="5" y="10" width="16" height="19" rx="2.5" fill="#334155"/>
  <rect x="7" y="7.5" width="16" height="19" rx="2.5" fill="#64748B"/>
  <g transform="rotate(10 19 14)">
    <rect x="11" y="3.5" width="16" height="19" rx="2.5" fill="#3B82F6"/>
    <rect x="14.5" y="7" width="9" height="2" rx="1" fill="#DBEAFE" opacity="0.85"/>
  </g>
</svg>
```

| Layer | Geometry | Light | Dark |
| --- | --- | --- | --- |
| Back card | `<rect x="5" y="10" width="16" height="19" rx="2.5"/>`, upright | `#CBD5E1` | `#334155` |
| Middle card | `<rect x="7" y="7.5" width="16" height="19" rx="2.5"/>`, upright | `#1E293B` | `#64748B` |
| Top card | `<rect x="11" y="3.5" width="16" height="19" rx="2.5"/>` inside `<g transform="rotate(10 19 14)">` | `#0562EF` | `#3B82F6` |
| Prompt bar | `<rect x="14.5" y="7" width="9" height="2" rx="1" opacity="0.85"/>` inside the same rotated group | `#FFFFFF` | `#DBEAFE` |

- **What must survive at every size.** Portrait cards (16 wide by 19 tall, never landscape), solid layered slabs (filled, never outlined or stroked), the back and middle cards upright and the cobalt top card tilted 10° clockwise with its prompt bar riding the tilt. The whole mark sits inside the 32 × 32 grid with nothing clipped. These fills are the mark's own fixed brand colors: they do not follow the theme tokens (the dark top card is `#3B82F6`, not the `accent` `#4D8DFF`), and only the light/dark pair switches.
- **Surfaces.** Each one uses the canonical SVG above, scaled whole:
  - **Header:** 24 px square in the top bar, 8 px before the `scry` wordmark and centred on it (in the 56 px signed-out header and the 48 px phone brand row alike), light or dark fills by the active mode.
  - **SVG favicon:** one `viewBox="0 0 32 32"` SVG carrying both fill sets, switched by `prefers-color-scheme`.
  - **PNG favicons, 16 px and 32 px:** rasterised from the canonical SVG and hinted for crispness: the upright cards' edges land on whole pixels, and the portrait proportion, the three solid layered slabs and the tilted cobalt top card with its lighter prompt bar all stay readable. Hinting may snap edges but never turns the cards landscape, outlines them, drops a card or straightens the tilt.
  - **App icons, 64, 180, 192 and 512 px:** the mark centred in a continuous-corner squircle with a safe-zone margin (the mark at 62.5% of the icon, 40 px on the 64 px icon, so it stays inside the maskable safe zone), on `#FFFFFF` with a 1 px `line` edge using the light fills, or on `#12101A` using the dark fills. The dark icon is the home-screen (`apple-touch-icon` at 180 px), manifest and maskable icon (192 and 512 px) and the social preview icon.
- **Rules.** The mark is a brand shape, not an interface icon: the rule against filled or colored icon tiles governs icons, and the Study icon (a stack of cards) stays a monochrome line glyph in its text color, so the two are never confused. The mark never animates, never sits on the accent and never appears without `scry` in the header. The squircle is the one rounded surface Scry ships, and only as the app icon.

## Key screens and states

### API discovery ([AX-4])

Browsers requesting HTML at `/api/v1` use the native plain-text `/llms.txt` view. OpenAPI stays native JSON. Agent Skills are discoverable from `/llms.txt` without site chrome or script ([AX-5]).

### Landing

A two-column desktop hero (`minmax(0, 1fr) minmax(0, 1.08fr)`, 48 px gap; one column at 760 px and below) on the drafting band:

- **Left:** Headline "Remember everything." ([S138-1]; Display, sentence case with its full stop, in the hero's existing 16ch headline measure, so it sets as two lines, "Remember" over "everything.", at 1440×900 and 390×844 and never breaks inside a word; the page `<title>` and `og:title` read "Remember everything · scry"), one plain lede naming active recall and spaced repetition, one filled accent action, "Start the 7-day trial", and the trial terms line. The hero has **no** second "Sign in" button ([S135-1]): "Sign in" lives once, in the header at the top right, on every width (on every signed-out page except `/signin`, which names itself in its heading). The trial terms line reads exactly "7 days free · no card needed · $5/month after" (Meta mono, ink-muted). Each of its three phrases ("7 days free", "no card needed", "$5/month after") is kept together (`white-space: nowrap` per phrase), and the line may break only at a " · " separator, balanced (`text-wrap: balance`), never leaving a single word alone on a line: it sits on one line at 1440×900 and at 390×844 (about 351 px of mono at 13 px inside the 358 px phone column), and on a narrower phone it breaks into two phrase-whole lines.
- **Right:** the **Study Specimen**: `raised` (`page` in light), 1 px `line` border, radius 0, padding 24–28 px (16 px on phones; see Landing on phones); pure type, hairlines and line icons. Mono step controls (`1 · Prompt`, `2 · Answer`, `3 · Judged`; 44 px tall, reached by Tab, current one underlined) pick a stage: *Prompt* (the subject header of [S131-1]: the 16 px layers icon and "Mental models" with "· Set 1", and "4 / 11" at the right, never a "Study ·" prefix; the prompt "Hanlon's razor"; the answer field); *Answer* (a typed answer settles in the field); *Judged* ("Your answer" beside "Correct answer", the "Correct" badge with its 16 px icon, the one-line why, the schedule). The server renders Judged, so without script and under reduced motion it is complete and still. With script it moves on every 3.5–4.5 s (200 ms ease-out cross-fade), pausing on hover, focus or a chosen step. Stages share one fixed-height grid cell, so nothing below shifts; the subject header is the same in all three stages and never moves.
- **Specimen schedule:** Next review "in 3 days", Interval "3 days", Stability "3.4 days", Difficulty "4.9 / 10" in a flush 2×2 grid (`repeat(2, minmax(0, 1fr))` at every width, no gap) of cells sharing 1 px `line` rules, padded 12–16 px on every side. Each cell: its 14 px icon and Meta label on one line (`white-space: nowrap`) over the value in ink, tabular figures, at least 12 px clear of every rule and border at 1440×900 and 390×844 in both modes. The post-answer review keeps its own table.

**Landing on phones ([S135-1]).** At 760 px and below the hero is one clean column with one frame:

- **Width and frames.** The page keeps its 16 px outer padding. The drafting band runs to both edges of the screen (it cancels the page's 16 px side padding), keeps its dot grid and its `sunken` wash, and has only top and bottom 1 px `line` rules: no side frame lines and no ruler ticks (`tick.svg` / `tick-major.svg` are not drawn on the hero at this width). Inside it the content is padded 24 px top, 32 px bottom and 16 px at the sides, so the headline, the action, the terms and the Study Specimen's border all sit exactly 16 px from the screen edges, aligned with the header and the rows below. The Specimen's own 1 px `line` border is the only box on the band: never a frame nested in a frame, and nothing scrolls sideways. At 390×844 the Specimen is 358 px wide with 16 px inside padding (4 px above the step controls, which are already 44 px tall), so its content column is 324 px.
- **One action.** "Start the 7-day trial" spans the column (full width, at least 48 px tall, its label centred), with the trial terms line 16 px under it. No second button sits beside or under it.
- **Specimen rhythm.** Inside the Specimen and each stage, parts are 12 px apart. In Judged the question recedes to Title size (24 px, ink-body), as it does in the real review; "Your answer" and "Correct answer" stack with 8 px between them, their text at Body size (16 px / 1.35), inside 12 px of padding between the rules; the badge sits over the one-line why (15 px / 1.35) with 6 px between them; the schedule cells keep 12 px of padding and stay clear of every rule.
- **Prompt and Answer look like the phone's own Study screen.** Each of the two stages shows, top to bottom: the prompt at 28 px; the answer field drawn as the real one is (`page` ground, 1 px `line` border, 4 px radius, padded 12 px 16 px, Answer type 18 px / 1.5), holding "Type your answer" in ink-muted after a 2 px accent caret in *Prompt*, and the typed answer in ink in *Answer*; a row with "Return to check" (Micro, ink-muted) at the left and, at the right, the round 44 px mic and a bordered 44 px "Check" (bordered, not filled, because the hero's trial action is the screen's one accent fill); and under a 1 px `line` rule with 12 px above it, one upcoming card in Meta mono ink-muted ("NATO alphabet: K", one line, an ellipsis if it is ever too long), as the phone's "coming up" shows one. The field takes the height the stage has left (at least 4 rows, 134 px; at 390×844 about 268 px), so its frame, not blank card, fills the space Judged needs. These drawn controls are a picture of Study: `aria-hidden="true"`, not focusable, and tapping them does nothing more than tapping the Specimen.
- **No void, no jump.** The three stages still share one grid cell, so the Specimen keeps one height in every stage and nothing below it moves while it steps. At 390×844, light and dark, no stage leaves a blank run taller than 24 px between two of its parts or under its last part (before this change Prompt left 362 px and Answer 320 px blank at the bottom of the card); the subject header does not move between stages.

Desktop is unchanged by [S135-1] apart from the single hero action and the new trial terms line.

Below the hero, four ruled rows (each with its icon) explain the daily ritual, AI judgment of understanding alongside word-for-word exact texts, the 30 starter sets, Markdown capture and deck imports, and private ownership (naming external scripts or tools rather than unexplained "agents"). Public pages end with a quiet hairline footer naming Misty Step and Scry's plain privacy commitment.

### Sign-up and trial

One centered column. Email and password, and the 7-day trial starts at once, with no card: the newcomer lands on the starter shelf (Study once the library has items). Both Clerk and local sign-up pages keep `"7-day trial · no card needed"` visible above the heading, and the landing page says `"7 days free · no card needed · $5/month after"` ([S135-1]; see Landing). Sign in is restraint: `/signin` renders no instructional prose above the form panel, only the one "Sign in" heading (`#auth-heading`); on `/signin` alone, Clerk's own `headerTitle` and `headerSubtitle` are hidden (sign-up keeps its heading, lede and Clerk's header). The email input sits wholly within the top 45% of the viewport at 1440×900 and 390×844, and the public footer stays. Embedded Clerk auth panels inherit Scry's light and dark tokens (`page` / `raised` surface, 1 px `line` border, 0 px card radius, 4 px controls, Geist face, 16 px inputs, zero drop shadows or gradients) so dark mode never flashes a bright white card. States: empty, typing, error in words under the field (for example `"That email already has an account."`).

During a no-card trial the top bar carries one quiet line after the wordmark, in micro mono text inside a hairline frame, never a banner or a color alarm: "Trial · 6 days left · Upgrade" ("last day" on the final day; "Trial ended · Add a card" after it), where only "Upgrade" (or "Add a card") is accent-colored, and the whole line links to the card step. It is not shown on bare pages (sign-up, sign-in, the card step) or once a card is on file.

**Opening while signed in ([S140-2]).** No automatic sign-in flash. PRODUCT.md [S140-2] owns when resolving and recovery appear and where they lead.
- **Resolving screen:** the page ground in the active mode, with the header's mark and `scry` exactly where they sit on every page. It has no navigation and no Sign in link. After 400 ms, one Meta mono word, "opening" (ink-muted, polite live region), appears under it. Nothing else shows: no heading, lede, form, Clerk panel, spinner or skeleton.
- **Arrival:** the destination's main content cross-fades in, as a destination switch does (160 ms; at once under reduced motion). The header does not move.
- **Recovery state:** One body line reads "Still opening." It replaces "opening" with a cross-fade if that word was visible. Under it sit a bordered secondary "Try again" button (44 px, never the accent) and a quiet "Sign in" text link. No error color, alarm or countdown.

The card step (/signup/card, or Billing's "Add a card") says in plain words, inside the trial: "Nothing is charged today: your trial still ends on <date>, when your card is first charged $5. Cancel any time before then in Billing." with the button "Add card · nothing charged today"; after the trial (or with under an hour left): "Your 7-day trial ended on <date>. Add a card to keep studying: $5 today, and then monthly." with "Start · $5 a month". States: card declined with the reason the processor gives, and the trial carries on unchanged.

### Starter shelf

Shown when the library is empty and reachable later from the library. Title "Pick a deck and start recalling in seconds." with one mono line under it ("30 starter sets · add one or more to begin"). Below, a hairline grid of typographic tiles: no pictures, no filled cards. Each tile holds the set's subject icon and title (Title) on one line, a mono item count with the card-stack icon ("26 cards"), one line of description and a bordered "+ Add" action.

Order: the first row is broad and instantly usable (NATO phonetic alphabet, Mental models, Kitchen numbers, World geography), then everyday knowledge and the core ideas of each subject. The Creeds and Passages worth keeping (word-for-word texts) close the shelf; they are never in the first row.

States: default; hover (sunken fill on hover-capable pointers); adding (the button reads "Adding…" and is disabled); added (accent hairline outline and the accent tag "Added" with a check). Adding is confirmed in place: the page does not reload and the scroll position does not move. After the first add a bar pinned to the bottom of the window appears (with bottom safe-area padding on phones), without scrolling the page: the count ("2 sets added · 50 cards") and the screen's one filled accent action, "Start studying". Without JavaScript the same form posts and the page returns to the tile that was added.

### Study session

The center of Scry. The session reads like scrollback:

- Answered items recede above the current one in ink-muted, one line each, with a mono verdict tag at the right edge ("correct", "almost", "incorrect").
- The current prompt sits in the middle at Display size, with the answer field under it (see below).
- Upcoming items sit below at Meta size in ink-muted, at most three (only while a card waits; the post-answer review hides both the answered rows and the upcoming list): secondary by their size, and still readable (4.5:1 or better in both modes; never ghost opacity).
- The subject header sits directly above the current prompt and names the card's deck, with the count at its right (see Subject header below).
- The left margin (`196 px` on desktop, aligned cleanly to the top of the active prompt/review flow rather than floating mid-height) says where the learner is, in mono: the Study icon and name with the purpose line "Recall what's due today", and in a focused session the focused line (see Interleaved session). It no longer carries the place or the count: those live only in the subject header, so nothing is said twice. The waiting screen fits comfortably inside a standard desktop viewport (`1440×900`) without unintended vertical scroll. The bottom right holds the key hints, with the answer instructions associated with the field for assistive technology: "Enter to check · Shift+Enter for new line · Space to start/stop speaking (empty answer)" on desktop, "Return to check" on phones (see Phones).

**Interleaved and focused sessions ([S111-1], [SCHED-1]).** Both use the review-first scheduler in PRODUCT.md. Every card has a deck subject header. Focused study adds a quiet “Focused · <topic>” line with a “Study all decks” link (in the rail on desktop; below the subject header on phones). Its topic follows spoiler-safe place rules; the interleaved session has no focused line.

**Subject header ([S131-1]).** While it waits, every Study card opens with one subject header row directly above the prompt, so a short prompt ("A", "72", "O(log n)") never leaves the learner guessing which deck it is from in an interleaved session. It is the card's own context, not an eyebrow label over a heading (see Principles), and it appears only on Study cards and the landing Specimen.

- **Left: icon and name.** The deck's 16 px subject icon (see Icons), 8 px before the deck's name: the starter set's or top-level idea's own title as written ("NATO phonetic alphabet", "Mental models", "Kitchen numbers"), in Text at Body size (17 px; 16 px on phones), weight 500, in ink, and the icon in ink with it, so both meet 4.5:1 in light and dark. After the name, on the same line and only when the place has one, the section in Meta mono ink-muted after a middle dot: the neutral "· Set 1" while the card waits, the real section ("· Letters A–I") once the answer is in. For example: `[radio mast] NATO phonetic alphabet · Set 1`.
- **Right: the count.** "4 / 11" in Meta mono, ink, tabular figures, `white-space: nowrap`, counted across every deck in the session, at least 16 px clear of the name and on the name's first line. Screen readers hear "Card 4 of 11".
- **Nothing else.** No "Study ·" prefix, no "Deck:" or "Subject:" label, no sentence about where the card comes from ("This card is from…"), no color per deck, and no fill, badge, pill or border around it: only the icon, the name (with its section) and the count.
- **Layout.** The row spans the prompt's column on the prompt's left edge, at least 24 px tall, 16 px above the prompt (12 px on phones). The icon is centred on the name's first line. A long name wraps within the row (`overflow-wrap: anywhere` for an unbroken one) and is never cut off with an ellipsis; the section keeps its words together and, when it does not fit beside the name (as on phones: "NATO phonetic alphabet" then "· Letters A–I" under it), moves whole to the next line, aligned with the name rather than the icon; the count stays on the first line and is never pushed out or wrapped. Nothing in it clips or scrolls sideways at 1440×900 or 390×844, light or dark. The icon is `aria-hidden="true"`; the name carries the meaning, and the answer field's description includes it, so a screen-reader user hears the deck with the field.
- **Spoiler-safe.** The name and section are exactly the spoiler-safe place of "No spoilers" (below), with its same checks. When the topic is dropped because it shares a word with an answer, the subject icon goes with it: the header shows the neutral deck icon with what is left ("Set 1", or "Current set") in the name's place and style. If nothing safe is left, only the count shows, at the right, and the row keeps its height so the prompt does not move.
- **In the review.** The subject header gives way to the real concept breadcrumb and session count (see Post-answer review). Saving **Edit card** with another idea updates the breadcrumb; advancing restores the next card's spoiler-safe subject header.

**The answer field ([S111-2]).** One auto-expanding multiline `<textarea>` (`name="answer"`, `rows="3"` in the markup and set to one row by script, labelled "Your answer" for screen readers), never a one-line `<input>`. It is set in Text at Answer size (22 px, 18 px on phones; never under 16 px, so phones do not zoom) with a line height of 1.5, at a reading measure: full column width up to `max-width: 64ch` (within 60–68ch). It sits in a subtle editorial frame: a 1 px `line` hairline border at the 4 px control radius on the `page` ground, padded 12 px 16 px, turning `ink` on focus (no ring beside the border; see Color), with the native caret in `accent` (`caret-color`) instead of a drawn caret. Words wrap naturally (`white-space: pre-wrap`, `overflow-wrap: anywhere`, so a long unbroken string or URL breaks rather than widening the field); `overflow-x: hidden` and `resize: none`, so nothing ever scrolls or clips sideways at 1440×900 or 390×844 in either mode. It grows row by row: on every input, paste, dictated insert, width change (resize, rotation) and page restore, script sets its height from its content (`scrollHeight` plus the border, measured without collapsing the visible field) and eases to it over 120 ms (instantly under reduced motion; see Motion), so each new row opens as the text reaches it and the prompt above never jumps. It stops growing at `max-height: 45vh` and then scrolls inside itself (`overflow-y: auto`), keeping the caret in view. Empty, it is one row tall with the placeholder "Type your answer" in ink-muted (4.5:1). Without script it shows three rows and Check submits it. Line breaks the learner types are kept: the review shows "Your answer" with them (`white-space: pre-wrap`, wrapping within its column), never widening the page.

**No spoilers.** While a card waits for its answer, the place (shown in the subject header) never shows an idea's own title. It shows the card's topic (the top-level set or idea) and a neutral set number: "NATO phonetic alphabet · Set 1". Every part of that line is checked against the answer to this card and to every card of the same idea: a topic that shares a word with one of them is dropped ("Set 1", or "Current set" when there is no set number), and a set number that happens to be an answer word ("Set 3" beside "3 teaspoons") gives way to the topic alone. If nothing safe is left, the line is empty and only the count shows (the subject header keeps its height). Once the answer is submitted, the review shows the real concept path ("NATO phonetic alphabet / Letters A–I"). Starter sets also name their sections neutrally ("Letters A–I", never "Alfa to India"). No cue on the screen quotes the answer still owed, however short the answer is ("Go" counts as much as a long line): a cue in the "coming up" list or the scrollback that does (the next line of an exact text quotes the line before it) is held back until the answer is in. An exact text whose own title holds the whole of the waiting line (a text called "Daffodils" whose first line is "Daffodils") is asked for under a neutral title: the label reads "Exact text · line 1", not "Exact text · Daffodils · line 1", and the prompt "Exact text: how does it begin?"; the same neutral title stands in wherever a cue of that text is listed. The review shows the real title again. A title that only shares words with a line stays, because it is the cue that says which text is meant. While a card waits, a card related to it ([S139-2]: same idea, a shared tag or a linked idea; never a line of an exact text) keeps its row in "coming up" and the scrollback, but under a question-free label, its number in the session ("Card 3"), in the same Meta type; its question is back once the answer is in.

States: typing; checking (no spinner: after 400 ms the tag under the field reads "checking" in mono with the slow checking pulse, and after 3 s "still checking", until grading finishes through the whole chain of [S113-1]: decisions models in order, then one fast LLM escalation when none is certain. The learner never sees which model judged; a second Enter does nothing while it checks, and the field keeps its text and height. A valid answer still resolves to Correct, Almost or Incorrect, and one submission counts as at most one judgment against the allowance); post-answer review (see below); couldn't check (only when grading cannot complete because no model in the chain or the escalation returns a usable verdict, or the request is interrupted before a review is recorded: the status line under the field says "Couldn't check that just now. Your answer is still here; press Enter to try again.", the field nudges once (see Motion), and the same card keeps the answer exactly as written, line breaks included, at its grown height with focus back in the field, even if the browser receives no response; Enter retries; if the review was already recorded but the response was lost, retrying opens that review without another charge or schedule update; it is never a bare error page); session end; empty library.

**Empty library.** Study with no cards is its own screen, never a silent redirect: "No cards to study yet." at Display size, one line ("Your library is empty. Add a starter set or create your own cards, then come back here to recall them."), and two actions: "Pick a starter set" (accent) and "Create cards with AI" (bordered).

### Voice answer

Space or the single round mic control starts listening. Words appear in the answer field after listening stops, set exactly like typed text: added after any text already typed (with one space between, or on the current line when it ends in a line break), with the caret after them, and the field re-measures its height at once so a long dictation grows it row by row up to its 45vh cap ([S111-2]). Transcription is requested once, not repeatedly while speaking. While listening, the answer field stays empty (or keeps any text already typed), its hairline gently swells, and a mono label reads "listening". States: listening, transcribing (after listening stops the label reads "transcribing" until the words settle in the field), heard (text settles; Enter checks), couldn't hear ("Didn't catch that. Try again or type it."; also for a recording stopped at once, too short to hold a word, or silent), microphone blocked (one line telling the learner how to allow it).

### Post-answer review — Calm Typographic Sheet

**Locked direction ([REV-1], [S139-1]).** Phaedrus approved Candidate 02 in Scry Review Screen Blind Design Arena Round 3 (`scry-review-design-arena-r3-2026-12-01`, 2026-12-01). Design for 390×844 first, then scale to 1440×900. “Every piece of UI must fight for its life; it must be delightful or useful and ideally both.” This ruling governs the post-answer screen, not the waiting card, landing Specimen, or Library.

**Paper and hierarchy.** The current card stands alone on flat `page` (#FFFFFF light / #12101A dark), with no study grid or ruler ticks in the review. On mobile there is no enclosing card, nested frame, heavy border or tinted panel; use the width for reading. At the top, show the real concept path as one quiet ink-muted Meta breadcrumb (“Parent / Concept”; the concept alone at the root), without repeating the deck heading. Keep the session count at the right and let the path wrap. The question is the only H1, in Display type, visibly larger and heavier than the breadcrumb. The document owns scrolling; no clipped text, line clamps, nested reading scroll or sideways overflow.

**Verdict and comparison.** Immediately below the H1 put the bold, unboxed inline verdict word (**Correct**, **Almost**, **Incorrect**) and one short sentence saying what matched or what was missing. Use the existing judgment and its reason, without another model call or revealing the rubric. One line when it fits; wrap on narrow screens rather than clip. For a blank attempt keep “No answer given.” and the skip reason; for exact texts keep the word diff and its difference count. No filled badges. A single 1 px `line` rule separates this verdict line from the labelled **Your answer** and **Correct answer** comparison. Stack the two in that order on mobile; use two balanced columns at 1440×900 with the labels aligned at the top. Mark only the missing or key conceptual phrase with a warm underline (#EEF17C light; the dark `close` treatment, #EEF17C at 30%, as an underline). If no specific phrase can be identified, leave it unmarked. Do not wash whole sentences or panels in color. Labels, verdict text and the word diff carry meaning without the color.

**Long content.** Use a self-contained compact question and direct answers. For longer prompts or answers, use a complete, fitting lead sentence; otherwise link explicitly to the intact text in the same document. Abbreviation, initial and decimal periods are not sentence ends: “Dr. Rivera compared the results. The groups differed.” may lead with the complete first sentence, never “Dr.”. Apply this to the question and both answers. Keep all full text and learner line breaks, with wrapping even for unbroken strings. Label secondary controls by destination (e.g. **Full answer**) and give each at least a 44×44 CSS px hit area, not just a small text link hitbox. Keep existing exact-text Again and full comparison available without displacing continuation.

**Schedule ([SCHED-1], [SCHED-2]).** Below the comparison, use one unbordered inline **Schedule details** disclosure trigger with two compact icon/text pairs: calendar for next review (e.g. “Next in 2d”), stopwatch for interval (e.g. “2d interval”). Both icons use the 24 px grid, 1.75 stroke, round caps and joins, no fill. Label the strip quietly with “Schedule details”; it opens the details in one tap or keyboard activation, exposes its expanded state and starts closed. Use a simple text list, never a tile grid: the localized next-review date, stability, difficulty, and review count with the existing verdict history. Show no invented data in an unavailable state.

- The next review is an event; its relative time counts from now (“Due now” once passed). The interval is the gap from the stored last scored review to the stored due instant, not from this practice attempt or from now. Keep the stored learner time zone (UTC fallback) for the date.
- Use the existing common elapsed-time rounding: minutes below half an hour, hours from 1 through 21 rounded hours, whole days from 22 rounded hours (21 h 30 min). A reopened review can read “Next in 6h” and “1d interval”; the interval has not changed.
- In active-set practice, put exactly one Meta line immediately below the strip, outside the disclosure: “Practice only. Your review schedule hasn't changed.” Keep it there when details open; it replaces any other practice schedule note and never shows the Study/Done override. Exact-text practice outside the active set still says that its schedule did not move.

**Reference ([AX-5]).** A quiet inline `scry#<id>` copy control (at least 44×44 CSS px) sits with the separate Meta provenance and timestamp, not in the primary dock. Copy feedback is announced without moving focus. The reference does not grant access.

**Thumb dock.** On phones a sticky bottom dock on the `page` ground keeps **Why**, **Study materials** and the sole filled action, **Next card →** (`ink` fill, `page` text), in reach from arrival. Use **Finish session** on the last card. On desktop keep these actions together in the first viewport. All targets are at least 44×44 CSS px, without overlap. Clear the bottom safe-area inset and reserve the dock's height, inset and 24 px in the scrolling document; content and keyboard focus must be able to scroll fully clear of the dock. Arriving on the review does not scroll the prompt offscreen. Enter or Space continues unless a field or another control has focus; those keep their normal keys.

**Disclosure drawers ([REV-2]).** Why and Study materials are quiet secondary dock controls with labelled, keyboard-accessible drawers in the same scroll, not nested scrolling panels. Both start closed on a new review. Opening or closing does not advance the card, hide the primary action, or lose focus; the controls expose their expanded state. Why is available for model-graded reviews only and uses the existing on-demand generation and durable cache. Keep “explaining”, cached text and retryable failure in the drawer, distinct from the inline reason. Study materials is omitted when empty. Review and card-page materials contain teaching resources only, never quiz links; concept pages still give materials priority ([MAP-1]). Preserve captions, accessible text equivalents and source links; video never autoplays. Media that reveals the answer is absent until grading; unsupported media falls back to a labelled resource link.

**Card management.** Edit card, Snooze and Delete stay secondary below the core. Editing keeps the learner in review and updates question, correct answer and concept without changing the recorded grade or schedule. The inline editor has labelled fields, saves in place, reports invalid fields and retains unsaved text on failure; without script, the form returns to the review. Snooze and Delete are also available while a card waits; success advances to the next card or Done with a quiet status. E edits, S snoozes, and focused controls keep their normal keys.

#### Headed acceptance — Calm Typographic Sheet

Run the real test-mode answer → review → advance flow at **390×844** (touch) and **1440×900** (keyboard and pointer), each in **light and dark**. Capture the arrival viewport and an interactive walkthrough, not only a static mockup.

- **Arrival:** With disclosures closed, check the breadcrumb above the single, dominant H1, bold verdict and reason immediately below, hairline, both labelled answers, the two schedule facts and all applicable dock actions in the first viewport. Try Correct, Almost, Incorrect, and blank and exact-text attempts. On mobile check the opaque paper token and no nested frames, and measure stacked comparison boxes; on desktop check the comparison starts on one row with balanced columns. Inspect the underline on the specific phrase, not its surrounding sentence or container.
- **Long answers and touch:** Submit a long miss beginning “Dr. Rivera compared the results.”, and exercise an imported prompt or canonical answer with an initial or decimal. Whole fitting sentences survive; otherwise a labelled link leads to intact text. Check the full comparison preserves line breaks and wraps an unbroken string, including at the bottom of the scroll. Measure every visible review target, including **Full answer** and copy, at 44×44 CSS px or larger. With a phone bottom inset, verify dock and focused controls clear it, no targets overlap, and page scroll width never exceeds viewport width, before and after expansion.
- **One action per tap or key:** Toggle the strip once to see Schedule details, verify its two glyphs and stored facts, then collapse it. Open and close Why and Study materials by touch or keyboard without advancing or covering continuation. Reopen Why to check cached reuse; confirm materials are absent before grading and contain no quiz links. Copy the reference and check the clipboard and announced feedback. Advance normally and finish the last card.
- **Practice and parity:** Take the active-set path in [SCHED-2]. Check the one exact practice note directly below the strip collapsed and expanded; no duplicate, override or schedule change. Verify the scored path still respects due-first continuation, the concept page still opens at materials from the map, and [AX-1] still exposes the same judgment, schedule and Why cache through the existing API. The browser layout does not alter queueing, practice, API auto-advance or retry behavior.

### Struggling cards and bridge cards

A card the learner keeps missing (3 or more lapses, or its latest two graded answers both Incorrect) gets one calm line, never an alarm: the 16 px bridge icon and "Repeated miss — scaffold prerequisite bridges?" in body text, inside a hairline panel (1 px `line`, radius 0, no fill, no shadow) with a bordered mono "Build bridge cards" button. It appears only once the answer is in: in the supplemental review below the core, on the card's own page under its title, and in deck rows as a Meta mono line under the question. While a card waits for its answer nothing hints at it. On the phone review, render this supplement as an unboxed line and action on paper. On other phone surfaces the panel runs 8 px into the page gutter, so it is at least 366 px wide at 390 px. Pressing Build reads "building" in mono and is disabled (no spinner); a page restored by Back gives the button back as it was.

**Preview.** "Build bridge cards" title, one plain line on what happens, then "Leads up to" and the card's question (never its answer) set off by a 2 px left `line` rule. Each drafted bridge is a hairline card ("Bridge 1" in Meta mono, a quiet "Remove" with a cross at the right, then Question and Correct answer fields). Remove takes the card out in place and renumbers the rest; the last card cannot be removed (Cancel instead). The one accent action is "Add bridges & hold parent", with a quiet Cancel beside it and a Meta note that nothing is added until it is pressed. Failure states say so in words ("Scry couldn't build bridge cards just now. Nothing was added. Try again in a moment.", or the allowance sentence with its link).

**Held.** The same panel reads "Held by 2 bridges" (pause icon) in ink, a Meta line saying the card is out of reviews until each bridge is answered Correct or Almost once and that its schedule does not change, the bridges as quiet links on the card's page, and a bordered "Release hold" (play icon). Deck rows say "Held by 2 bridges" under the question and "held" in place of the due label; the card's page says "held · in 6 days on its own schedule". A bridge card's page and review say "Bridge card · leads up to …"; the review of the answer that clears a bridge says "Bridge cleared · 1 bridge still holds the card it leads to." or "Bridge cleared · the card it leads to is back in your reviews, on its own schedule." No counts of progress, no celebration. A bridge's question is the learner's text and may be 400 characters with no break: every surface that shows one (the bridge links, a bridge's page title, deck rows, Study) wraps it inside its panel, never widening the page.

### Session end

**Done ([SCHED-1], [SCHED-2]).** The session gives way to a single Display heading, a compact summary of completed work and verdict totals, then the next optimal review time in the learner’s local time (or an explicit no-review-scheduled state). One primary continuation reflects what is eligible: remaining due cards take priority; otherwise the active-set rules below apply before falling back to paced introductions or materials. Creation does not take precedence while cards remain queued. No charts, scores or celebration.

**Active set ([SCHED-2]).** When the working set is full, unseen cards are queued and no scheduled reviews are eligible under [SCHED-1], show “New cards are paused. Your active set is full.” once, in Body text in the main column. In Study it goes below the heading (not in the rail or in a waiting card); in Done it goes after the next-review line and before the continuation. Put the filled “Practice active set” action directly below the status. Put the underlined “Introduce new cards anyway” link on its own row below that action, in readable ink-muted with visible keyboard focus; omit it when the daily allowance is exhausted. Keep that order on desktop and phone, with 44 px targets. In other practice-only states, show only “Practice active set”, with no pause status or override. While due reviews are eligible, keep the existing due-review continuation primary and omit this block. When automatic introductions resume, remove the pause status and override without a replacement announcement. No meter, score, badge or celebration.

### Feedback and reminders ([FB-1])

A quiet, touch-sized Feedback action lives in the signed-in brand row, outside the five navigation destinations and Study controls. It opens a labelled bottom sheet on phones and a right drawer on desktop, with a native focus trap, Close and Escape; focus returns to the trigger. The form shows its path and optional card reference, a short note field, and the current viewport's rendered text and layout as an optional PNG preview. It does not capture browser chrome, typed field values, external media, the API token display or account email. “Remove screenshot” takes it out in one tap; sending is explicit, and a failure leaves the note and chosen attachment intact.

Settings places **Reminders** just below Appearance. A labelled switch and a quiet status line explain permission, account opt-in and unavailability in words. Permission is requested only through the learner's action. A device can join an opted-in account explicitly; switching off stops all its devices. The review notification reads “Scry · Optimal review window”, with “N cards due for optimal review” (singular when one is due); it opens Study without showing card or account text.

### Page headers

Every top-level destination opens with its name and one plain line saying what it is for; no slogans.

| Page | Purpose line |
| --- | --- |
| Study | Recall what's due today |
| Library | Every card you have, grouped by idea. |
| Create | Generate cards with AI |
| Billing | Your plan, what you have used and what you have been charged. |
| Settings | Appearance, your study profile, API tokens and your data. |

The navigation reads Study, Library, Create, Billing, Settings, each with its icon (on phones, see Phones, as five columns). There is no Inbox: `/inbox` answers 303 to Library. "Create" is the page at /learn (it was labelled "Learn"); Study and Create never share an icon or a verb, so recalling and making cards cannot be confused. Active navigation underlines the label text only.

### Library and concept links

A slim header (name and purpose line), then two panes split by a hairline on wide screens; on phones, the active idea renders first beneath a compact collapsible idea picker so tapping an idea lands straight on its content instead of scrolling past the full outline.

- **Left:** a numbered outline of ideas in tabular mono numbers and text titles, like a table of contents. The open idea has an accent rule at its left edge; sub-ideas nest one level.
- **Right:** the idea page. Title, a one-line summary, then Study materials. Below that, a small diagram of the idea and its related ideas uses thin accent lines to hairline-boxed labels, each label a link. Then "Items", ruled practice questions with mono due labels ("due today", "in 6 days"). Beside the idea's title sits one quiet text action, "Study this idea" (the Study icon and the words), which opens a focused session over that idea and its sub-ideas ([S111-1]); it is secondary to the navigation's Study, which always opens every deck interleaved.

**Study materials ([MAP-1]).** A ruled exposure section with a Title heading, count and source list sits between the idea summary and practice. A quiet “Add study material” disclosure opens a short form: title, type, source URL and note or excerpt. When empty, the section says so and keeps the form available. Refused submissions retain their fields and explain the error there. A cited practice card gets a quiet “Derived from” link straight to the material row; the target gets an accent rule and a sunken fill.

**Knowledge Map ([MAP-1]).** A simple Concepts / Knowledge Map switch sits below the Library header. The map arranges linked concepts near one another in square hairline boxes on a quiet sunken canvas. Thin inline SVG paths show existing links; no arrow invents a prerequisite direction. Cobalt emphasizes due text and the links of a hovered or keyboard-focused idea, without dimming readable labels. Each node is a normal link with textual status and an accessible description of its connections, and opens the idea at Study materials. On phones the board uses two wrapping columns with no sideways scrolling. Neither view relies on a CDN.

States: empty library (the starter shelf), an idea with no links (the diagram is omitted, not drawn empty), search results (same rows, matched words highlighted cleanly). No hand-written card forms ("Add an item", "Add an exact text"); an existing card is edited on its own page or in Study. The outline ends with "Starter shelf · Create or import cards" (`/shelf`, `/learn`).

### Create, and a book's core ideas

Header "Create" with its sparkle icon and the purpose line "Generate cards with AI". Then one multi-line `<textarea>` in Body type, about six lines and growing, up to 16,000 characters, never clipping its placeholder at 390 px: "What do you want to know?" with a mono hint ("A topic, a question, a book's title, or pasted Markdown or notes"), then a compact row of quiet bordered example prompts (e.g. a book title, a mental model, a technical topic) that fill the field on tap, then the one accent action "Draft cards" (Cmd/Ctrl+Enter also sends). The result arrives as a draft outline: ideas with their items, laid out cleanly without repeating the idea heading on every row, each approvable on its own or all at once. Nothing enters the library until approved. States: writing (a mono "drafting" line with the ideas appearing as they are ready), draft ready, nothing useful found (said plainly, with a suggestion to narrow the topic), allowance reached (says so and links to Billing).

**Import a deck**, after a 1 px rule: a mono line ("Anki .apkg, CSV or Markdown · up to 20 MiB"), a file field, an optional "Idea title" and a bordered "Import". States: importing, imported (Library opens on the idea: "Imported 42 cards."), sent to drafting (unstructured Markdown), refused in words.

### Billing and allowance

A ledger page. Top: the plan and price in one sentence. The allowance as one sentence ("You've used 62% of this month's allowance. It resets on December 1.") with a thin 2 px meter under it, accent on a line-colored track. "Top up" is one button with its price on it ("Top up · $5"); when four top-ups are used this UTC month it is disabled with "Monthly $20 top-up limit reached. Resets <date> UTC." A top-up still being confirmed says so and that it is charged at most once. Below, a ruled history of charges and top-ups with dates and amounts in tabular figures. Cancel is a plain text link with a one-step confirmation that states the end date. States: on the no-card trial (its end date and days left, "nothing is charged", "Add a card · nothing charged today" as the one accent button, the allowance as a share of the trial's $0.50, "Top-ups need a card on file." in place of the Top up button, and no Cancel link: there is nothing to cancel), trial allowance reached ("Add a card to keep going."), no-card trial ended ("Add a card · $5 a month"), on trial with a card (trial end date and the first charge), active, allowance near its limit (the sentence says so; no color alarm), allowance reached, card failed (the reason and "Update card"), ended (no allowance sentence and nothing said to be spendable; leftover top-up credit is said to be kept for when the plan restarts, matching Study and Learn, which need an active plan).

### Waits, errors and recovery ([S113-2])

Nothing leaves an ambiguous pause or a silent failure. The control that started a wait is disabled and marked busy at once (`aria-busy="true"`, so a second press does nothing); a word in Meta mono then appears beside or under it in a polite live region, once the wait passes 400 ms unless its section sets its own timing (the card and billing forms show theirs at once), so a quick action never flashes. No wait blanks, reloads or scrolls the page, and a page restored by Back gives every control back as it was. A failure says what happened in words in the status line by the control, nudges it once (see Motion), keeps everything typed, chosen or dictated exactly as it was, and retries in place; it is never a bare error page. Allowance limits keep their own sentence and link.

| Flow | While it waits | If it fails |
| --- | --- | --- |
| Check an answer | "checking" (pulsing), then "still checking" after 3 s | "Couldn't check that just now. Your answer is still here; press Enter to try again." (see Study session) |
| Speak an answer | "listening", then "transcribing" | "Didn't catch that. Try again or type it.", typed text kept (see Voice answer) |
| Save a card edit | "Save card" reads "saving" | "Couldn't save that just now. Your edits are still here." under the fields, which keep what was typed |
| Snooze or Delete | The pressed action reads "snoozing" or "removing"; the others are disabled | "Couldn't snooze that just now." or "Couldn't remove that just now."; the card and any typed answer stay |
| Import a deck | "Import" reads "importing", with the 2 px progress line under it | The reason in words; the idea title and, with script, the chosen file stay |
| Download Markdown, CSV or JSON | The link reads "preparing" until the download begins | "Couldn't prepare that download. Try again." beside it |
| Draft cards, Why, Build bridge cards | "drafting", "Explaining…", "building" (see their sections) | As their sections say |
| Open Scry while signed in ([S140-2]) | In the resolver, "opening" after 400 ms | Recovery, not automatic sign-in (see Sign-up and trial; timing in PRODUCT.md) |

### Card and billing forms: processing

Submitting the card step (/signup/card, /billing/card) or Top up never leaves an ambiguous pause. At once: the button is disabled and marked busy (so a second press does nothing), a status line appears under it with a small spinner and plain words ("Confirming your card with Stripe…" on the card step, or "Confirming your card…" where the test-mode processor stands in for Stripe; "Updating billing…" on a top-up), and a 2 px progress line runs under that. The fields stay visible but dimmed. If the processor or Scry answers with an error, the form comes back exactly as it was, with the reason in words. A request that was stopped and never answered gives the form back after 30 seconds. Each submission is a numbered attempt: giving the form back or submitting again supersedes the attempt before it, and a card confirmation that arrives late for a superseded attempt is ignored (it is never submitted, and it changes nothing on the page), so a retry with another card can only submit that card. Under reduced motion the spinner and line are still.

### Settings

A reading page of plain sections: Appearance (selecting a mode applies immediately as well as saving); "Study profile" ("Background and goals used to tailor AI-generated cards."); "API Tokens" ("Programmatic access to your account. A token lets your own scripts and agents work in your library through the Scry API: read, add, edit and remove cards, and study what is due."), "Token name", "Create token" and a `curl` example for `POST /api/v1/items` (the copy names what a token can do, [AX-1]: everything in Library and Study, nothing in Billing or Account); Recently removed (ideas and cards, each with "Restore"); Your data ("Download Markdown", "Download CSV", "Download JSON" on any plan state; a link to Import a deck); Account. Section buttons stay content-sized on desktop rather than stretching full width.

## Keys

Outside text fields: g s Study, g l Library, g n Create, g b Billing; / focuses search where shown. Escape leaves a text field so navigation keys can be used without changing the answer. In study, Enter in the answer field checks the answer and Shift+Enter inserts a new line ([S111-2]; on phones the hint reads "Return to check", see Phones); Enter never submits while an input method is composing text; in the post-answer review Enter or Space continues to the next card (not while typing in the Edit card fields); while a card waits, Space starts or stops listening (in an empty answer field, or outside fields; in a field with text it types a space); A repeats an exact text when Again is available. Focused controls retain their normal Enter and Space actions. Hints use Micro in the existing footer and study hint line.

Top up, cancel, + Add, item rows, Settings and similar actions use Tab and Enter; they do not need dedicated shortcuts. Draft row keys remain: J/K or arrows move, A approves, D dismisses.

## Phones

**Top bar on phones ([S140-1]).** The top of the screen is the crispest thing on it. Scry draws the header; the phone draws its own status bar and browser bar.
- **Solid ground:** `header.top` has a solid `page` ground in both modes, never transparent or translucent. Neither it, nor any HTML element inside it, nor the mark's outer `<svg>` carries `backdrop-filter`, `filter`, `opacity` below 1, `transform`, `will-change`, `mix-blend-mode` or `text-shadow`. Two things are exempt: the active underline's clip draw (see Motion), and the mark's own canonical SVG geometry (see Brand mark and wordmark).
- **Still on press:** nothing in the header moves when pressed. The Motion table's 1 px press nudge does not apply here, so press feedback in the header is color only.
- **Whole pixels:** the mark (inline SVG at exactly 24×24), the wordmark, the trial line and each navigation icon and label sit on whole CSS pixels.
- **Safe area:** the header adds `padding-top: env(safe-area-inset-top)` to the 48 px brand row and the 56 px signed-out row, never taking it out of them. A fixed, solid `page` strip the height of that inset sits above the page. Scrolled text and the dot grid pass under it with a hard edge. Where the inset is 0, nothing changes.
- **OS chrome signals:** Scry signals the status bar and the browser or home-screen bar but does not paint them.
  - The one applying `theme-color` is the rendered mode's `page` color, `#FFFFFF` or `#12101A`. It follows Settings at once.
  - `apple-mobile-web-app-status-bar-style` is absent or `default`, never `black-translucent`.
  - The manifest `theme_color` stays `#12101A`.
  - Desktop emulation proves these values and the header, not the bars themselves. Those are confirmed on a real iPhone and a real Android phone ([S140-1]).
- **Navigation contrast:** in the phone navigation row, destinations other than the current one are ink-body (icon and Micro label), at least 7:1 against `page` in both modes. The current one is ink with its underlined label.

The row heights, the mark, the wordmark and the desktop header are unchanged on every route, except that on `/signin` the signed-out header, desktop and phone, omits its redundant Sign in link (the row keeps its height).

Everything stacks into one column. The landing hero follows "Landing on phones" ([S135-1]): edge-to-edge drafting band without side ticks or side frame lines, 16 px side padding, one full-width trial action, and a Study Specimen with no blank void in any stage. The signed-out header keeps the Scry mark+wordmark and Sign in on one horizontal row (`56 px`); on `/signin` alone the Sign in link is omitted and the row keeps its height, so the page shows "Sign in" once, in its heading. When signed in, the brand row (`48 px`: mark, wordmark and any trial line) sits above one compact navigation row (`52 px`) that holds all five destinations at once as equal columns: each a 16 px icon over its Micro mono label, a full-height touch target, the active one in ink with its label underlined. Nothing in it scrolls sideways or wraps into a second row, so every destination stays in view and reachable by Tab. On the study session, the rail does not repeat "Study" and its purpose line under the navigation that already marks Study: the subject header ([S131-1]) sits directly above the prompt at the full column width (icon and name at 16 px, the count at the right), with the focused-session line and return link under it when applicable. Empty Study likewise hides its "Study · Recall what's due today" kicker visually (it stays for screen readers) and opens on its visible heading, "No cards to study yet." While a card waits the session keeps the scrollback with two receded items above and one below, with compact vertical spacing above the prompt; the post-answer screen uses the Calm Typographic Sheet and thumb dock, with supplemental content in the same window scroll ([REV-1], [S139-1]). Under the answer field the phone shows one short hint, "Return to check" (Micro, wrapping if needed), in place of the desktop hint "Enter to check · Shift+Enter for new line · Space to start/stop speaking (empty answer)", which a touch keyboard cannot follow; hide the other key hints. On a touch keyboard (390×844) Return checks the answer (`enterkeyhint="send"`), and a typed answer wraps naturally across rows as one paragraph. A hardware keyboard on a phone or tablet still inserts a line break with Shift+Enter, and line breaks in pasted or dictated text are kept. The answer field spans the column (18 px Answer type, 12 px side padding), grows row by row like on desktop up to 45vh, and is kept scrolled into view above the keyboard and the bottom controls as it grows; nothing in it scrolls sideways. The mic and Check, and Next card in the review, are thumb-reachable at the bottom with safe-area bottom clearance; Snooze, Edit card and Delete sit above that clearance. The starter shelf is one column with its "Start studying" bar pinned to the bottom above safe-area insets. Nothing scrolls sideways at 390 px.
