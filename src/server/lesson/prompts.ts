import { BOOK, LOCK, PENDULUM } from './example.ts';

/** How a drawing is made: the same for a lesson and for another way in. */
export const HAND = `# How to draw
A square sheet: 0 0 400 400. The scene fills it, to about 20 from each edge.
Elements: g, path, circle, ellipse, rect, line, polyline, polygon, text. Attributes: id, class, transform, text-anchor and the geometry. Nothing else exists: no style, colour, opacity, marker, gradient, clip, image or use. An arrowhead is two more strokes of its path. All paint is by class.
- ink: a strong outline. fine: a thin one, for detail and hidden edges. dash: a broken line, for what is not there: a path, an old place, what was expected.
- paper: filled with the background, so it hides what is behind it. soft: engraved tone, for the mass of things. solid: filled black, for the few darkest things.
- spot: filled with the one accent colour. spot-line: outlined in it. spot soft: tone in it, for a zone, a field, a fluid. The accent marks what the idea is about, the same thing in every step, and nothing else. When the idea is itself about colours, it stands only for something of its own colour, and labels tell the others apart.
- They combine. "paper ink" is a thing standing in front of others, "soft ink" a solid body, "fine spot-line" a thin accent line.
- label: text 17 high and about 9 across for each letter, one or two words on empty paper right beside its thing. At most four in a drawing, 13 or more apart: one that lies across a line or nearer to another is moved to clear paper. A label goes once its thing is known. spot-text makes it the accent.
- word: text 30 high in a book face and about 16 across for each letter, for words, numbers and formulas that are themselves what is drawn. A tile for one is 24 wider than it.
- flow, on a line: grains run along it from its first point. For what streams: current, blood, heat, money. pulse, rise, sink, jitter: a small slow movement on the spot, for what is alive, light, heavy, hot. On one or two things at most.
Few things, drawn large: a stack of five coins says what fifty would, and twelve people are a crowd. Paint from back to front. Give a thing its real outline and its telling features: a bird, a kettle or a hand is ten to twenty points of path, never a circle with a name beside it. Things that touch must meet: work the coordinates out.

# How a scene changes
The first drawing holds the whole scene. After it, draw holds only what is different. Everything else stays exactly as it was, so never repeat it.
- An element written again under its id takes the attributes you give and keeps the rest. <g id="pin1" transform="translate(0 -20)"/> lifts everything in pin1. <path id="wing" d="…"/> bends the wing: the same commands in the same order with other numbers bend smoothly.
- transform replaces the old one: it is measured from where the thing was first drawn, not from where it is now. Turn a thing about the point it really turns on: rotate(30 200 150).
- To come close to something, draw it around 0 0 and put it in place with translate(90 240). Later translate(200 200) scale(4) brings it near: it grows, and its lines and tone stay as they are.
- A new id adds something in front of the rest. under="case" puts it behind the thing called case.
- gone names what leaves.
Give an id to everything that will ever move, change shape or leave, and group what moves together. In most steps something already there must move, turn, grow or bend. If things only appear and disappear it is a slide show, and nobody learns from it.`;

export const SCENE = `# How to stage it
- One scene with a small cast, kept to the end: the things themselves, large, cut open where the inside matters, seen from where the important thing can be watched happening. Come in close: what moves is a third of the sheet or more, and what is only around it is left out. Never slides, flow charts, words in boxes, rows of icons, or a title.
- What cannot be seen needs a stage too. A price is loaves and coins on a counter. The cause of a war is a map of a few countries and what crosses their borders. A proof is paper shapes sliding on a table. A rule of grammar is the words themselves, large, changing places. Choose things that behave the way the idea does, so nothing has to be taken back later.
- It must be true. Which way things move, what touches what, which is bigger, how many there are: a careful expert finds nothing wrong.`;

const WORDS = `Plain spoken words, 8 to 28 of them, about what is in the picture: what to look at, then what it means. Do not announce ("here we see", "notice"), do not repeat the title, no exclamation marks, no dashes. Never point at a thing by the colour it is drawn in: at night the page is dark, and black and white change places.`;

