# Scry: design

**Learn anything, remember everything — the Anki killer.** [IDENTITY.md](IDENTITY.md) governs product framing. A learner takes one atomic concept at a time, answers by typing or speaking, gets a model verdict with a one-line why, and FSRS schedules the next recall. They never grade themselves. The headless REST API and `scry-cli` are the engine; the web interface designed here is one opinionated client of it. Text comes first, with images, audio or diagrams when the concept earns them.

The design spine is the Umber Gable world in cobalt ink, Light and Dark following the system `prefers-color-scheme`, with calm editorial craft. Follow the [Misty Step and Manaburn design contract](intent/umber-gable-theme-system.md). Use the editorial scale and halftone print of Umber Gable on the public page. Use Scry’s cobalt ink for the printed phases, headline, focus and active choices. Keep the reading surface and primary actions nearly monochrome. Reserve warm red for feedback and danger. Sign-in, Study and its full-page lesson use the selected Quiet Focus prototype. Keep the fanned mark and halftone phases, with archival paper, serif prompts, ink actions and plain button labels. The fanned deck mark, keyboard behavior and answer comparisons stay familiar.

**Owner ruling 2026-12-08 · One Thing at a Time.** Two nouns: a **Topic** holds **Concepts**, and Concepts hold cards. Every card and concept sits on a 0–5 mastery ladder with three one-word states: **Queued** (level 0; never asked cold), **Learning** (levels 1–3; the Socratic tutor and visual plates are active) and **Mastering** (levels 4–5; FSRS keeps it). Use stability at the last direct graded answer for the ladder. Related recall can change timing without promoting a card. Missing a review pulls a card back to Learning. Signed-in navigation is two tabs, **Study** and **Topics**. The whole-library Knowledge Map and Copy ID on Study cards are retired. See Learn stage, Topics, and Page headers below. Where older text in this file disagrees, this ruling wins.

## Focus

Measure the distance from “I want to know” to the first useful example. One subject, one useful thought, one primary action. Preserve the reading position, drafts, touch targets and keyboard rhythm across transitions. A learner can always leave. Show detail when it helps someone judge the answer, change direction, or make an informed choice. Hide the machinery of scheduling and generation. Keep optional authoring, provenance, costs, privacy and recovery available.

- Start a request with a real teaching turn grounded in its own material. Offer to keep that idea after seeing it. Put outline editing, bulk approval and import on the deliberate authoring path.
- Queued includes a saved source without cards. A source or lesson comes before a button that would lead to an empty session. Keep the moons, one contextual action and a quiet way to manage details.
- Teach me preserves effort. Separate assistance from independent evidence. Show a relevant distinction or example before metadata. Give a stuck learner a concrete way forward in place.
- Finish is a stopping point. Show the next review and an optional way to continue. Never greet an explicit exit with another open answer field.

## Concepts in Topics

The three printed moons progress from crescent through half to full. Each names a state and shows its count. The desktop rail asks “What do I want to know?”, “What am I coming to understand?” and “What do I know and want to keep?”. On phones use three equal columns and show only the selected question. A blue rule locates the selection.

One concept per row. Align the small moon, title, card count, pin and action. Quiet parent names sit below their titles. Keep counts tabular and show the number of due reviews in blue. Use one pushpin control per concept and a matching **Pinned** filter. A filled pin means this concept has priority for the next session. Keep the state and action name accessible when only the symbol fits. Keep search within reach. **All concepts** clears the state filter. **Browse topics** opens the numbered outline. Distinguish an empty phase from an empty search result.

The masthead has the Scry mark, a segmented **Study** and **Topics** control, and a 44 px System, Light or Dark appearance button. Signed-out pages also have the appearance button. The browser choice is separate from the signed-in account preference.

Show session position with ticks. Tapping the gauge exposes the mix in words. Keep the question clear of competing captions.

## Non-negotiable product rule

**Scry never asks learners to grade themselves.** Study, the post-answer review sheet, the landing Specimen, and every design concept omit manual rating controls, including Again, Hard, Good, Easy, Knew it, Missed it, and 1–4 self-ratings. Learners produce an answer by typing, speaking, writing code, filling a cloze, or otherwise recalling it. Scry grades the submission with a word-for-word diff for exact texts or an AI verdict of **Correct**, **Almost**, or **Incorrect**, and schedules graded reviews automatically with FSRS. The exact-text **Again** action starts another answer attempt.

**Conceptual grading.** Jev and LLM escalation grade conceptual cards on understanding. Conceptual grading never uses verbatim matching. An accurate answer earns **Correct** even with zero words in common with the reference. Conceptual review sheets never show red/green or token-by-token word diffs. Word-for-word diff highlighting belongs strictly to explicit Exact-Text (`exact`) memorization cards.

## Principles

- **Words first.** Every state is said in words. Color, highlight and strike back the words up and never carry the meaning alone.
- **One thing at a time.** Each screen has one job and one main action.
- **Calm, not ambiguous.** In review the verdict is unmistakable by weight and placement, not chrome.
- **Keyboard first, touch equal.** Navigation and study actions have dedicated keys. Everything else is reachable by Tab and Enter. Make phone targets at least 44 px tall.
- **Simple is not plain.** Type, spacing and line icons distinguish the primary task, learning content and metadata. Icons accompany words; instructional media earns space by serving the concept.
- **Never:** streaks, confetti, mascots, achievement badges, points, glows, violet gradients, gradient text, shadows under cards, filled or colored icon tiles, emoji as interface, stock imagery, eyebrow labels over every heading, or the Inter typeface. Copy is concrete: no "unlock", "elevate", "seamless" or "effortless".

## Type

| Role | Face | Use |
| --- | --- | --- |
| Display | Instrument Serif 400 | Editorial headlines, concept names and deck titles. One optional italic accent in the hero. |
| Text | IBM Plex Sans 400, 500, 600 | Prompts, answers, reading and controls |
| Mono | IBM Plex Mono 400, 500 | Counts, keys, sources, due dates and verdict tags, with tabular figures |

The fonts are self-hosted under the SIL Open Font License.

*Owner ruling 2026-12-09 (step diagrams):* **Kalam** (SIL OFL, self-hosted Latin subsets) is allowed **only inside step-diagram plates**, for hand-lettered labels on the drawing. It never sets interface text: titles, captions, controls and counters stay IBM Plex Sans and IBM Plex Mono.

| Step | Size / line height | Weight | Use |
| --- | --- | --- | --- |
| Judgment | 96–160 px / 1.0 (fluid; 72 px on phones) | 600 | The struck answer and the right answer on a miss in the landing Specimen |
| Display | 46–64 px / 1.02 (44 px on phones) | 400 | Page titles |
| Question | 27–38 px / 1.18 | 500 | Study prompt before and after an answer |
| Title | 24 px / 1.25 | 500 | Idea titles, set titles |
| Answer | 22 px / 1.5 (18 px on phones) | 400 | The learner's answer as it is typed in Study |
| Body | 16–17 px / 1.55 | 400 | Reading, rows, the one-line why |
| Meta | 13 px / 1.4, mono | 400 | Labels, counts, sources, keys |
| Micro | 11 px / 1.4, mono, +0.04em | 400 | Keyboard hints only |

Answers the learner types are set in Text at Answer size in a multiline field (see Study session: the answer field), large enough to carry weight under the prompt and small enough to write several sentences or a paragraph in comfortably; the review then sets them as a readable, compact comparison at Body size. Mono labels are sentence case or short uppercase tags; never long uppercase sentences.

## Icons

One family of inline SVG line icons, drawn on a 24 px grid: `stroke="currentColor"`, stroke width 1.75, round caps and joins, no fill, `aria-hidden="true"`. They are served inline in the page (no icon font, no sprite request, no emoji) and rendered at 16 px in the navigation and inline labels, 18 px in buttons and verdicts, and 20 px on starter tiles. An icon takes the color of its label. Signed-in navigation labels are accessible names and tooltips. Other interface icons sit beside their visible text.

- **Navigation:** two tabs ([LEARN-4]), each with one icon: Study (a stack of cards) and Topics (books on a shelf). Learn something new (a plus) sits in the Topics header and Settings (sliders) in the footer. Billing uses its card icon inside Settings. The quiet Appearance icon sits at the right of the navigation band in a 44 px hit area: system (monitor, default), light (sun), dark (moon), then back to system. The accessible name says the current and next mode; a fill change marks hover and press without motion. Changes apply immediately and save through the same preference as Settings.
- **Starter tiles:** each set has an icon for its subject in ink-muted beside its title (a radio mast for the NATO phonetic alphabet, layers for mental models, a ruler for kitchen numbers, a globe for geography, a beaker for chemistry, an atom for physics, a scroll for the Creeds, and so on). A tile stays a typographic hairline tile; the icon is a glyph on the title line, not a picture or a filled badge.
- **Subject header ([S131-1]):** every Study card's header shows its deck's subject icon at 16 px in ink beside the deck's name (see Study session: Subject header). A starter set uses its tile's icon (the radio mast for the NATO phonetic alphabet, layers for mental models, the ruler for kitchen numbers); a sub-idea uses the icon of the top-level deck it sits in; a deck the learner made in Create, imported or added through the API uses one neutral deck icon, a tag (a label with a punched hole), distinct from the Study icon's stack of cards and from every starter icon.
- **Counts:** an item count is a compact card-stack icon and the number in tabular figures ("26 cards").
- **Actions and verdicts:** Add (plus), Added (check), Why? (chevron), Edit card (pencil), Snooze (an alarm clock with a z on its face), Delete (a bin), Enlarge (two corners drawn outward), Copy ID (copy: two offset rounded squares; a check while it reads "Copied"); Correct (check in a circle), Almost (a tilde in a circle), Incorrect (a cross in a circle).
- **Bridge cards:** Repeated miss, Break into smaller steps and Build bridge cards (a bridge: a deck on two piers over an arch), Held by N bridges (a pause mark in a circle), Release hold (a play mark in a circle), Remove a drafted bridge (a cross). 16 px beside their words, in the words' color.
- **Schedule facts:** Next review (calendar), Interval (a span between two stops; stopwatch in the review strip), Stability (an anchor), Difficulty (a gauge), Reviews (a clock with a turning arrow). Outside the review strip, render these at 14 px in ink-muted beside their mono label; in the strip only the calendar and stopwatch appear.
- **How Scry works:** the landing page's four rows each have a 20 px icon beside the Title: a clock (the five-minute daily loop), a check in a circle (judged on understanding, and exact texts), layered books (starter sets, Markdown capture, imports), a lock (private, exports, API tokens).

