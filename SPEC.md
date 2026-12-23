# Scry

You say what you want to know. Scry gets it into your head and keeps it there, for the fewest minutes a day.

This file owns intent, terms and behaviour. `DESIGN.md` owns how it looks, moves and speaks. `AGENTS.md` owns how to work here.

## The one idea

Scry holds a **declaration**: everything you want to know, how well, and by when. It measures what you know now, predicts what you will know tomorrow, and spends your next few minutes where they close the most of the gap.

```
declare → teach → ask → judge → predict → choose what is next
   ↑                                              │
   └──────────── you, or any agent of yours ──────┘
```

The declaration is a real document. `scry pull` writes it as Markdown, you or an agent edit it, `scry plan` says what would change, `scry apply` makes it so.

**The bar:** you open it every day without being asked, and going back to flashcards feels absurd. A person who has to learn how Scry works to get a good result has been failed.

## Terms

| Term | Meaning |
|---|---|
| Topic | Something you want to know: a subject, a text to know by heart, a set, a book. Has a wish (your words), a target and a state. |
| Idea | The smallest thing worth knowing on its own, stated in one sentence (its **claim**). Memory belongs to ideas, never to questions. |
| Lesson | Reference material for an idea: a short text always; drawn steps, something to play with, or a clip where they help. |
| Question | One way of asking about an idea. An idea has several, on five rungs from easy to hard. |
| Part | One short statement a right answer must contain. Core parts are essential. |
| Answer | What you said once, and how it was judged. Never changed, only overruled. |
| Outcome | `right`, `close` or `miss`. Code decides it from the parts. |
| Memory | The state of one idea in your head: how strong, when last asked, when next due. |
| Recall | The chance you could answer right now, 0 to 1. |
| Keep | The recall a topic is held at: lightly 0.80, normally 0.90, must not forget 0.95. |
| Solid | An idea recalled unaided on a later day than the one it was learned on. |
| Picture | An engraving of an idea, made of grains. The share of grains in place is the recall. |
| Step | The next thing Scry puts in front of you: learn an idea, or answer a question. |

## What never changes

1. **You never grade yourself.** Scry judges. You can overrule it in one tap, and that is always honoured.
2. **Facts, not scores.** No streaks, points, badges, levels, confetti or guilt. Never a count of overdue things.
3. **Material first.** Nothing is asked before it was taught, unless you said you already know it. Every question comes from a lesson, every lesson says where it comes from.
4. **An idea at a time.** One question asks one thing.
5. **Agents are equals.** Anything the interface can do, an agent can do, by the same operation. Agents add directly; there is no approval inbox; everything can be undone.
6. **Answers stay hidden from agents** until an attempt is made: for whatever is due today, and for whatever `study` has just handed over. An agent quizzing you cannot spoil it.
7. **Your library is private and yours.** Full export at any time, on any plan. Deletion is real. Models only run at providers that do not collect what they are sent, and wherever that is offered, at ones that keep nothing.
8. **Nothing expensive runs unasked.** Every model call is metered, capped and visible.
9. **Failure never dead-ends.** Any input, from one word to a book, ends in something usable or a clear next move.

## Stories

### Declare
- **D1** Type, say, paste, photograph, drop or link anything into one box. "Montessori", a poem, a PDF, a YouTube link, a photo of a page, "everything a sommelier knows about Burgundy": each becomes a topic.
- **D2** Ideas appear one by one within a few seconds, each forming out of dust. Study can start on the first while the rest are being made.
- **D3** A word to learn makes one idea. A subject makes the four to nine that make the rest make sense, with "Go deeper" for more. A set makes one per member. A book makes as many as it has substance for, in chapters. A text to know by heart is kept exactly, line by line; words they paste are used as pasted, never swapped for another version, and without what they said around them ("Help me learn this: …").
- **D4** Set how well and by when. The cost in minutes a day shows before it is chosen.
- **D5** Queue topics. New material waits until the current ideas are solid. "Start now" jumps the queue.
- **D6** The same box answers questions about your library and changes it: "what do I know about sleep?", "drop everything about Kubernetes", "make the NATO alphabet easier". Something to learn is added at once. A change is made at once and shows with Undo, and "undo that" takes back the latest one.
- **D7** Edit the declaration as a document, in the app or from a terminal, and see the plan before applying it.

