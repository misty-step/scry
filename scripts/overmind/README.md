# Overmind to Scry

Run from the Scry checkout with Node 24 and the project dependencies. [Sunday’s reviewed input](sunday.json) contains two communication repairs, four engineering judgments and two craft terms. The approval line and design fragment come from the supplied assignment. The command audit comes from Record’s README. The suggested rewrites are new.

## Curate a week

Keep your working file and rendered HTML private. Start from the shape of the example in a directory outside version control. Choose the Sunday that identifies this group of cards.

1. Use `overmind help`, then a focused search like `overmind search "current.next"`. Read the original with `overmind see original seq=N` where access allows. Compare the decision with the shipped revision. Check visual references with `overmind look ref-linear`. If the record is unavailable, leave its claims out. Never pipe search output or a whole conversation into Scry.
2. Keep only studio material approved for study. Exclude client work, personal data, credentials and private links before writing a file. The validator rejects excluded names, common credential patterns, addresses, unknown fields and missing evidence. It cannot decide whether an arbitrary sentence is confidential or whether a citation is accurate.
3. For each card, give one real decision in `example`, the concrete failure avoided in `counterfactual`, and the lesson in `claim`. Ask a question that requires making the decision again. Give the shortest sufficient `answer`. A source starts with the project and a record sequence, job, reference or short commit, such as `Overmind 83c40546 · blood-core/unified/activate.blood · switch_release`.
4. Pick two or three wins with evidence of the outcome. Put `framing` on two or three cards, strongest first. Copy the exact original fragment into `before` and propose a replacement in `after`. The same pair goes into the lesson and Stage. Wins stay local.

## Render and sync

Preview validates everything locally and labels the cards unsynced. Sync uses the Scry CLI connection for the explicit destination. Sign in there with a write-capable account or supply `SCRY_TOKEN` through the environment. Use HTTPS outside loopback. Keep tokens out of arguments, files and output.

```sh
umask 077
mkdir -p .tmp/sunday
node scripts/overmind-curriculum.mjs preview scripts/overmind/sunday.json .tmp/sunday/preview.html
export SCRY_URL=http://localhost:4747/
node bin/scry.mjs login
node scripts/overmind-curriculum.mjs sync scripts/overmind/sunday.json .tmp/sunday/review.html
node scripts/overmind/eyes.mjs .tmp/sunday/review.html .tmp/sunday/screens
```

Use a new output filename each time. Sync prints the API receipt before writing the HTML. If the file write fails or the reply is lost, repeat with the same keys and Sunday. The brief includes the submitted cards first introduced for that Sunday, including on a replay. It works offline in Stage with no scripts or external resources. Open a question, answer aloud, then open the comparison. The file contains the answers. Keep it as private as your library.

## API and recovery

`POST /api/v2/sync_overmind` accepts only `sunday` and `topics` from the weekly file. See `GET /api/v2/sync_overmind?describe` for the schema. Use the normal Scry session or a write-enabled bearer token. The operation can take a single card without a retro. Each call accepts up to six topics and twenty cards.

- Keys are permanent lower-case slugs, scoped to the account. Card keys are unique across topics. Keep them when correcting words. Omitted material stays untouched. A new topic starts queued. An existing topic keeps its state, order and retention target.
- Each card owns a concept, a recall question and a cited source. The source note records the first Sunday. A revision updates the managed words in place, preserving other questions, existing answers and scheduling. A card you moved, archived or removed stops the batch. Resolve the conflict or leave it out. Answer a waiting question before revising it.
- The receipt lists IDs and `created`, `updated` or `unchanged` per entry. A change returns `did.event` for `undo`. An exact replay returns `did: null`. Scry soft-deletes new material on undo and preserves its reserved keys.
- The sync and renderer make no model calls. The ordinary Scry tutor, semantic search and free-form judging can use configured providers during subsequent use. Leave providers unconfigured for local-only study.

Run `npm test -- test/overmind.test.ts` for the Worker, CLI and renderer checks. The Chrome check opens the saved file offline in both themes at 1440 × 900 and 390 × 844. It checks the folded and expanded brief and saves screenshots for inspection.