## Color

| Token | Light | Dark |
| --- | --- | --- |
| Canvas | `#ECE7DB` | `#0E1115` |
| Raised paper | `#F3EFE5` | `#13171C` |
| Ink | `#1B1A16` | `#ECE8DE` |
| Muted | `#5E5A4F` | `#9AA2AB` |
| Hairline | `#1B1A1626` | `#ECE8DE1F` |
| Cobalt | `#2851BB` | `#8AAFFF` |
| Link and focus | `#21479F` | `#96B7FF` |
| Correct | `#23653F` | `#80D7A2` |
| Incorrect | `#A02C1D` | `#FF917E` |

Primary actions have ink backgrounds with paper lettering. The highlighter on an exact answer is reserved for a missing word. The canonical mark keeps its own fills.

## Shape, space and texture

Use fine rules and open space between rows. Cards have 12–16 px corners. Primary buttons are pills. Reading measure is at most 68 characters. The page frame is 1120 px. Reserve the tactile halftone field for the landing hero. Study has a solid ground with no repeating pattern, even during a wait. Use the in-place progress indicator.

## Motion ([S113-2])

Every action and every state change moves, subtly. Each is one deliberate transition of 120–240 ms on a crisp ease-out (`cubic-bezier(0.2, 0, 0, 1)`), moving at most 8 px. Quiet Focus presses settle to 97% for 120 ms, and the verdict glyph arrives from 94%. Underlines and strikes draw by clip. No springs, bounces, overshoot, parallax, staggered cascades or decorative loops. Motion backs up what the words already say: nothing waits on an animation (keys, input and focus act at once), and a new transition takes over from wherever the last one is. Only opacity, transform, color, border and a drawn stroke animate, plus the answer field's height, the Edit card drawer and the Study materials disclosure ([S139-2]).

| Moment | Motion |
| --- | --- |
| Hover (hover-capable pointers) | Fill or border change, 120 ms |
| Press | Study review controls press to 0.98 for 120 ms and return in 160 ms. Other controls move down 1 px in 120 ms. The phone header stays still (see Phones) |
| Keyboard focus | The 2 px accent ring fades in, 120 ms |
| Answer field grows | Height eases to the new row, 120 ms, measured without collapsing the visible field, so it never flickers, shrinks mid-word or moves the prompt above |
| Checking | After 400 ms a 12-column dither waveform appears in the reserved status line. The action row does not move. Reduced motion holds the waveform still and the accessible label announces Thinking once |
| Verdict | The inline verdict, reason and comparison fade in with a 4 px rise (200 ms); the highlight, when present, draws once. The landing Specimen retains its drawn mark |
| Card advance | A prepared next card appears at once and takes focus while the server confirms the queue position. If the buffer is empty, the normal review fade (120 ms) and card rise (200 ms, 8 px) apply after the response. The subject header does not rise with it: it holds its place and only its content changes (next row) |
| Subject header ([S131-1]) | When the next card comes from a different deck, the header's icon and name cross-fade in place: the old ones fade out (120 ms) and the new ones fade in (160 ms), opacity only, ease-out, no rise, slide or scale. From the same deck they stay still. The count changes at once. Under reduced motion the new header simply appears |
| Destination switch | Same-origin navigation cross-fades content over 160 ms. The current destination has a filled ink background. |
| Edit card | The drawer opens and closes in height and opacity (200 ms); "Saved" fades in (160 ms) |
| Study materials ([REV-2]) | The disclosure opens and closes in height and opacity (200 ms, ease-out), as the Edit card drawer; under reduced motion it opens and closes at once |
| Snooze, Delete | Snooze paints a prepared next card on press; its draft field is editable and writes wait for confirmation. On failure it restores the original card, controls, draft, focus and scroll, and keeps text typed on the prediction for that exact card. Without a prepared card Snooze dims the current card in place while it posts. Delete keeps the 180 ms leave transition. |
| Status lines | Fade in with a 4 px rise (160 ms) and out (120 ms); they never cover content or push the layout below |
| Error | The status line appears as above and the field or control it names nudges once, 4 px to the side and back (180 ms, never repeated) |
| Idea links | An idea's link lines draw in once when its page opens (240 ms) |
| Landing Specimen | Stages cross-fade (200 ms) every 3.5–4.5 s (see Landing) |

Let the landing Study Specimen advance between its three stages. Busy indicators animate while work is pending. The reading surface stays still. The public dot field responds to a pointer or tap and rests when idle.

**Reduced motion.** Under `prefers-reduced-motion: reduce` every transition becomes its final state or a plain opacity fade of at most 120 ms: nothing translates, scales, nudges, pulses, draws or loops (the strike shows already drawn, "checking" sits still, the Specimen rests on Judged, the spinner and progress line are still), and every state still says itself in words.

## Brand mark and wordmark ([S113-3], restored exactly in [S125-1])

Scry's mark is **L3-S3, the Fanned Scry Reveal · Cobalt Tilt**, exactly as Phaedrus approved it in Visual Lab 1: three solid portrait playing cards fanned up and to the right, the top one in Signal Cobalt tilted 10° clockwise to reveal its prompt bar, a quiet nod to scrying, turning up the top card of a deck. It pairs with the lowercase IBM Plex Mono wordmark (`scry`, ink). It replaces both the earlier scrying-lens mark and the interim flat-outline deck of PR #515 on every surface; neither may ship anywhere.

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

Set the hero in two columns at a 1 to 1.04 ratio, separated by a fluid 32–80 px gap. At 760 px and below, stack them. A full-bleed, two-ink halftone field frames the opening spread. Keep the type clear and the specimen opaque.