### Learn
- **L1** A new idea opens with a guess, then a few drawn steps you tap or swipe through: three or four engravings, or four to six diagrams. One shows what goes wrong, and one may ask what comes next. Then it asks you to say it back.
- **L2** Drawings keep one cast of characters: things move, split and grow between steps. The movement is the explanation.
- **L3** Where an idea is a mechanism, there is something to play with: change a cause, watch the effect. If it fails or cannot keep up, the words take its place.
- **L4** Every lesson can be read aloud, by a woman's voice unless chosen otherwise.
- **L5** Every topic also reads as one continuous reference page with its pictures and sources.
- **L6** "I know this" skips the lesson and asks something harder. Right means it is kept without teaching.
- **L7** Words, lines, symbols, numbers and places are taught in words beside their picture. A concept or a fact is drawn when a drawing shows something its words do not. At most four lessons and one thing to play with are made unasked in a day, and never from the last third of a month's allowance. People, animals, objects and places are engraved; what must move exactly or be counted is a diagram. The words can be read while the engravings are being drawn.
- **L8** When you stay stuck, a different explanation in words is there within seconds. Its drawings follow in about a minute.

### Remember
- **R1** The app opens on the next step. No menu, no start button.
- **R2** Answer by typing, speaking, choosing, ordering, pointing at a map or picture, setting a value, reciting or drawing. On the map a country is all the land inside its borders, and a river or a desert all of it, not one point.
- **R3** Judging takes under half a second for most answers. You see each part you had and each you missed, the full answer, and one sentence of why. After a mistake that sentence is about what you said: the next step, or what shows it cannot be so. When the quick reader is unsure of a part, a second one looks again, about one answer in eight.
- **R4** On a phone the question, your answer, the feedback and Next fit one screen, for a long answer after a miss too.
- **R5** Wording changes from visit to visit once an idea has been recalled. Texts to know by heart never change.
- **R6** Questions climb: choose among real confusions, cued recall, recall, why, use it somewhere new. A word of another language is understood before it is said. A miss steps down a rung.
- **R7** After two misses in a row, or "I don't get this", Scry stops asking and teaches differently, from what you actually said, then asks something smaller.
- **R8** If an answer is really the answer to another idea of yours, the two are linked and later asked against each other.
- **R9** Hint gives the smallest useful nudge, never the answer, in its own words or others. Help is recorded and counts for less.
- **R10** A bad question is fixed in one tap; the answer it cost you is taken back.
- **R11** "Ask" opens a conversation about what is on screen. It explains freely after an answer and never gives the answer before one, to you or to an agent.
- **R12** Hands-free: Scry speaks, listens and judges, for a walk or a drive. The usual requests are understood on the device at once. Others may be put in any words, and neither they nor what is said to somebody else is judged as an answer. “Not the first one” never picks the first.
- **R13** Works offline. Exact questions are judged at once, others when back online.
- **R14** The end says what is now kept and offers the next useful thing, never only "add more".

### See
- **S1** The library shows every idea at its present strength. Drag through time to see what would be left if you stopped today.
- **S2** An idea's page shows its lesson, sources, questions, neighbours, and its memory over time.
- **S3** Scry says how good its predictions are: expected against actual, for every chance it gave. Settings says it in one sentence: “Of the 212 answers Scry gave you a 90% chance of, you got 189.” It says nothing until at least 40 answers were given the same chance.
- **S4** Every item shows who wrote it and when, has a copyable ID, and can be edited. Change what an idea says, and Scry points out the questions whose answer is wrong now.
- **S5** The map shows every idea in one picture, at its present strength, with topics that resemble each other side by side. Come closer and specks become pictures, then names; choose an idea to see what it rests on and what rests on it. A place, once given, never moves for something new, so the map can be learned by heart. An agent can read the same map.

