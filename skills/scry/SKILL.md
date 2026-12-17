---
name: scry
description: Use Scry to teach a concept, write atomic recall cards, inspect or rewrite cards by reference, and practice what is due.
---

# Scry agent skill

Use the learner's own library and stay within their request. A reference such as
`scry#42` identifies a card, not its owner, and grants no access. Set `SCRY_URL`
to the learner's Scry site and inject `SCRY_API_TOKEN` from Settings → API Tokens
as an environment secret. Never put the token in commands as a literal, logs, or
card content. A 404 also covers a card outside the learner's library.

## Inspect, create, or rewrite

- **API:** Discover routes in `/llms.txt` and schemas in `/openapi.json`. Use
  `Authorization: Bearer $SCRY_API_TOKEN`. Read `GET /api/v1/items/42` (or
  `/api/v1/items/scry%2342`; an unescaped `#` starts a URL fragment).
  Inspect the question, answer, idea, resources and history before editing.
  Send only changed fields in `PATCH /api/v1/items/42`. Edits retain the reference,
  creation provenance and review history. Add 1–50 cards with
  `POST /api/v1/items` and an `items` array of objects with `question`,
  `answer`, and `idea`. Use the exposure-first workflow below for sourced cards.
- **CLI:** `scry-cli --json items get 'scry#42'`, then
  `scry-cli --json items edit 'scry#42' --question '...' --answer '...'`.
  Use `scry-cli items add --file cards.json` for a batch.
- **MCP (where AX-3 is installed):** Configure the same environment on a stdio
  server with command `scry-cli` and args `["mcp"]`. Discover tools with
  `tools/list`. For `scry#42`, pass the numeric `id: 42` to `items_get`, then
  use `items_edit` with the fields to change. Use `items_add` for new cards.
  Scry also hosts a native MCP endpoint: `POST /mcp` (Streamable HTTP,
  JSON-RPC 2.0) with the same bearer token, alongside REST discovery at
  `GET /api/v1/agent/capabilities` ([AX-6]).

To help a learner study, use `GET /api/v1/due`, `scry-cli due`, or MCP `due`.
Show only the waiting prompt and let the learner retrieve the answer before
revealing it. Submit their attempt using `POST /api/v1/reviews` with numeric
`item_id` and string `answer`, `scry-cli review ID --answer TEXT`, or MCP
`review`. Use the saved review and explanation to give feedback; let FSRS
choose the spacing. Do not submit an answer on the learner's behalf just to
move their schedule.

## Repair a compound question

Use `get_plan` with `card_id` to read the current revision. Keep a contrast,
definition or causal explanation together. When two facts are independently
testable and both are supported by the answer, use `propose_split` with
`card_id`, `revision`, `first` and `second` (each with `question` and `answer`)
and a short `reason`. Keep the main target first. It retains its reference and
schedule. The second starts fresh. Proposals cost no model allowance.

Check `list_splits` before proposing again. Use `decide_split` with the split
`id` and `action` (apply, skip, undo) only within the learner's authorization.
On conflict, reread both the card and proposal. Never edit around an active
session or use a second create request to approximate the split.

## Choosing a lesson

Use `GET /api/v1/ideas/{id}/study-fit` or hosted MCP `study_fit` for one
concept. Exposure counts alone cannot show a missing skill. Prefer the accepted
step in `next` over drafting a duplicate. When the learner wants practice,
send `{}` to `POST /api/v1/items/{id}/check` or use hosted MCP
`lesson_check`. Include `review_id` when revisiting a specific answer.
Show the claim and question, wait for a reply, then repeat with `check_id`,
`answer` and the same optional `review_id`. Explain the difference and return
to the original review. Never submit this assisted reply as an independent review.

## Voice study with prefetch

For voice study, start with five cards using `GET /api/v1/study/batch?limit=5`.
Read `voice.spoken_prompt` aloud and queue model grades locally while asking the next buffered card.
When the buffer reaches `prefetch.recommended_refill_at`, send the queued reviews
to `POST /api/v1/study/reviews/batch` with `prefetch_next: true`, the still-buffered
`exclude_card_ids`, and a stable `client_review_id` per review. Append the cards
from `next_batch` by ID. The same request saves grades and refills the buffer.

For a larger opening buffer, use `GET /api/v1/study/batch?limit=10`.
Ask only the question, use a model to grade the learner's recall, and
keep the canonical answer private until the learner has attempted it. Put the
model's one-line reason in `notes`. For exact cards send `response_text` so
Scry can verify the word-for-word grade.

Ask the next buffered question while grading and saving the previous answer
in the background. Send completed attempts in order to
`POST /api/v1/study/reviews/batch`, up to 25 at a time. Include `card_id`,
`rating` (`incorrect`, `almost` or `correct`), and a unique
`client_review_id` per attempt. On a timeout resend the same payload and
keys. A 200 confirms the whole batch. Add `?prefetch=10` to refill the
buffer and merge the cards by ID, skipping ones already buffered. Use
`idea=ID` on reads and writes to focus on one concept and its children.
For one pregraded attempt, use `POST /api/v1/study/reviews?prefetch=1`.
For Scry to grade an attempt in the interactive session, use
`POST /api/v1/reviews?prefetch=1` with `item_id` and `answer`.

## Exposure → Atomic Recall

1. **Attach the teaching material first.** Look up the learner's concept with
   `GET /api/v1/ideas?q=…`. For an existing concept, send
   `PATCH /api/v1/ideas/{id}`; for a new one, send `POST /api/v1/ideas` with
   its `title`. In either case send `ideaResources` with a `title`, `kind`
   (such as `article`, `video` or `explainer` for a note), and a cited
   HTTP(S) `url`, a plain-text `body` excerpt, or both. Cite the actual
   source; don't invent URLs. Use `linkIdeas` with existing concept IDs
   when a prerequisite or related idea helps the learner orient.
2. **Derive a concise recall cue from that material.** Read the material ID
   from the response's `resources` (or `GET /api/v1/ideas/{id}`). On each
   derived `POST /api/v1/items` card, send the same concept title in
   `idea` and that numeric `sourceMaterialId`. The card links back to
   the exact material. Ask for one independently gradable idea, not a
   summary of the entire source.

## Card craft

1. **Exposure before quizzing.** Teach the idea first with an explanation,
   worked example, diagram, or credible source. Connect it to something the
   learner knows. Attach this as study material, not as an answer-revealing cue.
2. **Retrieval, then feedback.** Ask for recall in the learner's own words. Give
   one concrete, unambiguous cue with the context, units, or conditions needed
   to tell it apart from similar ideas. Keep the answer direct; place extra
   reasoning and examples in the materials.
3. **One independently gradable atomic concept per card.** If a learner could
   correctly answer one clause but independently miss the other, split the card.
   “Define present value and calculate a bond's duration” tests two different
   things. “Why do higher rates lower the present value of fixed cash flows?”
   tests one integrated causal relationship, even though it combines ideas.
   When rewriting, preserve the card's main concept in place and put any
   independently gradable second concept on a separate card.
4. **Space practice.** Review due cards before introducing more. Revisit weak
   ideas after a delay rather than repeating an answer immediately. For a
   repeated miss, teach and check the weakest prerequisite on its own.