- **Left:** Headline "Remember everything." ([S138-1]; Display, sentence case with its full stop, in the hero's existing 16ch headline measure, so it sets as two lines, "Remember" over "everything.", at 1440×900 and 390×844 and never breaks inside a word; the page `<title>` and `og:title` read "Remember everything · scry"), one plain lede naming active recall and spaced repetition, one filled ink action, "Start the 7-day trial", and the trial terms line. The hero has **no** second "Sign in" button ([S135-1]): "Sign in" lives once, in the header at the top right, on every width (on every signed-out page except `/signin`, which names itself in its heading). The trial terms line reads exactly "7 days free · no card needed · $5/month after" (Meta mono, ink-muted). Each of its three phrases ("7 days free", "no card needed", "$5/month after") is kept together (`white-space: nowrap` per phrase), and the line may break only at a " · " separator, balanced (`text-wrap: balance`), never leaving a single word alone on a line: it sits on one line at 1440×900 and at 390×844 (about 351 px of mono at 13 px inside the 358 px phone column), and on a narrower phone it breaks into two phrase-whole lines.
- **Right:** the **Study Specimen**: `raised`, 1 px `line` border, 16 px radius, padding 24–28 px (16 px on phones; see Landing on phones); pure type, hairlines and line icons. Mono step controls (`1 · Prompt`, `2 · Answer`, `3 · Judged`; 44 px tall, reached by Tab, current one underlined) pick a stage: *Prompt* (the subject header of [S131-1]: the 16 px layers icon and "Mental models" with "· Set 1", and "4 / 11" at the right, never a "Study ·" prefix; the prompt "Hanlon's razor"; the answer field); *Answer* (a typed answer settles in the field); *Judged* ("Your answer" beside "Correct answer", the "Correct" badge with its 16 px icon, the one-line why, the schedule). The server renders Judged, so without script and under reduced motion it is complete and still. With script it moves on every 3.5–4.5 s (200 ms ease-out cross-fade), pausing on hover, focus or a chosen step. Stages share one fixed-height grid cell, so nothing below shifts; the subject header is the same in all three stages and never moves.
- **Specimen schedule:** Next review "in 3 days", Interval "3 days", Stability "3.4 days", Difficulty "4.9 / 10" in a flush 2×2 grid (`repeat(2, minmax(0, 1fr))` at every width, no gap) of cells sharing 1 px `line` rules, padded 12–16 px on every side. Each cell: its 14 px icon and Meta label on one line (`white-space: nowrap`) over the value in ink, tabular figures, at least 12 px clear of every rule and border at 1440×900 and 390×844 in both modes. The post-answer review keeps its own table.

**Landing on phones ([S135-1]).** At 760 px and below the hero is one clean column with one frame:

- **Width and frames.** Keep 16 px side padding. The field runs to both screen edges. The sample card is the only framed surface in the hero.
- **One action.** "Start the 7-day trial" spans the column (full width, at least 48 px tall, its label centred), with the trial terms line 16 px under it. No second button sits beside or under it.
- **Specimen rhythm.** Inside the Specimen and each stage, parts are 12 px apart. In Judged the question recedes to Title size (24 px, ink-body), as it does in the real review; "Your answer" and "Correct answer" stack with 8 px between them, their text at Body size (16 px / 1.35), inside 12 px of padding between the rules; the badge sits over the one-line why (15 px / 1.35) with 6 px between them; the schedule cells keep 12 px of padding and stay clear of every rule.
- **Prompt and Answer borrow the phone Study controls.** Each of the two stages shows, top to bottom: the prompt at 28 px; the answer field drawn as the real one is (`page` ground, 1 px `line` border, 4 px radius, padded 12 px 16 px, Answer type 18 px / 1.5), holding "Type your answer" in ink-muted after a 2 px accent caret in *Prompt*, and the typed answer in ink in *Answer*; a row with "Return to check" (Micro, ink-muted) at the left and, at the right, the round 44 px mic and a bordered 44 px "Check" (bordered, not filled, because the hero's trial action is the screen's one accent fill); and under a 1 px `line` rule with 12 px above it, one upcoming card in Meta mono ink-muted ("NATO alphabet: K", one line, an ellipsis if it is ever too long), a Specimen-only cue (the real Study screen shows no upcoming cards; see Study session). The field takes the height the stage has left (at least 4 rows, 134 px; at 390×844 about 268 px), so its frame, not blank card, fills the space Judged needs. These drawn controls are a picture of Study: `aria-hidden="true"`, not focusable, and tapping them does nothing more than tapping the Specimen.
- **No void, no jump.** The three stages still share one grid cell, so the Specimen keeps one height in every stage and nothing below it moves while it steps. At 390×844, light and dark, no stage leaves a blank run taller than 24 px between two of its parts or under its last part (before this change Prompt left 362 px and Answer 320 px blank at the bottom of the card); the subject header does not move between stages.

Keep the specimen controls and trial terms legible. Let whole phrases wrap when needed.

Below the hero, four ruled rows (each with its icon) explain the daily ritual, AI judgment of understanding alongside word-for-word exact texts, the 30 starter sets, Markdown capture and deck imports, and private ownership (naming external scripts or tools rather than unexplained "agents"). A single centered Misty Step link signs the public footer. Keep privacy information on the landing page and in Settings.

### Sign-up and trial

One centered column. Email and password, and the 7-day trial starts at once, with no card: the newcomer lands on Study with a question field and a quiet route to starter sets. Both Clerk and local sign-up pages keep `"7-day trial · no card needed"` visible above the heading, and the landing page says `"7 days free · no card needed · $5/month after"` ([S135-1]; see Landing). Sign in is restraint: `/signin` renders no instructional prose above the form panel, only the one "Sign in" heading (`#auth-heading`); on `/signin` alone, Clerk's own `headerTitle` and `headerSubtitle` are hidden (sign-up keeps its heading, lede and Clerk's header). Keep the form high enough to reach on a phone. All field edges, focus rings and button ends stay visible. Keep the masthead clear of the status bar and leave a solid paper margin. During sign-in, animate the mark and announce the pending step, including the handoff after Clerk unmounts. Restore the heading on errors and step changes. Embedded Clerk auth panels inherit Scry's light and dark tokens (`page` / `raised` surface, 1 px `line` border, 0 px card radius, 4 px controls, IBM Plex Sans face, 16 px inputs, zero drop shadows or gradients) so dark mode never flashes a bright white card. States: empty, typing, error in words under the field (for example `"That email already has an account."`).

During a no-card trial the top bar carries one quiet line after the wordmark, in micro mono text inside a hairline frame, never a banner or a color alarm: "Trial · 6 days left · Upgrade" ("last day" on the final day; "Trial ended · Add a card" after it), where only "Upgrade" (or "Add a card") is accent-colored, and the whole line links to the card step. It is not shown on bare pages (sign-up, sign-in, the card step) or once a card is on file.

**Opening while signed in ([S140-2]).** No automatic sign-in flash. intent/overview.md [S140-2] owns when resolving and recovery appear and where they lead.
- **Resolving screen:** the page ground in the active mode, with the header's mark and `scry` exactly where they sit on every page. It has no navigation and no Sign in link. After 400 ms, one Meta mono word, "opening" (ink-muted, polite live region), appears under it. Nothing else shows: no heading, lede, form, Clerk panel, spinner or skeleton.
- **Arrival:** the destination's main content cross-fades in, as a destination switch does (160 ms; at once under reduced motion). The header does not move.
- **Recovery state:** One body line reads "Still opening." It replaces "opening" with a cross-fade if that word was visible. Under it sit a bordered secondary "Try again" button (44 px, never the accent) and a quiet "Sign in" text link. No error color, alarm or countdown.