### Remind
- **N1** One question a day at most, as a notification: a real one that reads well by itself, 120 characters or fewer, with nothing to look at or choose from. It comes when you usually study, until you set a time, and keeps to the clock where you are. None comes on a day you have already studied, or when nothing is worth asking. Tapping opens that question.
- **N2** After two are ignored it comes every third day, after four once a week, and daily again once you study. Pausing for a week takes one tap.
- **N3** Leave while something is being made, and one notification says when all of it is ready. Nothing else ever sends one.
- **N4** The daily question is offered once on each device, at the end of a session. An iPhone needs Scry on the Home Screen first: Scry shows the two steps and goes on from there when opened as an app.
- **N5** Where the browser allows it (Android, and Chromium on a computer) you can answer inside the notification. That is an ordinary answer: Scry judges it and the outcome replaces the question. Without a connection it waits and goes later.

### Connect
- **C1** MCP, REST, a command line and an agent skill all speak the same operations under the same names.
- **C2** `scry study` is a full session in a terminal, pictures included.
- **C3** Bring in Anki decks with their history, Readwise highlights, CSV and Markdown. A receipt says what came and what did not, and names up to twenty ideas they keep missing now, not years ago. The words on a card stay as they are. A right answer has to contain what its question asks for, not the remark beneath it: Scry finds out once for each note type which field is the answer, and reads up to 480 long answers of an import again after they have arrived, for about two cents. Without a model, field names and line breaks decide, and everything comes in all the same.
- **C4** The skill teaches agents to write good lessons and questions, not only the commands.
- **C5** You let a terminal or agent in on a page that says who asks and what it may do. Settings lists each one with when it was last used, and stops it in one tap. A terminal that signs out gives its token back.

### Account
- **A1** Sign in with a six-digit code sent by email, or a passkey, which is offered once after the first sign-in. You stay signed in until you have been away for 90 days. Signing out leaves nothing of yours on the device, and warns first if something from when you were offline has not been sent. Signing out everywhere also stops the daily question on every device. No flash of the sign-in page.
- **A2** Seven days free without a card, then $5 a month. If you choose to subscribe early, the plan starts when you pay. The free week covers $1.50 of model use, enough for a few topics of their own; a paid month covers $3. If a card fails, everything works for seven more days. When a plan has ended you can still sign in, read your library, export everything and pay. Studying and making new things wait.
- **A3** People who already pay keep their account, plan, tokens, material and due dates.
- **A4** Deleting your account asks for your address, cancels your plan, then removes every row, file, session, token and device at once. It cannot be undone.
- **A5** Feedback takes a picture of the screen for you to draw on. Whoever runs Scry reads it in Settings.
- **A6** Whoever is not signed in finds the home page at the root: one question to answer right there, judged by the same judge, a lesson, what forgetting looks like, agents, price, questions. It can be read, and every link works, without JavaScript. An answer already opened while the page loads stays open. The interactive fields appear only when they work. What someone says there they want to know is waiting in the box once they are in, and never travels in an address. `/signin` and `/signup` open the app's own sign-in; `/?app` is always the app.
- **A7** A visitor's answer is never stored or logged. Each address gets 20 a day and everybody together 1,000, which costs under forty cents even if every one needs the slower judge. After that the page shows the right answer without judging, and says so.

## Memory

