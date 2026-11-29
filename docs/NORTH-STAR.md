# Scry North Star: the Active Folio for your mind

> **Status: direction, not contract.** [PRODUCT.md](../PRODUCT.md) and [DESIGN.md](../DESIGN.md) are still the whole contract for what Scry does and how it feels. Nothing in this file is built, promised or to be implemented until a slice moves it into PRODUCT.md as a story with its own proof. This file says where those slices are heading and in what order.
>
> Written 2026-11-29, against `master` at `532bb85` (#531: headless `/api/v1` parity and `scry-cli`).

## Contents

1. [The thesis](#1-the-thesis)
2. [What never changes](#2-what-never-changes)
3. [Where Scry is today](#3-where-scry-is-today)
4. [The five pillars](#4-the-five-pillars)
5. [How the pieces fit](#5-how-the-pieces-fit)
6. [Staged roadmap](#6-staged-roadmap)
7. [How a stage ships](#7-how-a-stage-ships)
8. [Open questions](#8-open-questions)

## 1. The thesis

**"I know kung fu."** You tell Scry what you want to know. Scry gets it into your head and keeps it there, for the fewest minutes a day.

Scry itself is built from a Folio: PRODUCT.md and DESIGN.md state, in the present tense, what is true of the product, and a reconciler makes the running code match. The North Star applies the same idea to a person.

- **Your library is the Folio.** What you put into Scry, yourself or through your agents, is a present-tense statement of intent: "I know this."
- **Your head is the running system.** At any moment some of that statement is true and some of it is not.
- **Scry is the reconciler.** It measures the gap between what you want to know and what you know now, and spends your next few minutes where they close the most of it.

That gap is the one number the whole system serves. For each idea, the target is that you can recall it and explain it (today: a 90% chance of recall, the `retention` constant in `internal/srs/srs.go`). The actual is Scry's best estimate from evidence. The work is the difference.

The loop has five steps:

1. **Declare.** Say what you want to know: a topic, a book, notes, a thing that came up in conversation. Often an agent says it for you.
2. **Measure.** Every answer you give is judged by a model and recorded, with everything around it: how long it took, what you asked about, what you edited.
3. **Predict.** From that record and from how ideas connect, estimate what you know now, including ideas you have never been asked about.
4. **Reconcile.** Choose the next five minutes: the reviews, new cards and explanations that close the most gap per minute.
5. **Prove.** Check the estimates against what you then actually answer, in the open, and stop trusting any part that is wrong.

Today Scry does Declare and Measure well for single cards, and Reconcile with a published per-card schedule (FSRS). The pillars below add the rest.

Two shifts follow from the thesis:

- **The unit of intent is the idea, not the card.** You want to understand how TCP congestion control works. Cards are how Scry probes that. Over time Scry and your agents add, retire and reword cards to probe an idea better, and you rarely think about cards at all.
- **Agents are a normal way in.** Much of what is worth remembering shows up while you read, talk and work with your agents. They should be able to put it in Scry and read back what you know, without you opening the app.

## 2. What never changes

Scry stays calm, precise and warm. Each stage must hold all of these, and a stage that cannot is the wrong stage.

- **Five minutes.** Study opens on a card and a session fits about five minutes ([S111-1]). New machinery makes those minutes worth more; it never asks for more of them.
- **You never grade yourself, and a prediction is never a verdict.** Only a judged answer (the model chain of [S113-1], or word for word for exact texts) records a review or moves a schedule. Predictions choose what to ask and when. They never mark a card answered.
- **No spoilers.** Nothing shown while a card waits gives its answer away: no tag, link, artifact or related card.
- **The recall prompt stays quiet.** One card, one field. Everything in this file appears after the answer, behind a closed disclosure, on another page, or not at all.
- **Facts, not scores.** Scry reports what it has stored and how sure it is, in words. No streaks, points, badges, levels or celebration, ever.
- **Mine alone.** A learner's library, history and everything derived from them are private, exportable in full, and gone when deleted.
- **The same rules, whoever asks.** The page, the API, the CLI and any later interface run the same code and are held to the same limits ([AX-1]).
- **Costs are covered and said.** Every model call draws on the allowance once. Nothing expensive runs unasked.
- **One small service.** One Go service, SQLite, server-rendered pages. External services sit behind small interfaces with test fakes. `go test -count=1 ./...` stays fast.

**Never, at any stage:** classrooms, streaks, points, sharing, social features, public decks.

## 3. Where Scry is today

What each pillar can build on, read from the code at `532bb85`.

**Agents.** `/api/v1` has 22 route patterns (`internal/web/server.go`) covering the library, study, Ask Why?, export and the starter shelf. `scry-cli` (`cmd/scry-cli`, `internal/cli`) wraps all of them with `--json` and named exit codes. Tokens are made in Settings (`agent_tokens`). Gaps: there is no MCP server. Tags and resources can only be set when a card is added through the API (`POST /api/v1/items`), and idea links only when cards are added or drafted; nothing changes them afterwards. Bridge cards are read-only through the API ([AX-1], "Next slice"). An answer sent through the API is stored as `via = 'typed'`, so the record cannot tell an agent from a person.

**Structure.** A card (`items`) belongs to exactly one idea (`idea_id`). Ideas nest one level (`ideas.parent_id`), and each top-level idea is a deck ([S111-1]). `idea_links` joins two ideas with no direction and no kind. `item_tags` holds free-text tags on cards, written only through the API. `item_bridges` records that one card is a prerequisite of another and holds the parent until the bridges are answered. Related cards are worked out from these tables without a model ([S139-2]).

**Record.** `reviews` is one row per judged answer and is never rewritten: the answer, verdict, reason, judge, typed or spoken, practice or scored. `first_presentations` records the day a new card was first shown. `usage` records model cost. Not recorded: how long an answer took, edits (an edit overwrites the card), Ask Why? (kept only in an in-memory cache, `internal/app/explain.go`), snoozes (only `due_at` moves), which resources were opened, and who made a change.

**Prediction.** Scheduling is FSRS-4.5 with its default weights (`internal/srs`), one memory state per card (stability, difficulty). Retrievability orders the due queue (`internal/app/interleave.go`). Nothing is fitted to the learner, and no card's history informs another's: a card never reviewed reads as 0 however much you know around it.

**Material.** `learning_resources` attaches resources to a card or an idea: `explainer`, `article`, `video`, `diagram` or `link`, each a title with a URL, a plain-text body up to 1,000 characters, or both. They are added through the API only, shown as text and plain links in a closed "Related & resources" disclosure after the answer, and never fetched, embedded or played ([S139-2]). Ask Why? returns one or two sentences. Scry generates nothing else.

## 4. The five pillars

### Pillar 1: Agents as first-class curators

*Foundation live in #531.*

Your agents (Kaylee, Maren, Enkidu and whoever comes next) are a primary interface to Scry, equal to the app. An agent can read what you know and where you are weak, add what came up in a conversation or an article, link it to what is already there, prune what has gone stale, and run a recall session inside a chat. The app remains the clean reference interface for daily recall.

What this takes beyond #531:

- **An MCP server**, so an agent can use Scry as a tool without shelling out. It is a third thin client of the same `/api/v1` code, beside the page and `scry-cli`, with the same token rules.
- **Full parity on the library and on study.** Everything a person can do to cards, ideas, tags, links, bridges and resources, an agent can do, after creation as well as at it.
- **Three things stay with the person on purpose:** signing in, money (the card, top-ups, cancelling) and delegation (making and revoking tokens). An agent must never be able to spend your money or mint its own access. This narrows "every human action" deliberately; see [Open questions](#8-open-questions).
- **Attribution.** Every change records who made it: you in the browser, or the token by name.

How we would know: an agent can take a conversation, add three ideas with their links, and tomorrow's session includes them, with no person touching the app. A test fails whenever a library or study action exists in the browser without an API route.

### Pillar 2: Tags, categories and an idea graph in place of rigid decks

A deck is a silo: one card, one place. Real knowledge is not shaped like that. "Bayes' rule" belongs to statistics, to medical testing and to your reading of one particular book, and it rests on conditional probability.

- **Many tags, on cards and on ideas.** An idea can be in several categories at once.
- **Views instead of decks.** A view is a saved question about your library ("statistics", "everything from this book", "weak this month"). Today's decks become views with the same cards, so nothing is lost. A card in three views is still one card with one schedule. Scry can also offer views it finds itself: clusters of ideas that are closely linked.
- **Edges with a kind.** Today's undirected link becomes one of three: *related*, *prerequisite* (learn this first) and *transfers* (knowing this should help with that). Prerequisite and transfer edges have a direction.
- **Automatic cross-linking.** When an idea arrives, Scry and your agents link it to what it touches. Links apply at once and can be undone in one step. There is no approval queue ([S106-4] retired the Inbox and it stays retired).

Scry's product word stays **idea**. This file says "concept" nowhere else, and neither should the interface.

How we would know: every existing deck opens as a view with identical cards in identical order, and a session planned over an untagged library is the same before and after. A card reached through two views is scheduled once.

### Pillar 3: A universal interaction ledger

Scry cannot estimate what you know from verdicts alone. A correct answer after two seconds and one after forty are different evidence. So is a card you edited after missing it, an explanation you asked for, a resource you opened or skipped.

The ledger is one append-only stream of events per learner. Each event says when, who (you, or a token by name), what kind, and which card, idea, session or review it concerns:

- a card shown, and the answer to it, with the time between;
- practice attempts, snoozes, removals and restores;
- edits to a card, with the text before and after;
- Ask Why? and the explanation given;
- bridges drafted, accepted, mastered and released;
- a "Related & resources" disclosure opened, and each resource opened or left;
- every change made by an agent;
- later: each prediction made, and each artifact generated.

Rules: events are never rewritten. `reviews` stays the record of verdicts and events point at it rather than copying it. The ledger is the learner's own: readable through the API, included in the export, and deleted with the card or account it describes. It holds no token, and no answer text that is not already in `reviews`.

This pillar ships first, because it is the only one with lead time. A response time that was not recorded can never be recovered, and Pillar 4 needs months of events before it can be trusted.

How we would know: replaying a learner's events onto an empty library rebuilds every card's text and schedule exactly.

### Pillar 4: Predictive mastery and transfer

With the ledger and the graph, Scry can estimate, for every idea and card, the chance you would answer correctly right now. That includes cards you have never seen: if you answer everything about conditional probability instantly, you probably already know the first card on Bayes' rule, and Scry should say so before asking. The estimate then drives the session: skip what you surely know, probe what is uncertain, shore up prerequisites before the things that depend on them, and offer study material where understanding, not memory, is what is missing.

This is the pillar most able to mislead, so it is held to evidence:

- **It runs silent first.** Before each answer is judged, the engine writes down its prediction. Nothing is shown and nothing uses it. Every prediction is then scored against the verdict that follows.
- **It must beat what Scry does now.** The baseline is today's FSRS retrievability for reviewed cards, and the learner's plain average for first presentations.
- **The bars are set before the data is looked at**, in the slice that ships the stage. Proposed bars:
  - *Calibration:* lower log-loss and lower Brier score than the baseline on answers held out by time (fit on the first 80% of a learner's history, score on the last 20%), and a calibration error of at most 0.05 (of answers called "80% likely", between 75% and 85% are correct).
  - *Transfer:* on first presentations (cards never shown, so a naturally held-out quiz), a Brier score at least 10% below the plain-average baseline. A deliberate held-out quiz confirms it: cards in a cluster are withheld, predicted, then asked.
  - *Minutes to mastery:* with ideas assigned at random to the new scheduling or to FSRS for the same learner, the new arm reaches the same recall at a 30-day check (within 2 points) in at least 15% fewer minutes of study, counted from the ledger.
- **If it misses a bar, it does not act.** Scheduling stays FSRS and the estimate stays hidden.
- **It reports its own record.** Anywhere an estimate is shown, its track record can be read too ("of answers called 80% likely, 78% were correct").

Constraints: the predictor is a small statistical model that runs inside the service, with no model call per card and a fixed fixture in tests. It may use any signal to predict; the rule that no heuristic decides correctness is about judging, and judging does not change. It learns from one learner's own data. An estimate is shown as a plain statement with its evidence ("Likely known: about 9 in 10, from 14 answers on 3 related ideas"), never as a score to raise.

### Pillar 5: Generated material for understanding

Some gaps are not forgetting. You miss a card three times because you never understood the idea. More recall will not fix that; a good diagram might.

For an idea, or for one specific gap shown by a miss, Scry and your agents can attach material made for it:

- a crisp diagram or visualization;
- a distilled explanation, longer than Ask Why?'s two sentences;
- a mnemonic, in words or as a few seconds of audio or music;
- a short explanatory animation or video;
- curated outside links.

Rules:

- **Optional and out of the way.** Material lives where resources live now: after the answer, in a disclosure closed until opened, and on the idea's page. Never on a waiting card, never autoplaying, never in the way of "Next card".
- **Grounded.** Each piece names the cards and sources it was made from and says nothing they do not. One press removes a piece that is wrong.
- **Fast or absent.** Made when asked for, kept once made, and never blocking study.
- **Paid for honestly.** Generated by Scry, it draws on the allowance like a draft, with the cost class said first. Attached by an agent that made it with its own tools, it costs the allowance nothing.
- **Served by Scry.** Generated media is stored by Scry and served from its own origin. Outside links stay plain links that Scry never fetches, embeds or plays.
- **Earned.** Each kind of material must show, from the ledger, that people who open it do better on the next review. A kind that does not is removed.

Cheap, checkable kinds come first (text, SVG diagrams), then audio. Video is last and ships only if the earlier kinds have shown a gain.

## 5. How the pieces fit

```mermaid
flowchart LR
  You([You]) -->|study, five minutes| App[Scry app]
  You -->|talk, read, work| Agents[Your agents]
  Agents -->|MCP, CLI, API| API["/api/v1"]
  App --> Core[One set of rules]
  API --> Core
  Core -->|every interaction| Ledger[(Interaction ledger)]
  Core -->|ideas, tags, edges| Ideas[(Idea graph)]
  Ledger --> Predict[Predictive mastery]
  Ideas --> Predict
  Predict -->|what to ask, when| Core
  Predict -->|where understanding is missing| Material[Generated material]
  Material -->|after the answer, on request| Core
  Ledger -->|scores every prediction| Predict
```

Pillar 1 widens the way in. Pillar 2 gives knowledge its shape. Pillar 3 records what happens. Pillar 4 turns the record and the shape into an estimate and a plan. Pillar 5 acts on the gaps that review alone cannot close. The ledger closes the loop by scoring every prediction and every piece of material against what you actually answered next.

## 6. Staged roadmap

Five stages, each shippable alone, in dependency order. Stage 1 starts right after #531. Table and route names are proposals for the slice to settle; the capability, the proof and the exclusions are the point.

### Stage 1: The interaction ledger

**Capability.** Everything a learner or an agent does is recorded as an event. A learner can read and export their own events. An agent can read what happened since it last looked.

**Surface.**
- A new additive table, `events`: `id`, `user_id`, `at`, `actor` (`learner`, or `token:<name>`), `kind`, optional `item_id`, `idea_id`, `session_id`, `review_id`, and a small JSON `data`. Written in the same transaction as the change it describes. Added to `userTables`, so export, per-user restore and the privacy tests cover it.
- Response time measured by the server from the moment a card is put on screen to the moment its answer arrives. Through the API, the time between `GET /api/v1/due` and `POST /api/v1/reviews`, marked as such.
- Ask Why? explanations stored, not only cached.
- `GET /api/v1/events?since=&kind=&item=&limit=`, and `scry-cli events`.
- No change to any screen.

**Proof.**
- By test: each state-changing route, page and API, writes exactly one event of the expected kind in the same transaction, and a failed request writes none.
- Replay: applying a learner's events in order to an empty library rebuilds every card's question, answer, idea and FSRS state (stability, difficulty, reps, lapses, due) exactly.
- On a running server: a headed session that waits 7 seconds before answering records 7 seconds, give or take one. A second learner's token gets `404` for the first learner's events.
- Cost: answering a card is at most 5 ms slower at the 95th percentile, and `go test -count=1 ./...` stays within 10% of its time before.

**Out of scope.** Any analytics page, chart or summary. Any use of events to change scheduling. Tracking outside Scry's own origin. Events about billing or sign-in.

### Stage 2: Agents complete the job

**Capability.** An agent can do everything a person can do to a library and in study, through MCP as well as the CLI, and every change says who made it.

**Surface.**
- `scry-cli mcp`: an MCP server over stdio, a thin client of `/api/v1` like the rest of the CLI, one tool per command. No new server port, no new way to authenticate.
- The gaps [AX-1] names: bridges (draft, accept, release) and linking or unlinking ideas after their cards exist.
- Curation after creation, new for people and agents alike: add and remove tags and resources on an existing card or idea; create, rename and move an idea.
- Drafting through the API (it draws on the allowance as Create does), file import, and the study profile.
- Each token's changes carry its name in the ledger.

**Proof.**
- A parity test walks every route in `internal/web/server.go` and fails if a library or study action in the browser has no declared API route. The only exemptions are the listed ones: sign-in, billing, tokens, appearance, voice input.
- On a running server: an MCP client lists the tools and drives the same loop as `scripts/verify-cli.sh` (add, link, tag, due, review, explain, edit, bridge, remove, restore). The tool list matches the CLI's commands one for one.
- Headed, as `scripts/verify-ax.mjs` does now: each change an MCP tool makes shows in the Library, and the browser's Study is on the card the agent was told is next.
- By test: a token still cannot reach billing, sign-in or token routes, through any interface.

**Out of scope.** A hosted MCP endpoint with its own sign-in. Agents spending money or minting tokens. Scry running agents of its own. Multi-user or shared access.

### Stage 3: Tags, views and typed edges

**Capability.** A learner or an agent can tag any card or idea with several tags, study or browse by any view, and say that one idea is a prerequisite of another or should transfer to it. Decks stop being the only shape.

**Surface.**
- `idea_tags` beside today's `item_tags`. Tags become editable in the Library, not only through the API.
- `views`: a name and a saved filter (tags, ideas, search words). Each existing top-level idea gets a view holding exactly its cards. Interleaving ([S111-1]) alternates between views where it alternated between decks.
- `idea_edges`: `from`, `to`, `kind` (`related`, `prerequisite`, `transfers`), who made it and when. Existing `idea_links` rows become `related` edges. A prerequisite cycle is refused.
- Cross-linking on arrival: when an idea is added, Scry proposes edges to existing ideas and applies them, each undoable from the idea's page. Done by the drafting model, it draws on the allowance; done by an agent, it does not.
- `GET /api/v1/graph`, tag and edge routes on ideas, `GET /api/v1/views`, `GET /api/v1/due?view=`.
- Markdown, CSV and JSON exports carry tags and edges, and import them back.

**Proof.**
- By test, on a copy of a database from before the stage: every deck is a view with the same cards in the same order, and the session planned for a fixed fixture is identical card for card.
- A card in two views has one schedule: answering it in one moves it in both, with one review and one charge.
- Export then import restores every tag and edge.
- No tag or view name appears on a waiting card when it shares a word with the answer (the rule in `internal/web/spoiler.go`).
- Headed, at 1440×900 and 390×844: tagging, browsing a view, "Study this view", and an idea's page showing its prerequisites.

**Out of scope.** A drag-and-drop graph editor. Shared or public views. Tags or similarity deciding whether an answer is correct. Any scheduling change beyond interleaving by view.

### Stage 4: Predictive mastery and transfer

**Capability.** Scry can say how likely you are to answer any card correctly now, including cards you have never seen, and shows how right it has been. Once it has proved itself, it uses that to plan sessions.

**4a, silent.**
- Before each judged answer, a prediction event: the estimated chance of Correct, the model version and the baseline's estimate for the same card.
- A report command in `evals/` that reads an export and prints log-loss, Brier score, calibration by decile and the first-presentation results, engine against baseline.
- `GET /api/v1/mastery/calibration` for the same numbers.
- Nothing is shown in the app and no schedule uses a prediction.

**Gate.** 4b ships only for a learner with at least 500 scored answers over at least 30 days, and only if the engine clears the calibration and transfer bars in [Pillar 4](#pillar-4-predictive-mastery-and-transfer) on that learner's held-out answers. Phaedrus is the first learner tested. A miss is a result: it is written down and 4b waits.

**4b, acting.**
- Session planning uses the estimate: new cards you likely know are probed once and spaced far out; uncertain ones come sooner; prerequisites come before what depends on them.
- `GET /api/v1/mastery` (per idea and view: estimated recall, how much evidence, when last tested) and a `predicted` field on a card.
- A quiet line on an idea's page states the estimate and its evidence in words.
- The minutes-to-mastery comparison runs from the first day, with ideas assigned at random to the new planning or to FSRS.

**Proof.**
- The gate above, computed from the learner's export by the report command, reproducible by anyone holding the export.
- By test: a prediction never creates a review, never changes a verdict and never marks a card answered. With the predictor's fixture forced off, sessions are exactly today's FSRS sessions.
- The minutes-to-mastery bar in Pillar 4, read after 60 days. If it is missed, planning returns to FSRS.

**Out of scope.** A mastery percentage, progress bar, level or any figure meant to be raised. Dropping a card for good on a prediction alone. Learning from other learners' private data. A model call per card.

### Stage 5: Generated material

**Capability.** After a miss, or on an idea's page, a learner can ask for material made for that gap, and an agent can attach its own. Scry keeps what helps.

**Surface.**
- `learning_resources` gains: more kinds (`mnemonic`, `audio`, `animation`), where it came from (learner, token or Scry, with the model), what it is grounded in (card ids and source links), the review that prompted it, and a reference to stored media.
- Media storage behind a small interface with a test fake, served from Scry's own origin under the existing content security policy.
- `POST /api/v1/items/{id}/artifacts` and the same for ideas (`{"kind": …}` generates), and plain attach and remove routes for agents.
- In the review: one quiet action inside the open "Related & resources" disclosure. Design is settled in DESIGN.md by that slice.
- Order within the stage: explanation and SVG diagram, then mnemonic and audio, then animation or video.

**Proof.**
- By test and headed: a waiting card's page and markup hold no artifact, title or media request. Nothing plays without a press. "Next card" is never disabled by generation.
- Speed: a text or SVG artifact is ready within 5 seconds at the 95th percentile, or the action says it is still working and study goes on.
- Grounding: a new surface in the `evals/` bench, blind-rated as the explainer is now. At least 95% of sampled artifacts make no claim missing from their cards and sources.
- Benefit: for cards with a repeated miss, material is offered on a random half. Cards where it was opened must show a higher Correct rate at the next review than the half never offered it, by a margin set in the slice. A kind that shows none after 200 offers is removed.
- Cost: one artifact is one reservation against the allowance and one charge.

**Out of scope.** Embedding outside players or fetching outside links. Anything on the recall prompt. A media library to browse. Building cards from links, images or video (it stays under Not now; an agent can read a source and add the cards). Video before the cheaper kinds have shown a gain.

## 7. How a stage ships

1. A folio slice writes the stage, or one part of it, into PRODUCT.md as a present-tense story with an ID and a "Proved" clause, and into DESIGN.md if a screen changes. If the capability is on the "Not yet" list in `## Not now`, the same change takes it off.
2. The reconciler builds it. The Verifier proves it on a running server.
3. This file is then edited to say the stage is live, as Pillar 1 says of #531.

Stages are sized to be split. A slice should be the smallest part of a stage that can be proved alone: Stage 1 can ship response time before edits; Stage 3 can ship tags before edges.

## 8. Open questions

For Phaedrus to settle when the stage in question is shaped.

- **Parity and its limits (Stage 2).** The vision says parity with every human action. This file keeps sign-in, money and tokens with the person. Is that the intended line?
- **Answers relayed by an agent (Stages 1 and 4).** When you answer a card in a chat and the agent sends it, that moves your schedule today. Should it count as full evidence of what you know? The ledger will record the route either way, so the predictor can learn how much to trust it.
- **Estimates beside "facts, not scores" (Stage 4).** PRODUCT.md shows only stored facts. An estimate is a new kind of statement. This file proposes words, evidence and a public track record, and no number to chase. The wording belongs in DESIGN.md.
- **Deleting and the ledger (Stage 1).** Proposed: purging a card purges its events, as everything else of it is purged. The predictor loses that evidence. Deleting meaning deleting seems worth it.
- **Other learners' data (Stage 4).** A model fitted across learners would predict better for a new learner. It also touches "mine alone". Proposed: out of scope until there is an explicit, opt-in story.
- **The cost of video (Stage 5).** A generated video may cost more than a month's allowance. It may only ever make sense when an agent brings it.