The card step (/signup/card, or Billing's "Add a card") says in plain words, inside the trial: "Nothing is charged today: your trial still ends on <date>, when your card is first charged $5. Cancel any time before then in Billing." with the button "Add card · nothing charged today"; after the trial (or with under an hour left): "Your 7-day trial ended on <date>. Add a card to keep studying: $5 today, and then monthly." with "Start · $5 a month". States: card declined with the reason the processor gives, and the trial carries on unchanged.

### Starter shelf

Shown when the library is empty and reachable later from the library. Title "Pick a deck and start recalling in seconds." with one mono line under it ("30 starter sets · add one or more to begin"). Below, a hairline grid of typographic tiles: no pictures, no filled cards. Each tile holds the set's subject icon and title (Title) on one line, a mono item count with the card-stack icon ("26 cards"), one line of description and a bordered "+ Add" action.

Order: the first row is broad and instantly usable (NATO phonetic alphabet, Mental models, Kitchen numbers, World geography), then everyday knowledge and the core ideas of each subject. The Creeds and Passages worth keeping (word-for-word texts) close the shelf; they are never in the first row.

States: default; hover (sunken fill on hover-capable pointers); adding (the button reads "Adding…" and is disabled); added (accent hairline outline and the accent tag "Added" with a check). Adding is confirmed in place: the page does not reload and the scroll position does not move. After the first add a bar pinned to the bottom of the window appears (with bottom safe-area padding on phones), without scrolling the page: the count ("2 sets added · 50 cards") and the screen's one filled ink action, "Start studying". Without JavaScript the same form posts and the page returns to the tile that was added.

### Study session

The center of Scry. **One card, one centered column ([STUDY-1], owner ruling 2026-12-02).** The waiting card follows the Calm Editorial discipline of the locked Calm Typographic Sheet (see Post-answer review): the current card is the only thing on the sheet.

- **No left rail.** The top navigation already marks Study as current, so no Study screen (a waiting card, its review, Done or Empty Study) has a separate left column or rail at any width: no Study icon and name, no "Recall what's due today" purpose line, and no empty 196 px column. The page's Study heading and purpose stay in the markup for screen readers only (visually hidden, never `display: none`), as on phones and in Empty Study.
- **One centered column.** The waiting card sits in the same centered column as the post-answer review, with the same inset and width (at most 720 px), so grading keeps the prompt anchored on both axes. Nothing sits to the left or right of it. On phones it is the full column inside the 16 px page padding (see Phones).
- **Only the current card.** No answered cards recede above it and no upcoming cards sit below it: no previous-card rows (no "Card 1", no earlier question, no "correct" / "almost correct" verdict tags) and no "coming up" list (no "NATO alphabet: E", no "Card 5"), while a card waits or in its review. The session's only sense of place is the analog session gauge at the right of the subject header, in the same position in review.
- **Top to bottom on desktop:** the subject header with the session gauge; the prompt in Plex Sans; the answer field (see below); the status line; **Check** (the one filled ink action) and **Reveal**; then one quiet utility row, with the Keyboard shortcuts icon at its right edge.
- The waiting screen fits in the initial `1440×900` viewport. A touch-sized keyboard glyph named **Keyboard shortcuts** opens a small, trigger-aligned disclosure with labelled keys. Its pointer entrance uses scale and opacity for 160 ms with a strong ease-out. Keyboard activation and reduced motion open it instantly. The control exposes its expanded state and closes on Escape or an outside press. Escape restores its focus.

**Card utilities ([STUDY-1], [S106-5], [AX-5]).** Place Snooze and Delete, plus Edit card in review, behind one quiet, accessible More control. Open it next to the current card without disturbing the draft or the primary actions. Keyboard shortcuts sit at the end on desktop. Hide the trigger on phones. Copy ID stays on the card’s own page and in Library rows. Feedback carries the card reference.

- **Copy ID in Library.** Give the plain copy icon and label an accessible name containing the reference. Change the label to “Copied” on success and announce it without moving focus.
- **Snooze** (the alarm clock with a z: *owner ruling 2026-12-09*, the crescent moon read as dark mode or sleep, not "later") and **Delete** (the bin): each an 18 px icon inside the card menu with its word in Body-size Text at weight 500, ink-body at rest and ink on hover, unbordered at rest (a `sunken` fill appears on hover-capable pointers only), visibly lighter than **Check** so the primary action never competes. Delete follows Snooze and uses no red or accent fill. Their busy and failure words are unchanged (see Waits, errors and recovery).
- **Not on the Study screen:** the card's creator line ("By learner …", "By <agent> …") and its creation date. Provenance and creation time stay on the card's own page and in the API ([AX-5]).
- Every utility action is at least 44×44 CSS px on phones and at least 44 px tall on desktop, keyboard reachable in utility-row order, after Check in the waiting card’s keyboard order, with no overlap. On phones the row sits above the bottom controls' safe-area clearance (see Phones).

**Interleaved and focused sessions ([S111-1], [SCHED-1]).** Both use the review-first scheduler in intent/overview.md. Every card has a deck subject header. Focused study adds a named exit icon for **Study all decks** alongside the subject. Expose the spoiler-safe focus name to screen readers.

**Subject header ([S131-1]).** While it waits, every Study card opens with one subject header row directly above the prompt, so a short prompt ("A", "72", "O(log n)") never leaves the learner guessing which deck it is from in an interleaved session. It is the card's own context, not an eyebrow label over a heading (see Principles), and it appears only on Study cards and the landing Specimen.

- **Left: icon and name.** The deck's 16 px subject icon (see Icons), 8 px before the deck's name: the starter set's or top-level idea's own title as written ("NATO phonetic alphabet", "Mental models", "Kitchen numbers"), in Text at Body size (17 px; 16 px on phones), weight 500, in ink, and the icon in ink with it, so both meet 4.5:1 in light and dark. After the name, on the same line and only when the place has one, the section in Meta mono ink-muted after a middle dot: the neutral "· Set 1" while the card waits, the real section ("· Letters A–I") once the answer is in. For example: `[radio mast] NATO phonetic alphabet · Set 1`.
- **Right: session gauge.** Show ticks at every width. Announce “Card 4 of 11” without duplicating the count on screen. Completed ticks and the taller current needle are signal blue. Upcoming ticks are neutral. The ticks are decorative and the count is readable by assistive technology. Snoozing an unanswered card removes its entry from both the number and the tick row; snoozing after review keeps the recorded entry. The landing Specimen keeps its own count.
- **Nothing else.** No "Study ·" prefix, no "Deck:" or "Subject:" label, no sentence about where the card comes from ("This card is from…"), no color per deck, and no fill, badge, pill or border around it: only the icon, the name (with its section) and the gauge.
- **Layout.** Show the subject, concept phase and session gauge above the prompt. On phones pair the name with a phase disc and ticks in one row. Tap, hover or focus the disc to see just **Queued**, **Learning** or **Mastering**. Keep the phase name accessible. Keep the prompt aligned on both faces, truncate long subjects with an ellipsis and preserve their full accessible name. Only show a spoiler-safe subject before grading.
- **Spoiler-safe.** The name and section are exactly the spoiler-safe place of "No spoilers" (below), with its same checks. When the topic is dropped because it shares a word with the current answer, the subject icon goes with it: the header shows the neutral deck icon with what is left ("Set 1", or "Current set") in the name's place and style. If nothing safe is left, only the gauge shows, at the right, and the row keeps its height so the prompt does not move.
- **In the review.** The subject header gives way to the real concept breadcrumb and semantic verdict (see Post-answer review), with the gauge retained. Saving **Edit card** with another idea updates the breadcrumb; advancing restores the next card's spoiler-safe subject header.

**The answer field ([S111-2]).** One auto-expanding multiline `<textarea>` (`name="answer"`, `rows="3"` in the markup and set to one row by script, labelled "Your answer" for screen readers), never a one-line `<input>`. It is set in Text at Answer size (22 px, 18 px on phones; never under 16 px, so phones do not zoom) with a line height of 1.5, at a reading measure: full column width up to `max-width: 64ch` (within 60–68ch). It sits in a subtle editorial frame: a 1 px `line` hairline border at the 4 px control radius on the `page` ground, padded 12 px 16 px, turning `ink` on focus (no ring beside the border; see Color), with the native caret in `accent` (`caret-color`) instead of a drawn caret. Words wrap naturally (`white-space: pre-wrap`, `overflow-wrap: anywhere`, so a long unbroken string or URL breaks rather than widening the field); `overflow-x: hidden` and `resize: none`, so nothing ever scrolls or clips sideways at 1440×900 or 390×844 in either mode. It grows row by row: on every input, paste, width change (resize, rotation) and page restore, script sets its height from its content (`scrollHeight` plus the border, measured without collapsing the visible field) and eases to it over 120 ms (instantly under reduced motion; see Motion), so each new row opens as the text reaches it and the prompt above never jumps. It stops growing at `max-height: 45vh` and then scrolls inside itself (`overflow-y: auto`), keeping the caret in view. Empty, it is one row tall with the placeholder "Type your answer" in ink-muted (4.5:1). Without script it shows three rows and Check submits it. Line breaks the learner types are kept: the review shows "Your answer" with them (`white-space: pre-wrap`, wrapping within its column), never widening the page.

**No spoilers.** While a card waits for its answer, the place (shown in the subject header) never shows an idea's own title. It shows the card's topic (the top-level set or idea) and a neutral set number: "NATO phonetic alphabet · Set 1". Check the current answer word by word. For other cards, protect short answers, exact texts and whole answers, but allow incidental overlap with another explanation. A topic that would spoil an answer is dropped ("Set 1", or "Current set" when there is no set number), and a set number that happens to be an answer word ("Set 3" beside "3 teaspoons") gives way to the topic alone. If nothing safe is left, the line is empty and only the gauge shows (the subject header keeps its height). Once the answer is submitted, the review shows the real concept path ("NATO phonetic alphabet / Letters A–I"). Starter sets also name their sections neutrally ("Letters A–I", never "Alfa to India"). No cue on the screen quotes the answer still owed, however short the answer is ("Go" counts as much as a long line). The Study screen shows no previous or upcoming cards ([STUDY-1]), so no neighbouring card's cue can (as the next line of an exact text would, quoting the line before it). An exact text whose own title holds the whole of the waiting line (a text called "Daffodils" whose first line is "Daffodils") is asked for under a neutral title: the label reads "Exact text · line 1", not "Exact text · Daffodils · line 1", and the prompt "Exact text: how does it begin?"; the same neutral title stands in wherever a cue of that text is listed. The review shows the real title again. A title that only shares words with a line stays, because it is the cue that says which text is meant. While a card waits, no other card is shown beside it in the browser. The API's `GET /api/v1/due` ([AX-1]) still lists the cards after the waiting one and keeps intent/overview.md's spoiler rules for them unchanged: a later card's question that would give the waiting answer away, or that belongs to a card related to it ([S139-2]: same idea, a shared tag or a linked idea; never a line of an exact text), is withheld until the answer is in.

**Voice input ([VOICE-1]).** A small microphone button sits inside the answer field at its right edge. Center the 44 px target vertically with an equal right inset on a single line. Keep it aligned with the bottom line as the field grows. Give it the accessible name **Speak answer**. Keep any existing draft visible above the controls while dictating. Show **Starting mic…**, **Listening** and **Transcribing…** in place. Stay in **Starting mic…** until the recorder receives its first audio samples. The bars follow real input level, or stay still with reduced motion. Show a quiet no-sound warning if a mic remains silent. After a silent attempt, reveal the mic selector where supported. Preserve the draft. Choosing an input alone never starts recording. Keep a visible stop action, elapsed time and Cancel while recording. Release the microphone on stop, interruption or exit. Restore the editable answer and keep the keyboard down on touch until the learner asks to type. Never advance on transcription. If capture is unsupported, keep the plain text field.

States: typing; checking (after 400 ms the dither waveform appears under the field in the reserved status line, until grading finishes through the whole chain of [S113-1]: decisions models in order, then one fast LLM escalation when none is certain. The learner never sees which model judged; a second Enter does nothing while it checks, and the field keeps its text and height. A valid answer still resolves to Correct, Almost or Incorrect, and one submission counts as at most one judgment against the allowance); post-answer review (see below); couldn't check (only when grading cannot complete because no model in the chain or the escalation returns a usable verdict, or the request is interrupted before a review is recorded: the status line under the field says "Couldn't check that just now. Your answer is still here; press Enter to try again.", the field nudges once (see Motion), and the same card keeps the answer exactly as written, line breaks included, at its grown height with focus back in the field, even if the browser receives no response; Enter retries; if the review was already recorded but the response was lost, retrying opens that review without another charge or schedule update; it is never a bare error page); session end; empty library.

**Empty library.** Study opens on "What do you want to know?" and the same composer as Create. Let me start here, choose a starter set or import a deck.

### Learn stage ([LEARN-1], owner ruling 2026-12-08)

An image produced by the test adapter carries a visible “Test image” caption. The Learn stage is how Study teaches. It opens in place of the waiting card, on the same raised Study paper, with no drawer, modal or page jump, and shows exactly one thing at a time.

- **Entry.** A **Queued** card (never studied, not an exact text) opens in its Learn stage and is never asked cold. Every other prose waiting card shows **Teach me** (the 18 px bulb icon and its word, evenly padded, a bordered secondary button with no second glyph: *owner ruling 2026-12-09*, its `?` key lives in `aria-keyshortcuts` and the Keyboard shortcuts list, not on the button) beside Check. In recall, Check is the primary action. Exact, cloze and visual-quiz recall instead offer **Reveal**, not a competing second stuck action. `?` in an empty answer field or outside fields presses it. On a never-reviewed card Teach me records nothing. For a previously reviewed card, teaching preserves the draft and records help separately from unaided recall. Opening help never submits a blank grade. Keep an explicit way to close the attempt after seeing the answer.
- **Header.** Keep the concept name, phase symbol and session ticks in one row. Reveal the phase name on tap, hover or focus. On wide screens, include topic and five mastery bars. Expose the mastery level and exact session position to assistive technology at every width.
- **New card.** Use the waiting card’s spoiler-safe subject and prompt. Show session ticks and two choices, **Teach me** as the primary action (`?` or `T`) and **Try from memory** beside it. No empty text field or question counter until the learner asks to answer.
- **Picture it.** Allow two lines for a lesson’s concept name on phones. The card's question as the H1, its answer at Answer size, then a **Why it matters** disclosure containing the explanation and a concrete analogy when available. Beside it on desktop (below the answer and its actions, full column width, on phones), the concept's plate at 4:3 with a 1 px hairline, a 12 px radius, warm paper ground (a low-glare stone frame in dark mode) and a Meta caption. *Owner ruling 2026-12-09:* the plate is drawn large: the stage widens to the page frame (1120 px) and the plate leads at about 57% of it (1.35fr : 1fr, 32 px gap; about 570 px wide at 1440×900) and stays in view (sticky) while the reading column grows. The reading column is one quiet stack: the H1 (balanced wrap), the answer at Answer size, a worked example, the recall action and optional details (reading type, 1.6 leading). A drawn plate is a link to its image; with script, pressing it (or its quiet 32 px Enlarge corner, shown on hover and focus, always on touch) opens it alone in one dialog as large as the window allows, with its caption and **Close** (Escape and a backdrop click also close it, and focus returns to the plate). This learner-invoked Enlarge is the stage's only overlay; the stage itself never opens a drawer or modal. Use **Try from memory** on first exposure and **Try again** after a miss. Practice leaves the original verdict and schedule intact. **Notes and sources** starts with the cited material, then shows other saved materials and relevant reading. Saving a suggested source makes it available on the concept. **Check my understanding** is optional. A closed **Ask** disclosure holds the optional inline chat: **Why?**, **Another example** and **Compare to…** as small bordered buttons, a one-line question field and its replies as plain question/answer pairs (the last six).
- **Check.** One devil's-advocate question at a time: "Someone claims: “…”" in reading text, then the question as H1 and a growing reply field with Answer and Show me. Present Next card and Back to review as quiet, touch-sized controls. Here Show me reveals the point as an unjudged miss instead of restarting the lesson. A right reply raises the level (at most 3 while Learning).
- **Recall.** The last check’s feedback, then **Try from memory** (the same card is asked from memory next) or **Next card** / **Finish session** (after a reveal), and **Review the idea again**.
- **Subtraction.** While the stage is open there is no verdict sentence, comparison, schedule strip, Edit/Snooze/Delete row, Study materials, prerequisites or Copy ID. The tutor's turns never change the FSRS schedule and never show a reference answer before the learner replies.
- **Plates.** An attached or curated animated step diagram leads when available; otherwise the card's supplemental visual aid; otherwise a curated, self-hosted SVG plate for its concept; otherwise, when image generation is configured, the stage reserves the plate's exact 4:3 frame from the first paint and draws a calm generating state inside it: the warm paper, a faint hairline schematic of a diagram, one slow light sweep (2.4 s; none under reduced motion) and, at its foot, the three grading dots with "Drawing a diagram…" in Meta mono (`role="status"`, the figure `aria-busy`); after 12 s it reads "Still drawing. The idea stands on its own meanwhile." It asks the Nano Banana 3 pipeline (same-origin proxy, D-187 cap, content-addressed reuse) for one, waits out "Still drawing" (409 with Retry-After) up to eight times, decodes the image first and then swaps it into the same frame with a 200 ms fade, so nothing moves (CLS 0); on failure the plate's column closes and the text takes the width. `img-src 'self' data:` is unchanged.
- **Motion.** Each step swaps in place with the card fade and 8 px rise (200 ms); feedback lines and chat replies rise 4 px; mastery bars fill in 200 ms. The reserved Thinking waveform appears only after 400 ms, so cached steps show no loading flash. Under reduced motion nothing moves.

### Post-answer review · Quiet Focus

**Paper and hierarchy ([REV-1], [S139-1]).** The question anchors one reading column on uninterrupted paper. Keep the topic and gauge while grading. On a correct conceptual answer keep the serif prompt and replace the composer with one row. A green check, **Correct** and a small chevron form one disclosure opposite **Next card**. Reveal the reason and labelled answers on demand. On a miss or reveal reduce the question to reading size and give the correction priority. Keep the reference or a contrast that teaches it visible above **Details**. Give short reference answers display type. Longer answers use a comfortable reading size. The page handles scrolling.

**Quiet Focus surfaces.** Use Manaburn’s paper, slate, type, pill controls, inset navigation and compact footer throughout Scry. Lift the masthead onto the surface color with a hairline at the reading edge. The active tab and the primary action use reversed ink. Scry retains its fanned deck, printed phase marks and cobalt focus color. Reserve warm tones in Study for the verdict. Keep the halftone field on the public page. A press settles immediately, loading stays in the control or its reserved space and the new content enters with a short fade and rise. Keep the shell still and skip movement when reduced motion is requested.

**Verdict and comparison.** If a fully correct reply matches the reference verbatim, show it once. When directly linked material can help after a miss, give one brief reminder. Leave long explanations, further sources and scheduling details closed. The visible marks read **Correct**, **Almost**, **Incorrect** or **Revealed** for Reveal and blank attempts. Keep the real grade accessible on a reveal. The reason names what matched or which idea was missing. Give the reference answer the strongest reading weight. Pair it with a quieter attempt and a compact verdict and reason. Keep the question present and let long text wrap. Keep the submission in the disclosure, with the reference when the teaching point already conveys the answer. Omit stock filler. Prerequisites open in place and name the idea before its relation. Place the reference first, followed by the learner’s response. Preserve line breaks and wrap unbroken strings. With scripting, offer Show more for plain answers longer than five lines. Leave rich controls and the full plain HTML accessible. A blank attempt says “No answer given.” Exact texts retain their word comparison, difference count and Again action. Conceptual cards use semantic judgment and prose only.

**Schedule ([SCHED-1], [SCHED-2]).** Inside the disclosure below the comparison, show a single calendar line such as “Next in 2 days” and a muted **Schedule details** disclosure. It starts closed and opens by keyboard or touch. Inside, show the localized due date, FSRS stability and difficulty, and recent graded reviews as small green, amber and red dots. Each dot has a verdict tooltip and accessible name. Order history from oldest to newest.

- Count the relative time from now using the existing elapsed-time rounding. Show “Due now” once passed. Keep the stored learner time zone (UTC fallback) for the date.
- In active-set practice, put exactly one Meta line immediately below the strip, outside the disclosure: “Practice only. Your review schedule hasn't changed.” Keep it there when details open; it replaces any other practice schedule note and never shows the Study/Done override. Exact-text practice outside the active set still says that its schedule did not move.

**Reference ([AX-5]).** Keep Copy ID, creator and creation date on the library side. The review is for the question, feedback and next decision.

**Review actions.** Pair the disclosure on the left with the primary ink action **Next card** on the right. Keep practice status visible. The last card uses **Finish session**. Offer **Why?** on conceptual Almost, Incorrect and Reveal reviews. Keep Why? immediately beside the verdict. When opened, the turn of the chevron, the answer to Why and the control share one inset surface. Keep the reference outside that surface. Expanding Details and asking Why switch between reading tasks while keeping the response available. Let additional actions wrap. Targets are at least 44 px tall. Enter or Space continues from the review while focused fields and controls keep their normal keys. A prefetched card is visible in under 50 ms.

**Disclosure drawers ([REV-2]).** Why teaches the concept inline with the durable on-demand explanation, including after Reveal and blank answers. The disclosure starts closed, exposes its expanded state and retains focus. Keep “explaining”, cached text and retryable failure distinct from the original reason. Details opens a comparison and one organized index of help. Use Manaburn’s divided disclosure rows. Open one example, diagram, source list or prerequisite section at a time. Show what opens through a directional state change, indentation and a distinct reading plane. Keep one clear path into the lesson. Keep scheduling, editing and card actions secondary. A source is a title, its medium and origin where known, and optional supporting text on request. Open the title directly when it is a link. Leave source management to the lesson and Topics. Reserve Prerequisites for directed relationships. Distinguish what comes before, what builds on this and merely related concepts. Show a cited reading once under Study materials. Link titles directly to the underlying material. Preserve captions, accessible text equivalents and source links. Video never autoplays and answer-bearing media stays absent until grading.

**Concept learning ([STUDIO-1]).** Directly after the answer comparison, give **Learn this concept** a distinct, tactile entry alongside a quiet group for Edit card, Snooze and Delete. Keep the disclosure and next action above the fold for a typical card at 1440×900 and 390×844. Keep lesson and management controls inside the disclosure. **Review** returns to the pending review and **Practice concept** opens scoped recall. Use the attempt to explain the difference. A single **Simpler** control gives another way in. Follow with a concrete example, a replayable visual when one fits, and relevant sources with their formats. Omit unsupported content.

**Card management.** Edit card (pencil), Snooze (alarm clock) and Delete (bin) share the same card menu as recall. Keep their names available to touch and keyboard users. Editing keeps the learner in review and updates question, correct answer and concept without changing the recorded grade or schedule. The inline editor has labelled fields, saves in place, reports invalid fields and retains unsaved text on failure; without script, the form returns to the review. Snooze and Delete are also available while a card waits; success advances to the next card or Done with a quiet status. E edits, S snoozes, and focused controls keep their normal keys.

#### Headed acceptance · Quiet Focus

Run the answer, Reveal, review, advance and Studio round trip in real Chrome at 1440×900 and 390×844, light and dark. Measure zero horizontal overflow and zero prompt shift while grading, and under 50 ms to a prefetched card. Check the icon-only navigation tooltip by mouse and focus, the current signal dot, session tick count and accessible position. Test closed and open reviews, full wrapped content, inline Why, the contextual bridge action, and the Studio return and practice links. Check keyboard, touch and reduced motion and record any console, page or HTTP error.

### Struggling cards and bridge cards

A card the learner keeps missing (3 or more lapses, or its latest two graded answers both Incorrect) gets one **Break into smaller steps** button inside review details. Never repeat that invitation as a separate cue on Study. Use one unboxed row, and let it wrap on narrow screens. The card's own page keeps its hairline panel, and deck rows keep the Meta mono cue under the question. While a card waits for its answer nothing hints at it. On phones the card-page panel runs 8 px into the gutter and is at least 366 px wide at 390 px. Pressing Build reads “building” and disables the button. A page restored by Back gives the button back as it was.

**Preview.** "Build bridge cards" title, one plain line on what happens, then "Leads up to" and the card's question (never its answer) set off by a 2 px left `line` rule. Each drafted bridge is a hairline card ("Bridge 1" in Meta mono, a quiet "Remove" with a cross at the right, then Question and Correct answer fields). Remove takes the card out in place and renumbers the rest; the last card cannot be removed (Cancel instead). The one accent action is "Add bridges & hold parent", with a quiet Cancel beside it and a Meta note that nothing is added until it is pressed. Failure states say so in words ("Scry couldn't build bridge cards just now. Nothing was added. Try again in a moment.", or the allowance sentence with its link).

**Held.** The same panel reads "Held by 2 bridges" (pause icon) in ink, a Meta line saying the card is out of reviews until each bridge is answered Correct or Almost once and that its schedule does not change, the bridges as quiet links on the card's page, and a bordered "Release hold" (play icon). Deck rows say "Held by 2 bridges" under the question and "held" in place of the due label; the card's page says "held · in 6 days on its own schedule". A bridge card's page and review say "Bridge card · leads up to …"; the review of the answer that clears a bridge says "Bridge cleared · 1 bridge still holds the card it leads to." or "Bridge cleared · the card it leads to is back in your reviews, on its own schedule." No counts of progress, no celebration. A bridge's question is the learner's text and may be 400 characters with no break: every surface that shows one (the bridge links, a bridge's page title, deck rows, Study) wraps it inside its panel, never widening the page.