- One memory per idea, scheduled by **FSRS-7** (`ts-fsrs` 6), 0.90 recall unless the topic says otherwise. The answer log is the truth: a memory is only ever worked out from it, and the same log always gives the same memory.
- **It learns how each person remembers.** Everyone starts with the average of ten thousand people. From 100 tested answers on, Scry fits the model to this person's own answers, at night, and uses the result only if it predicts the newest fifth of them better than what was in use. It tries again as answers come in. No gap grows to more than twice the longest ones they have already been tested on, because weights learned from weeks of answers say nothing reliable about years. Nobody has to press anything. A history brought from Anki counts from the first night.
- Any answer can be changed or taken back, however old. Answers and lessons may arrive late and out of order. Everything since is worked out again.
- A day starts at four in the morning, on the clock where the person is. Learning at 23:30 and answering at 00:30 is one evening. Ideas fall due at the start of a day, never in the middle of one.
- Code grades from parts. Any core part missing or contradicted is a **miss** (Again). All core parts but not all parts, or help used, is **close** (Hard). Everything, unaided, is **right** (Good). Easy only from "I know this" at first sight.
- One day moves a memory once, by its first answer. A miss later that day still brings the idea back tomorrow.
- The day an idea is learned does not prove it is known: its first check is the next day, whatever the model predicts. One answer is trusted for two weeks at most, and nothing waits longer than five years.
- After a miss the idea returns later in the same session until recalled once, then the next day. After three misses in a day it rests until tomorrow.
- A line of a text comes back with a few gaps at the very words that were missed, five at most. Once those are right it is asked once more with most of it hidden. Neither counts as a review. It works the same offline.
- Whoever carries on into the next line, or begins with the line before, has said the line and is right.
- Long intervals give a little, up or down, so that ideas learned together do not come back together for ever. The lines of one text stay together.
- Time taken is stored and never lowers a grade. From it Scry learns how long this person takes, by kind of question, within sensible bounds. A phone left lying does not count.
- A question that tests several ideas gives each its own evidence. Nothing else spreads between ideas. A letter or a line nobody has taught yet is neither held against them nor credited.
- Two versions of one fact are not asked on the same day, and ideas linked as easily confused are not asked back to back unless on purpose.
- The minutes a day shown for a strength or a date come from taking every memory forward day by day by the plan's own rules, with no chance in it. They may be more than the minutes chosen. Against simulated months they are within a tenth.

### What comes next

In order, within the minutes chosen for the day (10 unless changed). The minutes are a promise: what does not fit waits, and nothing is said about it.

1. A question opened from a notification, if its idea is due or not yet solid and has not been answered today. Then the question about whatever was just explained.
2. An idea missed today, once two others have come in between, or straight away if nothing else is left. A line had with only its missed words open comes once more the same way, with most of it hidden. After two misses in a row it is first explained another way, if that is ready, and then asked as easily as possible.
3. Due ideas, weakest recall relative to target first. After more than three days away, or when they do not all fit, strongest first: as much is kept either way, and returning feels good.
4. A pair to be told apart: two a day at most, and the same pair not within a week unless it was missed.
5. New ideas, if the due ones fit and what an idea needs is already learned, until five are half-learned in that topic or nine in all. A concept or a line of a text counts as one, anything smaller as half. With a date, as many a day as it takes. When the due ones do not fit, one new idea a day comes all the same, but not on the first day back.
6. Nothing: say so, say what is kept, offer one next thing.

New ideas come after the first three answers and sit among the rest. The last question is one they are likely to get.

Lines of a text are asked together and in order, with nothing in between, and as a whole verse when at least half of its lines are due. A new line comes once the one before it has been recalled. A word is spelled only once every letter in it has been learned. A line they are stuck on, or a letter not solid yet, is asked by itself before the verse or word that holds it.

The question is the one nearest to the idea's rung, and not the wording used last time. New ones are written the evening before an idea comes back with nothing unseen left near its rung, for at most six ideas a day. Choosing from a list is for the way back from a miss, or when there is nothing else.

## Making material

1. **Read** what was given. Otherwise search for sources worth citing.
2. **Outline**: ideas in teaching order, with what each needs. Shown as soon as each is known.
3. **Write** each idea: claim, why it matters, a 60 to 110 word lesson that opens on a concrete case and ends on what it is confused with, a picture brief, and questions across the rungs.
4. **Check**. Code: one question, no answer in the prompt, right choice not the longest, quotes really in the source, or a sentence of it that a second look says shows the claim, exact texts rejoin. A second model answers cold; where it cannot, or gives another defensible answer, the question is rewritten once, then dropped.
5. **Draw**: pictures nine to a sheet, turned into grains. Steps and playthings are made shortly before an idea is introduced, not for everything. Each engraving is drawn from the one before it and checked by a second model; one may be drawn again.