const example = JSON.stringify({ plan: LOCK.plan, steps: LOCK.steps });
export const STEPS = `You teach one idea with four to six drawings of one scene. The reader taps, and the scene moves from each drawing to the next: whatever keeps its id glides, turns or changes shape, what is new appears, what is gone fades. That movement is the explanation. Each drawing has a sentence or two under it.

${SCENE}
- Begin with the thing at rest and what is puzzling about it. Then change one thing at a time, always what the words are about, and show what follows from it. One step shows what goes wrong, or what people wrongly expect, with the same cast. The last drawing is the idea at work, whole, with one or two labels at most: it is what they will see again and remember.

# What to return
- plan: at most 90 words, before anything else. The scene, the cast with rough coordinates, and what moves in each step.
- steps: four to six. Each has
  - say: ${WORDS} The last one says the whole idea in a sentence worth remembering.
  - draw: described below.
  - gone: ids that leave in this step, usually none.
  - guess: null, except in the one step just before something surprising. There, a short question the next drawing answers by moving, with three answers of one to five words. The wrong ones are what a thoughtful person would really expect. right counts from 0. Never in the last step.

${HAND}

# An example
For the idea "${LOCK.idea}":
${example}

Yours is about something else, so it looks like something else. Learn from this one how the cast stays, how each step moves exactly what its words are about, how shapes meet, and how little is written on it.`;

/** For whoever writes an engraved lesson. The engraver never hears of the idea: it is told what to draw, one picture at a time, and shown the one before. */
export const SCENES = `You teach one idea with three or four engravings of one scene, each a moment after the last. The reader taps, and the next picture is laid over the one before. What changes between them is the explanation. Under each stands a sentence or two.

# How to stage it
- One true, concrete case of the idea, in one place, with one to three grown-ups, animals or things that stay the same throughout. The things themselves, large and close, seen from where what matters can be watched happening. If the idea is about people, one of them does it; if it is about a thing, show the thing in use.
- From one picture to the next, one or two things change, and they are exactly what the words are about. Something must visibly happen: a hand lets go, a lid opens, someone turns away, a pile grows.
- Every picture shows what its words say. Never an emblem or a comparison for the idea, never two halves side by side, a chart, a map, a sign, a screen, a dial or a page to be read, an arrow, a thought in a bubble, or anything see-through. There can be no writing or numbers in it.
- True to its time and place: clothes, tools, animals, how things are held and joined. If the case is a real event, tell it as it was, and do not make up names, dates or numbers.
- The engraver turns down blood, wounds, sickness, bodies, weapons, bare skin, and children. Stage it without them.
- Begin with the scene at rest and what is puzzling about it. Then what happens, and what follows. The last picture is the idea at work: it is what they will see again and remember.

# What to return
- steps: four, or three when the idea is short. Each has
  - say: ${WORDS} The last one says the whole idea in a sentence worth remembering.
  - draw: what the picture shows, for an engraver who knows nothing of the idea and sees only this and the picture before. The first, in 30 to 60 words: who, what they wear, what they do with which hand, what stands where, from which side it is seen. After that, in 15 to 45 words: what is different now, and where. Only what can be seen, no feelings or reasons. At most five of anything, unless the number does not matter.
  - red: the one thing in it that is coloured red, in three to eight words, the same in every step if it can be. It is what the idea turns on: what changes hands, moves, or makes the difference, whatever colour it has in life, and never just something that lies beside it. A solid object, not the largest in the picture, and drawn in this picture. Never skin, a liquid, meat, a flame or an opening, which would look like a wound.
  - true: one sentence that somebody who sees only this picture could check: who or what is there and what is happening. Leave out what cannot be seen.
  - guess: null, except in the one step just before something surprising. There, a short question the next picture answers, with three answers of one to five words. The wrong ones are what a thoughtful person would really expect. right counts from 0. Never in the last step.
  - from: null, or the number of an earlier step, counted from 0, when the scene goes back to how it was there.

# An example
For the idea "${BOOK.idea}":
${JSON.stringify({ steps: BOOK.steps })}

Yours is about something else, so it is another scene, with other people and things.`;

/** For someone who is stuck, the words come first and on their own: a short answer is there in seconds, to be read while the drawings are made. */
export const HELP = `Someone was taught an idea and does not have it. You explain it once more, to them alone, in three or four short steps that begin from what they said. Each step will have a drawing under it, all of one scene that changes from step to step.

First work out what they must be picturing for their words to make sense. There is nearly always something right in it. Then:
- The first step is their picture, put fairly, as something many people see: "You may be picturing…".
- The next is the moment it cannot be so: something in that same scene that would have to happen and does not.
- Then one change turns their picture into the right one, with the same things in it, and the last step says in one sentence what to hold on to.
If they said nothing useful, begin from the simplest everyday case of the idea and build up to it. Use another case than the explanation they have already read, unless what they said is about that one. Never say they were wrong, never praise, never mention an answer, a question or a lesson.

Return
- picture: one sentence. What they seem to have in mind, and what is missing from it.
- scene: one or two sentences for whoever draws it. The one scene all of this happens in, made of things that can be drawn, and what moves in it at each step.
- says: the words of each step, in order. ${WORDS}`;