### Session end

**Done ([SCHED-1], [SCHED-2]).** The session gives way to a single Display heading, a compact summary of completed work and verdict totals, then the next optimal review time in the learner’s local time (or an explicit no-review-scheduled state). One primary continuation reflects what is eligible: remaining due cards take priority; otherwise the active-set rules below apply before falling back to paced introductions or materials. Creation does not take precedence while cards remain queued. No charts, scores or celebration.

**Active set ([SCHED-2]).** With no reviews due, show the relative next review time with the exact date on request and offer “Keep practicing” when active cards remain. If unseen cards are queued behind the working set limit, say “New cards are paused.” Offer a quiet secondary button “Study new cards” only when there is room today. Keep the two choices together under the session summary when an optional practice question is in front of the learner. Preserve keyboard focus and 44 px targets.

### Feedback and reminders ([FB-1])

Feedback stays within reach of signed-in learners. Keep it clear of study actions and the phone keyboard. The phone header reserves a slot for a labeled feedback icon throughout Study and Topics. It scrolls with the masthead. Preserve consent, preview and offline delivery rules in [FB-1].

Settings places **Reminders** just below Appearance. A labelled switch and a quiet status line explain permission, account opt-in and unavailability in words. Permission is requested only through the learner's action. A device can join an opted-in account explicitly; switching off stops all its devices. The review notification reads “Scry · Optimal review window”, with “N cards due for optimal review” (singular when one is due); it opens Study without showing card or account text.