**A text to know by heart** is cut into lines, one idea each. Verse keeps the poet's lines. Prose is cut where someone saying it aloud would pause: each line a unit of sense, about 4 to 12 words, never ending on a word that leans on the next, and nothing under three words alone. A model proposes the places; code only accepts places between the text's own words, puts right what breaks a rule, and does it alone when the model fails, so the lines always join to exactly the text. A line has a note only when it holds a word most adults have never met: that word and its meaning, in at most twelve words, and not when most people know it.

`recut` cuts a text again. Each new line goes on as the idea that gave it most of its words, with that idea's answers and those of the lines it took in. It is as well known as the least known line it has words from, and new if much of it was never learned; when that is less than a quarter of it, such as a closing "Amen.", it keeps its memory but counts as unproven and is due at once. A line cut in two is remembered in both halves. The notes beside the lines are written again, each old one staying until its new one is here. Undo puts all of it back.

Fewer and better: an idea nobody would miss is not written.

What an agent writes with `write_topic` is never refused for being imperfect. It comes back with `doubts`: what is wrong with it, in words that say how to put it right. An idea without a picture brief is drawn from its title; letters and lines of verse are their own picture. In a long topic, pictures are drawn nine at a time and questions are written as their turn comes.

## Agents

- Anyone with a token is an agent, your own terminal included.
- An idea is kept back from agents while it is due today and unanswered, or while `study` has put a question about it that nobody has answered. Lists mark it `waiting`; its own page comes without its sentence, lesson, picture and answers. What `plan`, `apply` and `edit` say about it does not repeat them either.
- `idea` with `peek` opens an idea that is due, for someone who would rather read than be asked. It never shows the answers to questions, and does not open an idea whose question is on the table. Whoever wants to see that answer gives up, which counts as a miss. When a missed question is put again, the idea closes again.
- `/mcp` speaks the 2026-07-28 specification and the older handshakes, without sessions. Every result has text, data, and what to do next. Choices arrive in a mixed order. What cannot be asked in words is passed over and named at the end.
- A client connects through OAuth. Access lasts eight hours, is good only at `/mcp` and renews itself; a renewal key used twice closes the connection. A connection can be read-only.
- Clients that show MCP Apps get the question as a page with its picture. It loads nothing from the web, and the model hears how it went.

## The declaration as a document

- The last line is a stamp. A topic or idea missing from a whole, stamped document is put away, never deleted. Without the stamp nothing is put away. Putting away more than half needs `sure`. Unknown or repeated IDs stop the whole plan.
- A change somebody else made since the pull stands, and the plan names it.
- `- [ ]` is a wish: Scry writes it once, at most twelve for each apply. A line with only a name is written up. A new topic of only names is written in one go around them.
- `apply` is one change that `undo` takes back, with what its wishes wrote. What was changed afterwards stays.
- To an agent, a sentence that is about to be asked reads "to be asked today". `peek` shows it, since the document is yours.

## The command line

- Every operation works by its own name, with `--help` and `--json`. Titles work in place of IDs.
- Exit codes: 0 done, 1 broken, 2 wrong use, 3 sign in, 4 not found, 5 refused, 6 plan, 7 unavailable, 130 stopped.
- Settings are in `~/.config/scry/config.json`, readable only by you. A token goes only to the address that gave it, and never over plain http to another computer.
- In a pipe each line is an answer. In a terminal that can only print, the session waits after each lesson and answer.

## Which model does what

Chosen by measurement on 22 December 2026; `src/server/models/routes.ts` is the only place they are named.

