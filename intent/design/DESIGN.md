# How Scry looks, moves and speaks

Quiet tools, loud material. The controls are plain black, white and grey. All the character lives in what you are learning and in what happens when you answer.

## Changing the design

Start with the [Scry original](https://scry.mistystep.io) in Marmalade (`ref-scry`). Keep the single question in focus and the answer within reach. The current price and trial come from [Account](../account.md).

This contract can be replaced as a whole. Carry [the shared guarantees](../foundations.md) and [the study checks](../remember.md) into every alternative. Verify them in both themes with the [scheduled walks](../../automations/simulacra).

## The grain

Every idea has an engraving made of about 11,000 grains. **The share of grains in place is your chance of recalling the idea right now.** This is the one signature, and it is always true, never decorative.

| Moment | Grains |
|---|---|
| A question waits | Dust, drifting. The picture would give the answer away. |
| Hint | A few gather. Never enough to tell. |
| Judging | The dust turns and draws in. There is no spinner. |
| Right | They fly home in under a second and click into place. |
| Close | They come home except the share you missed. |
| Miss | They settle loosely while the answer is taught. |
| Library, any time | In place according to recall; the time slider lets them go. |
| Not learned yet | Whole but pale: what is ahead. |
| No picture yet | A letter, number, date or short word in grains. Instant, free. |
| A place | A country or US state as its outline in grains, at true proportions; a city or a mountain as a dot in the topic's colour on the country it lies in. Drawn from map data, never by a model, which would get the coast wrong. |
| Signing in | An eye that lets go while nobody does anything, comes together as you type, and is whole when you are in. On your own machine the code itself is the picture. Here pieces mean "not yet", not recall. |
| Something asks to be let in | Its first letter, in pieces. Yes makes it whole, no lets it go. |

The page on how good the predictions are uses the same ink: one grain for each answer, the ones they had at the bottom, and a line where Scry expected them to end.

Titles fade the same way. `Redaction` has cuts from clean to broken: use `fade(recall)` for a topic or idea title in the library, and only there. Text a person must read to act is always the clean cut.

`src/web/grains` owns this. `<GrainField>` is the one large living picture on a screen; `<Grains>` is every small one. Never draw a second kind of picture, never put a picture in a box, border or card.

## Colour

`src/web/ui/tokens.css` is the only source. White and near-black follow the system setting, live. Each topic has one **spot** ink (vermilion, ultramarine, viridian, ochre, magenta, violet). It belongs to the material: the meaningful part of a picture, the true place on a map or a scale, the caret, and selection. It never fills a button, and it never says how an answer went, because one topic's spot is red.

How an answer went is a word and a shape in ink, the first thing on the screen and in one place for every kind of question (`src/web/study/Mark.tsx`). There is no red for wrong or green for right, and nothing is said while someone is still answering.

| | Word | Shape |
|---|---|---|
| Right | Right | a full disc with a tick |
| Close | Close | a disc half full |
| Missed | Not yet | an empty ring |
| Not judged yet | Saved | a ring of dots |

The same shapes mark each choice and step; of the parts, a filled dot is one they had and a hollow dot one they missed. In a line or a spelled word the missed words stand in an outline, what was said in their place is struck out beside them, and the words they had step back. A right answer has no marks to read.

The **home page** is the one place with a color of its own: cobalt, behind the engraved hand and in headings set in Instrument Serif. What is shown there of the product looks as it does in the product. The mark, stacked cards, keeps its colors there and in the icons; inside the app it is ink.

The hand scales down on short phones to keep the invitation and price with the question. Larger text may extend the page. Each lesson engraving carries its own paper under the ink, so the background is unchanged through a fade. When space is tight, sign-in can scroll and lesson words can scroll above Next.

## Type

- `--read` Redaction: questions, answers, titles, lesson text. The material's voice. Sizes 25, 31, 44; line height 1.1 to 1.2; tracking about -0.01em; `text-wrap: balance`. Body lesson text 19/1.5.
- `--ui` Geist: every control and note. 17 for inputs and buttons, 16 body, 15 secondary, 14 smallest. Inputs are never under 16.
- `--mono` Geist Mono: commands, IDs, the declaration.
- Numbers that change use tabular figures.
- Long questions step down in size so the whole screen still fits: 31 → 27 → 23.

## Layout

Phone first at 390 by 844, then 1440 by 900. Edge 20. Gaps say relationship: 2, 4, 8, 16, 24, 40. Radii 8, 12, 16 to 20 for sheets; inner radius is outer minus padding. Targets at least 44.

- **The input at the bottom is how you talk to Scry, everywhere.** In Study it is "Your answer", then "Ask about this". In the library it is "What do you want to know?". It sits above the keyboard and the home bar, and never moves when content loads.
- **Study, phone:** picture above, question below it, input at the bottom. Library and Add are two icons at the top. After answering: how it went, the answer, the parts, one sentence of why, when it returns, then Ask and Next. Everything fits without scrolling; the picture gives way first.
- **Study, desktop:** the picture takes the left side at full height; words sit on the right, vertically centred.
- **Library:** one line saying what you know, the time slider, then topics as rows of pictures. No cards, no counters, no charts.
- **Lesson:** one drawing, one or two sentences, one step at a time. Tap anywhere to go on. What someone can say about the thing itself, such as “I know this”, is in the quiet row under the main button, never in the navigation. The row keeps its height when it is empty.
- **Reciting:** every hidden word is a box of the same width, so none tells how long its word is. What they type at the bottom runs into the boxes word by word, so that what is still missing can be seen. Words that are too many stand after the line.
- **Settings:** one page, only what someone would look for, in this order: Study, Daily question, Plan, Agents, Library, Account. A switch moves at once and moves back if the change did not go through. What loads later opens in a sheet or sits at the end, so nothing shifts.
- Words fade out under the arrow at the top of a page; nothing runs through it.
- On a sheet in the dark, a field is a step lighter than the sheet.
- No page has more than one primary button.
- No eyebrows, subtitles that repeat titles, helper text under obvious things, badges, dividers between everything, or boxes inside boxes. If a layout needs a caption to make sense, fix the layout.

## The map

One surface, no frames. Distance decides what is drawn: from very far a topic is a pinch of grains with its name lying across it; closer, small engravings with the name above; closer still, each idea's own name. Ideas in a set or a text stand in rows, as on a page. Everything else is a honeycomb with what the rest depends on in the middle, one honeycomb for each chapter of a book.

A dotted trail leads from an idea to what rests on it, and stops short of any picture in its way. Choosing an idea dims everything it has nothing to do with. The camera flies in one curve: out, across, in. A mouse wheel zooms, two fingers on a trackpad move, a pinch zooms, and the middle of the screen never leaves the map. Names are measured before they are placed; one that does not fit is not shown.

On a dark page a grain is faint and light is built up from many of them. At full strength the shading burns out.

## Motion

- `--out` for things arriving or answering you, `--inout` for things moving across the screen, `--drawer` for sheets. Never `ease-in`, never `transition: all`, never from `scale(0)`.
- Controls: press to 0.97 in 120 ms. Menus and popovers 160 ms from the thing that opened them. Sheets 320 ms, draggable, following the finger. Nothing in the interface over 320 ms; only grains and lessons take longer.
- Nothing started from the keyboard animates in the interface. Grains still move.
- Anything can be interrupted and retargeted. No waiting for an animation to finish.
- Zero layout shift between waiting and loaded.
- Reduced motion: grains and drawings cross-fade in place; nothing drifts.
- Hover styles only with `(hover: hover) and (pointer: fine)`.

## Engraved lessons

Scenes with people, animals and things are engravings: dense black lines on white paper, and vermilion on the one thing the step is about. No frame, no lettering. Drawn as SVG they looked poor, so SVG is for diagrams whose parts must move exactly.

A lesson is one scene. Each step is drawn from the one before, so people keep their faces and clothes. The next is laid over the last in 450 ms. Night has its own engraving, white lines on black: a negative turns faces inside out. Where there is none yet, the one by day is shown in the dark as if by lamplight, dimmed and fading out at the edge. The paper is the page, never a box.

`scripts/scenes.mjs` draws, checks and ships them, and its `eval` says how well the checks work. They ask seven things: the style, no frame or lettering, whether the picture is true, whether the right thing is red, sound anatomy, nothing that could be blood, and the same person as before. Someone still looks at every picture before it ships with a starter. `test/scenes` holds the ones that were kept and the ones that were rejected.

Lessons Scry makes for a person's own topics are drawn the same way, with the same words and checks (`src/server/lesson/engraving.ts`), by a cheaper model and with nobody looking. So they have three or four steps, and all of a lesson's night versions are drawn at once, on one sheet. Style counts for little in the check, because it raised most of the false alarms and never caught a bad picture. Doubt has one picture in a lesson drawn again. If one cannot be shown at all, the lesson is drawn as SVG instead. The words can be read from the start, beside the idea's own picture, and each engraving takes its place in the same square when it is there.

## Drawn lessons

SVG on a 400 by 400 square, painted only by class, so every drawing belongs to the same hand and follows the theme:

`ink` outline 3.5 · `fine` outline 1.5 · `dash` broken line, for what is not there · `solid` filled ink · `soft` engraved tone (dots) · `paper` filled background · `spot` filled accent · `spot soft` tone in the accent · `spot-line` accent outline · text `label` 17, `word` 30 in the reading face for words, numbers and formulas that are themselves the drawing, `spot-text` · motion `flow` (grains run along the line), `pulse`, `rise`, `sink`, `jitter`. They combine: `soft ink`, `fine spot-line`.

From 640 px wide the lines are 2.4 and 1.1, the grain is finer and the labels grow less than the drawing. At 250 px or less there are no labels. Making a thing larger never makes its line thicker. Labels stand upright on empty paper beside their thing, and their letters are never spaced: Safari would then draw them over each other.

Elements that keep their `id` glide to their next place in half a second and can be interrupted. A shape whose commands match bends into its next form. New ones fade in, missing ones fade out. The first drawing draws itself. A swipe moves the scene with the finger. Short strokes show how far along you are. A guess is a beat of its own, and the next drawing answers it. The space for the words fits the longest step, so the drawing never jumps.

The accent marks what the idea is about, the same thing in every step, and stands only for something of its own colour. The words never point at a thing by its drawn colour.

A lesson of a few words is set as large as a title. A line of a text is the largest thing on its screen, in the reading face. The line before it stands above at about half the size and quieter. A note about the line is under it in the interface face, small and quieter still, so that neither is taken for the line.

## Sound and touch

Off with one switch, and silent when the phone is. Made in code, no files: a grain rustle as dust gathers, two soft wooden notes when it clicks, one low note for a miss. Haptics follow the same moments. Never on navigation.

## Words

- Plain, short, warm, exact. Second person. Sentence case. No exclamation marks.
- Buttons are verbs of one or two words: Next, Ask, Hint, Start now, Undo.
- Say what happened and what happens next: "Back in 5 days", "Again in a few minutes".
- Outcomes are spoken as "Right", "Close", "Not yet". Never "Incorrect", "Oops", "Great job".
- Never explain the software, the science or the algorithm unless asked. Never mention cards, decks, stability, intervals or models in the main flow.
- Errors say what to do: "That page would not open. Paste its text instead."
- A notification has the topic as its title and the question as its text, and nothing else.
- What is left of a month is said in words ("about a third"), never as money or tokens.
- In a list say only what is unusual: "Reads only", not "Reads and writes" on every row.
- Never leave planning notes, placeholders or implementation words in the product.

## Terminal

`scry study` is the same session in text. The picture waits as dust in braille dots, in the topic's colour, and gathers with the parts someone had. A finished question leaves one line, without its answer. The end shows the pictures of the day. A number picks a choice at once.

## Accessible

Contrast at least 4.5:1 for text. Everything works from the keyboard with number keys, Enter, Space, arrows and Escape; no letter shortcuts, because keyboards differ. Pictures have alternative text once they may be seen, "Hidden until you answer" before. Outcomes are announced. Focus is visible and moves to what is new.