### Page headers

Every top-level destination opens with its name and one plain line saying what it is for; no slogans.

| Page | Purpose line |
| --- | --- |
| Study | Recall what's due today (screen readers only: the Study heading and this line are visually hidden on every Study screen, because the navigation already marks Study; see Study session) |
| Topics | Every concept you are learning, by topic. The purpose is spoken, with totals and three phase questions visible. |
| Create | What do you want to know? |
| Billing | Your plan, what you have used and what you have been charged. |
| Settings | Appearance, your study profile, API tokens and your data. |

The masthead pairs the mark with labeled **Study** and **Topics** links in one segmented pill. Each link has a 44 px content height and an accessible name. The active link uses ink with reversed text. **Create cards** opens /learn. Settings in the footer leads to Billing. Keep the keyboard shortcuts and the Inbox redirect to Topics.

### Library and concept links

**Browse topics** and a selected concept open a numbered outline and a reading pane. On a phone, the compact idea picker opens above the selected content. Where the outline is paged, keep page navigation next to its list and provide a direct route back to all concepts.

- **Left:** a numbered outline of ideas in tabular mono numbers and text titles, like a table of contents. The open idea has an accent wash; sub-ideas nest one level.
- **Right:** the idea page. Title, a one-line summary, then Study materials. Below that, a small diagram of the idea and its related ideas uses thin accent lines to hairline-boxed labels, each related label a link. Wrap long labels and keep the connectors centered. Then "Items", ruled practice questions with mono due labels ("due today", "in 6 days"). Beside the idea's title sits one quiet text action, "Study this idea" (the Study icon and the words), which opens a focused session over that idea and its sub-ideas ([S111-1]); it is secondary to the navigation's Study, which always opens every deck interleaved.

**Study materials ([MAP-1]).** A ruled exposure section with a Title heading, count and source list sits between the idea summary and practice. A quiet “Add study material” disclosure opens a short form: title, type, source URL and note or excerpt. When empty, the section says so and keeps the form available. Refused submissions retain their fields and explain the error there. A cited practice card gets a quiet “Derived from” link straight to the material row; the target gets an accent rule and a sunken fill.

**Knowledge Map ([MAP-1]) — retired 2026-12-08.** The whole-library map page is gone; `/library?view=map` opens Topics. A concept's own page shows its one-hop neighborhood (How this idea connects). The agent topology JSON (`GET /api/v1/ideas/map`) is unchanged.

**Topics ([LEARN-4]).** Library totals, state counts and **Create cards** belong in the index and numbered outline. On a selected concept, show **All concepts**, the current title, a short summary when present, a state moon and per-concept card counts. Offer **Study this idea** as the primary action and **Learn this concept** beside it. Pin and Pause share a quiet row with the current state. Both can be reversed without losing progress. The phone picker opens the numbered outline on demand. Search stays on `/`.

On the selected topic, use the Meta line above its title for total cards, new cards available and reviews due today. Include sub-concepts and name their count for screen readers. Held cards count only toward the total. Label ungraded cards available now as **new** in the list.

States: empty library (the starter shelf), an idea with no links (the diagram is omitted, not drawn empty), search results (same rows, matched words highlighted cleanly). No hand-written card forms ("Add an item", "Add an exact text"); an existing card is edited on its own page or in Study. The outline ends with "Starter shelf · Import a deck" (`/shelf`, `/learn`).

### Step diagrams ([DIAGRAM-1], owner ruling 2026-12-09)

A concept can carry a hand-drawn step diagram (`diagram_steps_v1`): Rough.js strokes on the plate's warm paper (a low-glare stone frame in dark mode), 2–8 steps, each a short label and **one caption line**. It shows on the concept page (`/concepts/{id}`, after the example, where available. The tutor fragment stays plate-free), in the Learn stage's plate slot (the diagram comes before still images) and in the supplemental slot of the card review, below its immediate actions, and in the gallery of built-in diagrams at `/diagrams`.

- **One frame.** The 4:3 drawing, the step bar and the caption share one hairline frame with a 12 px radius. The step bar is numbered stops on a signal rail, then **Prev**, **Play / Pause**, **Next**, **Replay** and a `n / N` Meta counter in tabular figures. Keys: ← and → step, Space plays or pauses, Home and End jump. On phones Prev and Next show their icons only.
- **Above the fold.** At 1440×900 and 390×844 the drawing and every control sit in the first viewport on all three surfaces. Nothing in the frame scrolls; the page is the only scroller.
- **Minimum text in Study.** Short labels and the drawing lead. Boxes, circles and packets use a small ordered-dither print shade; the shape and motion, not the texture, explain the step. The narration remains in a polite live region (and in the text fallback); only the gallery and concept page paint the caption. In a diagram lesson, the two extra explanatory lines sit under “Why it matters”. There is no eyebrow above the title. On phones, Feedback anchors to the navigation band, never over the diagram transport.
- **Motion is content.** Inside the plate a stroke that appears on a forward step traces itself by hand (560 ms; 760 ms for emphasized strokes) and a packet may fly its path once (900 ms), on the one ease-out. Play never loops and stops on the last step. Interface motion stays 120–240 ms. Under reduced motion every step snaps to its final state; nothing traces, flies or fades.
- **Safe by construction.** Specs hold no colors, markup or script: tones name tokens, strings render as text, and the server validates every spec (ids, references, coordinates inside the viewBox, short plain text). Rough.js and the engine are vendored same-origin files under `script-src 'self'`; styles change only through CSSOM. Without script the frame lists the steps instead.