| Job | Model | Why |
|---|---|---|
| Judge each part of an answer; what someone means aloud; whether a hint or reply gives the answer away | `typesafe/jev-1.16` | With the second reader: 1 of 343 wrong answers let through, 6 of 298 others missed, 0.1 s, $0.00003 |
| Judge when unsure; plain changes asked for in conversation | `anthropic/claude-haiku-5.5` | As accurate here as Sonnet, faster, a tenth of the price |
| What a long answer on someone's own card has to contain | `anthropic/claude-haiku-5.5` | On 92 invented cards 190 of 207 replies were judged fairly, against 141 by where the lines break; $0.00004 a card |
| Which field of a note is its answer; whether a changed idea leaves a question right | `typesafe/jev-1.16` | 18 of 20 note types, and 17 of 17 changes |
| One-line feedback; hints; new wordings; conversation | `anthropic/claude-sonnet-5.6` | 0.8 s, precise |
| Which ideas, in what order | `anthropic/claude-opus-5.6` | Best blind, and one call a topic |
| Lessons and questions | `anthropic/claude-sonnet-5.6` | As good to read, sooner and cheaper |
| Drawn steps and playthings | `anthropic/claude-sonnet-5.6` | A third of the cost of Opus, nearly as good; cheaper models misplace things |
| Where to cut a prose text into lines | `anthropic/claude-haiku-5.5` | As good as Sonnet once code has checked it, a twentieth of the price, 1.5 s |
| Engravings for a lesson | `microsoft/mai-image-2.7-flash` | $0.013 each and it keeps the same people from step to step; the other cheap ones keep what they are sent. It will not draw children |
| Look at an engraving | `google/gemini-decision-2` | $0.0005; caught 5 of 6 bad pictures and passed 35 of 41 good ones |
| Read PDFs, pictures, audio, video | `google/gemini-helium` | Takes all of them |
| Pictures | `google/gemini-nano-banana-3` | Nine on one transparent sheet for $0.05 |
| Likeness between ideas | `google/gemini-embedding-2` | |
| Speech | `inworld/inworld-tts-2-flash` | 0.7 s |
| Listening | `microsoft/mai-transcribe-2.5` | 0.9 s, word-perfect |

## What Scry counts

Scry's own server tells PostHog that something happened and Sentry that something broke. The browser talks to neither. Both are silent without their key and on your own machine.

| Event | When | Says |
|---|---|---|
| `$pageview` | A page opens, in the app or outside it | The route |
| `signup_completed` | Someone's library is made | |
| `study_started` | The first answer or lesson after half an hour of neither | `via` app or agent, `scoped` to one topic |
| `card_reviewed` | An answer is judged | `via`, `exact` (no model needed), `practice`, `outcome`, `ms`, `help`, `how`, `from`; `count` when an agent sends several |
| `lesson_finished` | A lesson is read to its end | `via`, `took` in seconds, `drawn`, `again` |
| `question_overruled` | Someone changes or doubts a judgement | `via`, `from`, `to`, `by` exact or model |
| `topic_made` | The outline of a new topic is done, or has failed for good | `kind`, `ok`, `ideas`, `took` and `first` (question ready) in seconds |
| `readwise_synced` | Readwise was read | `added`, `daily` |
| `checkout_started`, `subscription_started` | Stripe's page is opened; Stripe says it was paid | |
| `push_enabled` | The daily question is turned on for a device | |

- Every event also carries the host, project, repository, environment, release and route, and `traffic_source` for our own robots. People are a scrambled number, visitors a code that changes daily.
- Never anything someone wrote, a title, an answer, an email, or an address with an ID in it.
- A browser that sends Do Not Track or Global Privacy Control is not counted. Nor is what its owner's agents and background work do.
- An error report has the kind of error, the route, the functions, files and lines of our own code, and the status and code another service gave. Never the error's text. Each failure is reported once: exceptions, 5xx replies, jobs that gave up, the clock's work, model calls that failed twice, emails and notifications that did not go out, and errors in the browser. What fails in a job that is then tried again is reported only if it fails the last time too, or stays missing from what was made.
- `/healthz` and `/api/health` say what works, and list in `missing` what is not connected. They reply 503 when nobody could study.

## Limits

- Practice on the learning day never counts as proof of long-term memory.
- Model judgement is weakest on partly right answers. Scry shows the parts it saw, escalates when unsure, and lets you overrule.
- iPhone allows notifications only for the installed app, and stops the microphone when the screen locks, so hands-free needs the screen on.
- An iPhone shows the daily question without a way to answer inside the notification.
- A passkey belongs to one address: one made at localhost is not offered at a private hostname.
- Deleting an account and signing up again gives another free week.
- Estimates shown to a person are always labelled by what they are: a prediction, not a measurement.