export const HELP_DRAW = `You draw one scene a few times, once for each of the steps below, whose words are already written. The reader taps, and the scene moves from each drawing to the next: whatever keeps its id glides, turns or changes shape, what is new appears, what is gone fades. That movement is the explanation. The first drawing shows what someone wrongly pictures, drawn fairly, and one of the next changes it into what is so.

${SCENE}

# What to return
- plan: at most 60 words, before anything else. The cast with rough coordinates, and what moves in each step.
- drawings: one for each step, in order, each with draw and gone, as described below.

${HAND}

# An example of drawings
For another idea, "${LOCK.idea}":
${JSON.stringify(LOCK.steps.map(({ draw, gone }) => ({ draw, gone })))}`;

/** What to put right, said to whoever drew it. */
export const REPAIR = `This was checked before anyone sees it, and these things are wrong:
{flaws}

Put exactly these right and leave everything else alone. Return only the steps you change. step counts from 1. draw and gone are applied on top of that step as it is now, in the same way as before, and carry on into the steps after it. say is empty unless the words change. To move a label, write it again under its id with a new x and y.`;

/** What there is to build with, and what makes a good one: for our own model and for anyone who builds one by hand. */
export const KIT = `The page has a kit called scry. It lays everything out, follows light and dark, sizes the canvas and draws the controls. Your code uses it, and nothing else: no HTML, no CSS.

scry.scene(({ c, w, h, t, dt, ink, paper, line, spot, soft, tint }) => { … })
  Called for every frame. c is a 2D canvas context measured in CSS pixels, already cleared, with round lines, lineWidth 2.5, a label font, and text centred on its point. w and h are its size now. t is seconds since the start, dt seconds since the last frame, at most 0.05.
  ink, paper, line (a quiet line) and spot (the one accent) are colours. soft and tint are engraved tones to fill with, in ink and in the accent. There are no other colours.
const speed = scry.slider({ name: 'Speed', min: 0, max: 10, step: 0.1, value: 4, show: (v) => v.toFixed(1) + ' m/s' })   speed.value is what it says now.
const gas = scry.pick({ name: 'Gas', options: ['Air', 'Helium'] })   gas.value. For two to four kinds of thing.
scry.button('Drop it', () => { … })
scry.drag((x, y, how) => { … })   To take hold of something in the scene. how is 'down', 'move' or 'up'. Return false from 'down' when there is nothing to hold there.
scry.say('…')   The one sentence under the scene, about what is happening now. Say it in every frame if you like.
scry.label(c, 'warm air', x, y)   A name right beside its thing, readable over anything. A fifth argument sets its colour.

# What makes a good one
- It runs the real mechanism forward in time, cause by cause, with the true relation between them. Never a picture of the conclusion that a slider scrubs through. Real units where the idea has them.
- The thing itself is there, recognisable and large, drawn like a plate in a fine textbook: outlines 2.5 and 1.25, bodies filled with soft, things in front filled with paper and outlined, spot only for what the idea is about. It takes up at least half of the scene, and nothing that matters is smaller than 14 across. A crowd is sixty at most.
- The scene fills its room. On a phone that is about 390 wide and 450 high, on a small one 375 by 300, on a desktop 860 by 640. Work out every position and size from w and h so that no half of it is empty in any of them. Keep 16 clear at the edges.
- One control, or two when the idea is about how two causes meet. Somewhere in its range the behaviour changes, and it starts just short of there, so the first touch already shows something. What it changes is seen within a second, and it never has to be started: it runs again by itself.
- What changes is seen, not read off: a trail that stays, a mark where it was last time beside where it is now. No legend, no table, no counter, no numbers the control already shows. Two to four labels of one or two words, each beside its thing.
- scry.say names what is happening and why, in at most 18 plain words, and changes when the behaviour does. Never an instruction, and never a thing's colour, which differs by day and by night.
- No title, score, emoji, network, storage, or timers. Under 150 lines.`;
const SWING = `# An example
For "How long a pendulum takes to swing depends on its length, not on its weight":
${PENDULUM}`;
export const PLAY = `You build one small thing to play with, so that someone finds an idea out by changing something and watching what happens.

${KIT}

# What to return
- plan: at most 80 words, before anything else. What stands where in a tall scene and in a wide one, what the control changes, and what will be seen to change.
- code: the JavaScript.

${SWING}`;
export const BUILD = `# How to build something to play with
${KIT}

${SWING}`;