### Check progress ([FIT-1])

Use the same Quiet Focus paper and navigation through Topics, concept detail, Study, its empty and finished states, and the lesson. Keep single actions aligned to the reading edge. From the concept detail, show a single Quiet Focus column. Pair a narrow segmented band with counts for answered, seen only and unseen cards. These describe exposure, never competence. Lead with one concrete step and a short reason. Explain the evidence on request. A held card can point straight to its next foundation. Keep this material off the waiting question.

In the full-page lesson offer a single optional check. Give the check its own page, a brief prompt and the Study answer control. Mark it as practice. After submission show the result, the learner’s words and the key idea. Keep the route back to the exact review or concept visible. No automatic progression.

### Concept tutor ([STUDIO-1])

Open a dedicated page with a compact return control, a single reading column and a short explanation. Show the example as numbered steps with one idea per step. Keep supporting context and sources in separate disclosures. Use clear actions for adding or saving sources. Keep one main practice or retry decision. Review and Escape return to the pending review and restore the launch link. Preserve browser navigation and a visible loading state. Direct concept visits return to Topics.

Set the concept title above the explanation. Keep the reason it matters available. List up to three relevant external resources. Open resource links in a separate tab with `target="_blank" rel="noopener noreferrer"`. Worked-example steps appear inline and are visible without expanding a control. Review launches use the saved question and expected answer with the learner’s actual submission. Use the same card and relevant editorial links when generation or discovery is unavailable. Omit progress counts, card exploration and topology columns from the tutor.

### Bookmarked Concept Learning Studio

The bookmarked /studio subroute shares the masthead, paper, slate and type with the rest of the app. Show a large serif concept title, mastery dots, real counts and **Practice concept**. Separate the selected card and keyboard selectors from supporting materials with a hairline. Preserve the return link to the originating review or library.

Use a short reason, one worked example and a local SVG with three labelled stops. Each stop links to its explanation in the same document. Hover, keyboard focus and selection use cobalt. Selecting a stop pulses its dot and adjacent connector once and underlines the matching section. Omit the motion under reduced motion. Show curated illustrations in a visible, eagerly loaded 4:3 plate with reserved dimensions, a 1 px hairline, a 12 px radius and a mono caption. Use warm paper (#FAF8F4) in light mode and a low-glare stone frame in dark mode. On desktop place the plate beside the diagram and explanations. On phones place it above them. Without a plate, place the diagram beside the explanations on desktop and stack them on phones. Show reference titles and sources on bordered cards. Open each source in a separate tab. If sources or practice cards are unavailable, say so in place and keep the return link available.

### Create from a topic or any source

Lead with "What do you want to know?" above one growing field for a topic, question or source material such as notes, an article or a book title (up to 16,000 characters). Offer examples on request and one accent action to learn (Cmd/Ctrl+Enter also sends). Keep keyboard hints off phones. Open on a first example or explanation. Keep the full draft outline available on request with ideas with their items, laid out cleanly without repeating the idea heading on every row, each approvable on its own or all at once. Nothing enters the library until approved. States: writing (a mono "drafting" line with the ideas appearing as they are ready), draft ready, nothing useful found (said plainly, with a suggestion to narrow the topic), allowance reached (says so and links to Billing).

**Import a deck**, in a disclosure that opens for a direct link or an error: a mono line ("Anki .apkg, CSV or Markdown · up to 20 MiB"), a file field, an optional "Idea title" and a bordered "Import". States: importing, imported (Library opens on the idea: "Imported 42 cards."), sent to drafting (unstructured Markdown), refused in words.

### Billing and allowance

A ledger under Settings, selected through the Billing section link or opened directly at `/billing`. Top: the plan and price in one sentence. The allowance as one sentence ("You've used 62% of this month's allowance. It resets on December 1.") with a thin 2 px meter under it, accent on a line-colored track. "Top up" is one button with its price on it ("Top up · $5"); when four top-ups are used this UTC month it is disabled with "Monthly $20 top-up limit reached. Resets <date> UTC." A top-up still being confirmed says so and that it is charged at most once. Below, a ruled history of charges and top-ups with dates and amounts in tabular figures. Cancel is a plain text link with a one-step confirmation that states the end date. States: on the no-card trial (its end date and days left, "nothing is charged", "Add a card · nothing charged today" as the one accent button, the allowance as a share of the trial's $0.50, "Top-ups need a card on file." in place of the Top up button, and no Cancel link: there is nothing to cancel), trial allowance reached ("Add a card to keep going."), no-card trial ended ("Add a card · $5 a month"), on trial with a card (trial end date and the first charge), active, allowance near its limit (the sentence says so; no color alarm), allowance reached, card failed (the reason and "Update card"), ended (no allowance sentence and nothing said to be spendable; leftover top-up credit is said to be kept for when the plan restarts, matching Study and Learn, which need an active plan).

### Waits, errors and recovery ([S113-2])

Nothing leaves an ambiguous pause or a silent failure. The control that started a wait is disabled and marked busy at once (`aria-busy="true"`, so a second press does nothing); a word in Meta mono then appears beside or under it in a polite live region, once the wait passes 400 ms unless its section sets its own timing (the card and billing forms show theirs at once), so a quick action never flashes. No wait blanks, reloads or scrolls the page, and a page restored by Back gives every control back as it was. A failure says what happened in words in the status line by the control, nudges it once (see Motion), keeps everything typed or chosen exactly as it was, and retries in place; it is never a bare error page. Allowance limits keep their own sentence and link.

| Flow | While it waits | If it fails |
| --- | --- | --- |
| Check an answer | Reserved dither waveform with an accessible Thinking label | "Couldn't check that just now. Your answer is still here; press Enter to try again." (see Study session) |
| Save a card edit | "Save card" reads "saving" | "Couldn't save that just now. Your edits are still here." under the fields, which keep what was typed |
| Snooze or Delete | Snooze advances immediately when a card is prepared; “Snoozed until tomorrow.” confirms the server write. An uncached Snooze reads “snoozing”; Delete reads “removing”. | "Couldn't snooze that just now." or "Couldn't remove that just now."; the card and any typed answer stay |
| Import a deck | "Import" reads "importing", with the 2 px progress line under it | The reason in words; the idea title and, with script, the chosen file stay |
| Download Markdown, CSV or JSON | The link reads "preparing" until the download begins | "Couldn't prepare that download. Try again." beside it |
| Teach me, Why, Break into smaller steps | "drafting", "Explaining…", "building" (see their sections) | As their sections say |
| Open Scry while signed in ([S140-2]) | In the resolver, "opening" after 400 ms | Recovery, not automatic sign-in (see Sign-up and trial; timing in intent/overview.md) |

### Card and billing forms: processing

Submitting the card step (/signup/card, /billing/card) or Top up never leaves an ambiguous pause. At once: the button is disabled and marked busy (so a second press does nothing), a status line appears under it with a small spinner and plain words ("Confirming your card with Stripe…" on the card step, or "Confirming your card…" where the test-mode processor stands in for Stripe; "Updating billing…" on a top-up), and a 2 px progress line runs under that. The fields stay visible but dimmed. If the processor or Scry answers with an error, the form comes back exactly as it was, with the reason in words. A request that was stopped and never answered gives the form back after 30 seconds. Each submission is a numbered attempt: giving the form back or submitting again supersedes the attempt before it, and a card confirmation that arrives late for a superseded attempt is ignored (it is never submitted, and it changes nothing on the page), so a retry with another card can only submit that card. Under reduced motion the spinner and line are still.

### Settings

The Settings header is shared over three links, General, Study and Billing, with the current section underlined. General is a reading page of plain sections: Appearance (selecting a mode applies immediately as well as saving); "Study profile" ("Background and goals used to tailor AI-generated cards."); "API Tokens" ("Programmatic access to your account. A token lets your own scripts and agents work in your library through the Scry API: read, add, edit and remove cards, and study what is due."), "Token name", "Create token" and a `curl` example for `POST /api/v1/items` (the copy names what a token can do, [AX-1]: everything in Library and Study, nothing in Billing or Account); Recently removed (ideas and cards, each with "Restore"); Your data ("Download Markdown", "Download CSV", "Download JSON" on any plan state; a link to Import a deck); Account. Section buttons stay content-sized on desktop rather than stretching full width.

## Keys

Outside text fields: g s Study, g l Library, g n Create, g b Billing; / focuses search where shown. Escape leaves a text field so navigation keys can be used without changing the answer. In study, Enter in the answer field checks the answer and Shift+Enter inserts a new line ([S111-2]); Enter never submits while an input method is composing text; in the post-answer review Enter or Space continues to the next card (not while typing in the Edit card fields); Enter or Space on the focused microphone starts or stops recording, Escape cancels recording, Space in an empty cloze reveals it; A repeats an exact text when Again is available. Focused controls retain their normal Enter and Space actions. Study lists these keys in the Keyboard shortcuts disclosure.

Top up, cancel, + Add, item rows, Settings and similar actions use Tab and Enter; they do not need dedicated shortcuts. Draft row keys remain: J/K or arrows move, A approves, D dismisses.

## Phones

**Top bar on phones ([S140-1]).** The top of the screen is the crispest thing on it. Scry draws the header; the phone draws its own status bar and browser bar.
- **Solid controls.** Place the mark, navigation and appearance control on opaque surfaces. Keep the area behind them clear of the field, shadows and filtering effects.
- **Still on press:** nothing in the header moves when pressed. The Motion table's 1 px press nudge does not apply here, so press feedback in the header is color only.
- **Whole pixels:** the mark (inline SVG at exactly 24×24), the wordmark, the trial line and each navigation icon sit on whole CSS pixels.
- **Safe area:** the header adds `padding-top: env(safe-area-inset-top)` to the 48 px brand row and the 56 px signed-out row, never taking it out of them. A fixed, solid `page` strip the height of that inset sits above the page. Scrolled text and the dot grid pass under it with a hard edge. Where the inset is 0, nothing changes.
- **OS chrome signals:** Scry signals the status bar and the browser or home-screen bar but does not paint them.
  - The one applying `theme-color` is the rendered mode's `page` color, including the Quiet Focus surface palette. It follows Settings at once.
  - `apple-mobile-web-app-status-bar-style` is absent or `default`, never `black-translucent`.
  - The manifest `theme_color` stays `#12101A`.
  - Desktop emulation proves these values and the header, not the bars themselves. Those are confirmed on a real iPhone and a real Android phone ([S140-1]).
- **Navigation contrast.** Use the normal body ink for the inactive destination and the high-contrast ink pill for the active one.

Keep the mark and return link visible on Studio. The sign-in page omits its redundant sign-in link.

Keep the phone landing page in one column with a full-width trial action. The signed-in header fits one row when there is room. A trial notice gets its own brand row. Both destinations stay in view. On the narrowest screens, preserve the words when there is no room for their icons.

### Phone lesson and account surfaces [PHONE-1]

Use a solid paper inset at the status bar. Sign in has one centered reading column and a cobalt phase mark. The compact footer pairs Learn something new, Settings and Sign out with a quiet By Misty Step credit. Keep a full line of space around the controls. Use the fewest words that preserve meaning. In Study, the two main actions share a pill shape and a 48 px minimum height. Pair the topic with a phase disc and progress ticks. Use independently expandable Question, Answer, Example and Diagram sections, open on arrival. Use a quiet outlined advance button beside retrieval. Keep additional practice inside its own disclosure. Animate disclosure changes and play the lesson diagram once as it enters view unless reduced motion is requested. A learner can pause or replay it.


### Comparing designs

Use the same question, attempt and outcome to compare compositions across recall, review and lesson at phone and desktop widths in both themes. The sign-in demo enters a sample recall without credentials or network calls. Keep interactive experiments independent of learner data and production routes. Preserve browser navigation, keyboard support and reduced motion when adopting a direction.


### Practice inside Study

The subject and actual question are the interface. Show a small Practice cue, the usual answer field with voice, and one Check action. Keep a way to learn first and a way out. No proposal title, rationale, motivational copy, analytics, duplicate prompt or reservation step in the reading path. A result leads with what to understand. Put comparison and evidence within reach. On a fresh Study visit with no scheduled work the exercise can stand on its own. On explicit completion offer it only by choice. Preserve due reviews, deliberate stopping and the working set choices. Finishing the exercise gives a clear stopping point. Keep the separate controls for focus, analysis and durable changes under Study in Settings. Topics starts with the three learning states.

### Optional placement, and help after a miss

Learners coming to a familiar subject want to know what they can skip, not
how the scheduler works. Offer **Test out what I already know** as a full
control with its own line of explanation, beside Study for a new set.
Show one question at a time, the six-question limit and a way to finish.
Report only what the learner demonstrated. The summary distinguishes the 0–5
score for this sample from the long-term state shown in Topics. Explain an
early stop after two misses. Resume placement in the same topic.

Scry judges every answer and sets every date. No screen offers a rating, an
interval or a mode with a name to learn. After a conceptual miss or near miss,
**Explain what I missed** goes over the gap and asks one practice question in
place. It says that practice never changes the schedule. Keep the question,
the learner's reply and the coaching together, and never make the next card
wait for it.

## Readwise import

A learner arrives in Settings with a token, not a file. Show connection status beside the heading and keep token entry separate from Scry API keys. Once connected, lead with **Sync now**. Put counts and a link to a changed passage where the action happened. In the card, set the original passage in serif with cobalt quotation marks; distinguish the reader’s note from the words they’ll practice. Disconnect removes access, not reading or review history.

## Worker edition · 21 December 2026

Keep the cover and the study desk in one visual world. The engraved owl opens
an empty library directly onto the searchable catalog. Creation and import
are quiet alternatives to a first recall. Inside a session, one cobalt rule,
a half-tone disc and ticks locate the learner; leave the writing space quiet.
The loading desk occupies the same track as the answer. Preserve the Delphi
print on the last page. Its orbital mark is printed and still.
Use the four-view release gate in [SKILL.md](SKILL.md).

## Sorting the queue · 22 December 2026

A pile of due cards is a sorting job before it is a study job. **Sort the whole
queue** sits under the waiting card as a bordered control that says how many
cards are due. The page lists them, pinned topics first. Each card has the same
three choices, on every surface, each with a line saying what happens:
**Explain with cards I know**, **Study this topic first** and **Archive this
card**. Never offer to put a card off for a day or a week: timing is Scry's job.
Say what happened and offer **Undo** in one bar, in the page where the card was,
so it covers nothing. Archive is reversible and keeps history; deletion stays on
the card's own page. Single keys work only outside a text field.

Pinning changes order, never dates. Archiving never writes a review or moves
the FSRS schedule.

**Explain with cards I know** draws on the learner's other cards and names the
ones it used. It shows the answer, so a card due today moves to tomorrow, and
the control says so before it is pressed: in Study, in the queue and on the
card's page. Without inference, say so, keep the
answer hidden, leave the schedule alone and list same-topic cards as exactly that.

## Facing pages, waiting and Settings · 22 December 2026

Study and Topics turn like facing pages: a short slide and fade toward the
chosen tab, with the masthead still. Under reduced motion the page simply
changes. Settings opens without a turn.

While a page loads, print what is already known (the masthead, the title, the
three moons) and hold a quiet warm-ink block, in the final size and place, for
each thing still to come. Nothing moves when it arrives. No spinner.

A file is attached with a paperclip and the words **Attach a file**, then shown
by name with a way to remove it. Never show the browser's own file control.

Settings leads with the study day, appearance, account and library. The time
zone is found on the first visit, says whether it matches this device, and saves
on change. **Optional integrations** (Readwise, X bookmarks, API keys) follow on
their own sheet, closed until wanted.

## The cover card and the way in · 22 December 2026

This section governs the Worker's signed-out pages. It replaces the older
Landing, Specimen and Sign-up notes above where they differ.

**The visitor recalls before they read about recall.** One real card sits in the
hero, on warm paper (`#F7F3EA`, cobalt ink) in Light and deep ink (`#0E1115`) in
Dark. The engraved hand rises from behind it. It asks one question anyone can
attempt, takes a typed answer and turns over to a model's verdict, one line of
reason, the key idea and the day the real scheduler would pick. Never fake a
verdict: without a model there is no card. The FAQ no longer explains practice.

- **Fit.** Headline, card, trial action and terms share the first screen at
  1440×900 and 390×844. Words sit right of the card on desktop. On phones the
  order is headline, card, action, all on the page gutter. Both faces have one
  height, so turning the card moves nothing.
- **The judged words.** Show the visitor's whole answer beside its verdict,
  wrapped, never cut. On phones it takes the full width above **Try again**.
  Keep each reason to two lines there.
- **Before and after.** At rest the card's foot says no account is needed and an
  AI provider checks the answer. When the day's answers run out, **Check** gives
  way to a **Start a free trial** link. Any hover that repaints a button names
  its text color too.
- **Motion.** The turn is the page's one flourish: 150 ms to the edge, 260 ms
  back to flat, on real feedback only. Reduced motion swaps the faces. Prints
  are still: no shimmer, breathing light or orbit.
- **First frame.** Tint an etching with its ink in CSS, so it never appears
  black before the halftone screen is drawn.
- **Sign-up** says what it is: “Start your free trial”, “7 days free · no card
  needed”, that the email creates an account, and **Start my free trial**. No
  passkey there; a newcomer has none. **Sign-in** offers the passkey and says
  any error directly under the button that caused it.
- **Mark.** On signed-out pages the same fanned cards take a pale top card
  over cobalt and navy (paper on top in Dark), so they read as cards, not a
  blue book.
- **Wrong turns.** An unknown address is a real 404 with one way home. A
  learner's own page, opened signed out, is also a 404 and offers **Sign in**.
- **Legal pages** set the licence as wrapped paragraphs. Links in running text
  have a 44 px target without moving the text.
