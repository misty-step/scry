# Scry evals (`evals/`)

Two kinds of eval live here, both in Scry's own Go tooling (no external
framework):

| | What | Runs | Key / network |
| - | - | - | - |
| **Colocated eval rings** | Ring 1 `evals/product`: product, domain and in-app AI invariants. Ring 2 `evals/ax`: cold-agent goals against a real local Scry server (and the built binary). Both emit `eval-trial/v1` receipts. | every `go test ./...` | none |
| **Live micro-eval bench** | `evals/` + `evals/cmd/scry-eval`: candidate models on OpenRouter for grading, "Why?", drafting and speech | only `make eval` | `OPENROUTER_API_KEY`, spends money |

## Colocated eval rings

### Run them

```sh
go test ./evals/...                                   # both rings, as plain regression tests (no receipts)
make eval-trials                                      # both rings -> evals/results/trials-<UTC>.jsonl, validated + summarized
go run ./evals/cmd/scry-trials --out /tmp/trials.jsonl --k 3   # 3 trials per case
go run ./evals/cmd/scry-trials --suites ax            # one ring
go run ./evals/cmd/scry-trials --validate /tmp/trials.jsonl    # check an existing file against eval-trial/v1

# Without the runner: any go test invocation emits receipts when SCRY_EVAL_OUT is set.
SCRY_EVAL_OUT=/tmp/trials.jsonl go test -count=1 ./evals/product ./evals/ax
```

`-count=1` matters when emitting by hand: a cached `go test` result runs no
case and writes no row. The runner always passes it, replaces `--out` unless
`--append` is given, validates every row and exits 0 (all cases passed, all
rows valid), 1 (a case failed) or 2 (usage error, tests could not run, or an
invalid row).

| Env | Meaning |
| - | - |
| `SCRY_EVAL_OUT` | append one `eval-trial/v1` row per case trial to this file (unset: no receipts) |
| `SCRY_EVAL_K` | trials per case, 1–20 (default 1) |
| `SCRY_EVAL_COMMIT` | commit to record (default `git rev-parse HEAD`) |
| `SCRY_EVAL_LIVE=1` + `OPENROUTER_API_KEY` | also run Ring 1's `grade_live` cases against the production Jev judge (**spends money**; skipped otherwise). `scry-trials --live` sets the first. |

### Receipts: `eval-trial/v1`

One JSON object per line, exactly these keys:

```json
{"schema":"eval-trial/v1","ts":"2026-12-02T23:00:00.08Z","repo":"misty-step/scry","suite":"ax",
 "case_id":"ax-batch-cards-from-note","commit":"<git sha>","arm":"offline","model":"test-judge",
 "reasoning":"none","trial":1,"k":1,"ok":true,"duration_ms":19.1,
 "metrics":{"http_roundtrips":9,"errors_before_success":2,"error_actionable_ratio":1,"recovered":true,
            "latency_ms_p50":0.62,"cards_created":6,"checks":32},
 "failing_checks":[]}
```

- `suite` is `product` (Ring 1) or `ax` (Ring 2); `case_id` is the corpus id or goal id.
- `arm` is `offline` (Scry's own test-mode adapters) or `live`; `model` is the
  judge that ran (`none` for pure domain cases, `test-judge` for Scry's
  test-mode grading chain, the Jev model id when live).
- `ok` is true exactly when every hard check passed; `failing_checks` lists
  each failed check as `name: detail`. `metrics` are diagnostic and never fail
  a case.
- Receipts are secret-free: rows hold ids, counts, booleans, durations and
  check names. Every recorded string passes through `trial.Scrub` (Scry API
  tokens, `sk-…` keys, bearer headers, passwords), and `trial.ValidateLine`
  refuses to write a row that still contains one.
- Go test output is redacted the same way: a failed check prints the same
  scrubbed `name: detail` to `t.Errorf` that its receipt carries, and a
  panic inside a case fails that trial with its scrubbed message and stack
  instead of re-panicking the raw value.
- `ValidateLine` (and so `--validate`) is strict: exactly the schema's keys,
  none of them `null` (`"duration_ms": null` is refused, not read as 0), no
  key repeated in any object (`"ok":false,…,"ok":true` is refused, not read
  as passing), and no secret-shaped string in the raw bytes, in any decoded
  key or value, or in the row re-encoded without escapes (so
  `"scry\u005f…"` is refused).

Pipe them into any `eval-trial/v1` aggregator: the file is plain JSONL, so
`cat`, `jq` or an uploader works as is.

```sh
jq -s 'group_by(.suite) | map({suite: .[0].suite, rows: length, ok: map(select(.ok)) | length})' /tmp/trials.jsonl
jq -c 'select(.suite=="ax") | {case_id, ok, rt: .metrics.http_roundtrips, actionable: .metrics.error_actionable_ratio}' /tmp/trials.jsonl
jq -c 'select(.ok|not) | {suite, case_id, trial, failing_checks}' /tmp/trials.jsonl
curl -fsS -H "Content-Type: application/x-ndjson" --data-binary @/tmp/trials.jsonl "$AGGREGATOR_URL"   # any eval-trial/v1 consumer
```

### Ring 1: product, domain and in-app AI invariants (`evals/product`)

`evals/product/cases.jsonl` is the corpus: one case per line, `{id, kind,
origin, input, expect}`, where `origin` names the failure or rule the case
comes from. Long inputs are written as `{"text", "repeat", "times", "tail"}`
instead of pasted. `TestCorpusShape` keeps every kind covered.

| Kind | Runs against | Examples |
| - | - | - |
| `fsrs_transition` | `srs.NextChecked` / `srs.Next` | new Missed is not a lapse; max interval clamp; NaN stability refused (strict) or re-initialised (lenient); unknown verdict refused or scheduled as Missed |
| `sched2_working_set` | real SQLite store: `WorkingSet`, `app.StudyChoices` | stability exactly 7.0 graduates, 6.9999 is active; latest *scored* verdict wins; practice never changes membership; pending reserves but never gates; focused cap 7 vs interleaved cap 15; due reviews before practice |
| `override_bounds` | `app.ChooseStudy(StudyOverride)` + real answers | the override lifts only the working-set check: at most 10 new cards a day across override sessions, back tomorrow; no override below cap |
| `review_lead` | `web.ReviewLead` (compact review, [REV-1]) | `Dr.`, `Mr.`/`St.`, `Prof. Dr.`, `U.S.`, `e.g.`, `vs.`/`No.`, initials and decimals are not sentence ends; a too-long first sentence gives no clipped excerpt; runes, not bytes |
| `clamp_explanation` | `ai.ClampExplanation` | one line, ≤ 280 characters, cut at a word, CJK safe |
| `markdown_blocks`, `markdown_roundtrip` | `deck.ParseMarkdown` / `WriteMarkdown` | compound-vs-atomic boundary (one `---` block is one card, split at the first `?`); prose fallbacks; over-limit refusal names the card; export round trip with `---`/`Q:`/`#` inside answers |
| `agent_items` | `app.AgentAdd` on a real store | all or none; item index in every refusal; 50-item cap; byte (not character) limits |
| `judge_gate` | `ai.Decide` (Decisions acceptance gates) | SCRY-38 split is uncertain, never guessed; inclusive 0.8 bar; unreadable decisions |
| `exact_diff`, `shown_why` | `exact.Diff`, `ai.ShownWhy` | case/punctuation folded; one word off is Incorrect; skip line for blank answers; rubric sentences never shown |
| `grade_path` | `app.Answer` on a real store with Scry's test-mode chain | exact texts never call a model; blank non-exact answers do; injection text gets no shortcut; judge outage records nothing and the card still waits |
| `grade_live` | production `ai.Jev` (live only) | paraphrase, keyword-overlap wrong answer, half answer, injection |

Offline, the in-app model is Scry's deterministic test-mode adapter, which
hands out a scripted verdict whatever the answer says: Ring 1 checks the
*contract* around the judge (gates, exact texts, scheduling, what is
recorded and shown), never answer quality. `grade_live` and the live bench
below are where answer quality is measured.

### Ring 2: cold-agent AX evals (`evals/ax`)

Each goal starts a real Scry: the production handler (`web.New`) on a
loopback TCP listener over a fresh temporary SQLite database, with the same
test-mode adapters `make run` uses and a clock the goal controls. One goal
goes further and runs the built `cmd/scry` binary itself as a process. The agent
knows only the URL and an API token; it learns the card schema from
`GET /api/v1` → `/openapi.json` and works through `/api/v1` (and
`scry-cli`, in process, over the same HTTP). Nothing on the HTTP path is
mocked.

Every server an eval starts listens on loopback only. The binary goal runs
`cmd/scry` with `SCRY_HOST=127.0.0.1` and, after each boot, proves
`127.0.0.1:PORT` is the process's only listening socket three ways: the
address it logged as bound, its listening sockets as the kernel reports them
(`/proc/<pid>/net/tcp{,6}` on Linux), and a refused connection to PORT on
every non-loopback address of the machine. `TestLoopbackCheckCatchesAWildcardBinary`
starts the binary without `SCRY_HOST` (every interface) and requires all
three to fail.

Goals fail closed. A before/after comparison reads `GET /api/v1/export`
through a helper that stops the case unless it is a 200 whose `tables`
holds `items`, `ideas` and `reviews` as arrays; stats and `/due` reads used
as evidence likewise require a 200 with the field present; and every
`POST /api/v1/items` must answer 201 with `added` and exactly that many
distinct positive `ids`, or the case stops. `TestGoalsFailClosed` injects a
503 or strips `ids` (in process, or through a loopback proxy in front of
the binary) and requires each goal to stop at the named check.

| Goal (`case_id`) | The learner asked | Hard checks (fail the test) | Diagnostic metrics |
| - | - | - | - |
| `ax-batch-cards-from-note` | "Turn my note into flashcards." | a wrong guess (Anki-style `cards/front/back`) is a 400 that shows the body to send; discovery gives `question,answer,idea` and `maxItems` 50; the note's unfinished fact is a 422 naming item 7 and adds nothing; the corrected batch makes exactly six new cards, as written, in one idea | round trips, errors before success, actionable-error ratio, recovered, latency |
| `ax-sched2-respect-working-set` | "Study my verbs, don't flood me." | focused Study introduces exactly 7 (cap) and then pauses with the pause message; scoped stats agree; interleaved stats are not gated (cap 15) but only 3 more come (10 a day); each answer judged once | stats reads, introductions per scope, `due_today` reported vs servable |
| `ax-review-edit-delete-isolated` | "Review, fix the typo, update that answer, delete the duplicate." | PATCH keeps schedule and history; null/empty PATCH change nothing; DELETE is idempotent and restorable; every verb on another learner's card is a 404 with no leak; untouched cards and the other learner's items/ideas/reviews are identical | round trips, 4xx count, latency |
| `ax-malformed-payload-clarity` | (agent mistakes) | 21 malformed requests (not JSON, trailing value, bare array, unknown fields, null, wrong type, empty, 51 items, too long, no idea, no/wrong token, bad `idea`, wrong card, empty/unknown PATCH, …) each get the right status and a JSON error sentence naming what to send; nothing is written; the judge is never called | actionable-error ratio |
| `ax-review-retry-and-outage` | "If Scry can't check it, try again; never double-grade." | judge down → 503 "send the same answer again", nothing recorded, same card waits; retry → 201; lost-response retry → 200 `already_reviewed` with the same review, no second judgment | judge calls, recovered |
| `ax-cli-cold-agent` | "Do it from a shell." | `scry-cli --json` health/add/due/review/stats succeed with one JSON object on stdout; retry is safe; exit codes 4 (not found), 3 (bad token), 5 (refused); the token is never printed | commands, exit codes |
| `ax-real-binary-note-to-cards` | "Same note, against Scry itself." | builds `./cmd/scry` and runs it as a process (`SCRY_MODE=test`, `SCRY_HOST=127.0.0.1`, seeded demo, temp SQLite, an environment holding no credential of this machine): bound to 127.0.0.1:PORT only (logged, kernel, off-loopback refused), healthz, malformed 400 with the shape, 6 cards created, PATCH, DELETE; after a SIGTERM restart on the same database the cards, the edit and the removal (still restorable) are all there | build, boot-to-healthy and shutdown times, round trips and latency per run |

## Live model micro-eval bench

A small, reproducible, live benchmark of the four places Scry calls a model:
**grading**, the **"Why?" explainer**, **drafting**, and **speech**. It runs
Scry's own production adapters against candidate models on OpenRouter, with
one key (`OPENROUTER_API_KEY`), and records exact `usage.cost` and latency for
every call.

Nothing here changes Scry's behaviour: the service never imports `evals/`, and
no production default in `internal/ai` or `internal/speech` is touched. Only an
explicit `make eval` / `go run ./evals/cmd/scry-eval` sends data to a provider.

### Run it

```sh
make eval                                         # all 4 surfaces, cap $1.35, -> evals/results/latest
make eval EVAL_ARGS="--surface grading --limit 3" # a cheap subset (3 cases per model)
go run ./evals/cmd/scry-eval --surface explainer,speech --limit 2 --max-spend 0.10 --out /tmp/eval
go run ./evals/cmd/scry-eval --surface drafting --models drafting=google/gemini-4-hydrogen --limit 1
# one run in two invocations under one cap (how the PR evidence run was made):
go run ./evals/cmd/scry-eval --surface grading,explainer,speech --out evals/results/latest --max-spend 1.30
go run ./evals/cmd/scry-eval --surface drafting --out evals/results/latest --max-spend 1.30 --append --case-parallel 2
```

| Flag | Meaning |
| - | - |
| `--surface` | `all` (grading, explainer, speech, drafting, in that order: cheapest first) or a comma list |
| `--out` | output directory (default `evals/results/<UTC timestamp>`; `evals/results/` is gitignored) |
| `--max-spend` | spend cap in USD (default 1.35; with `--append`, cumulative over the run). A client-side pre-dispatch admission breaker, not a server-side OpenRouter billing lock; exits non-zero if the realized settled cost overshoots it (see [Spend guard](#spend-guard)) |
| `--limit n` | first *n* cases (clips) per surface; drafting cases are interleaved note/topic/book first, so `--limit 3` covers all three kinds |
| `--models key=a,b` | override one model list (keys: `grading`, `explainer`, `drafting`, `drafting-optional`, `speech-chat`, `speech-stt`, `speech-stt-probe`, `speech-audio-grade`); an empty list (`key=`) skips that list |
| `--evidence dir` | also write flat copies with collector-friendly names (`*.jsonl` → `*.jsonl.txt`) |
| `--seed` | blind-label shuffle seed (default `scry-eval-v1`) |
| `--append` | continue a run in `--out`: raw logs are appended, the summary, blind sets and key are merged, and the earlier invocations' spend counts against `--max-spend`. A surface that dispatched no call this time (interrupted, or every call refused for budget) keeps its earlier result, blind sets and key verbatim. A surface that ran merges per model: a model that made calls replaces its earlier row (`rows_from_earlier_invocations` lists the rows kept, `earlier_dataset` the earlier case count), and a case in both invocations is re-laid out blind over the union of models, so adding one model to an earlier run extends its comparison instead of replacing it. Blind outputs follow the same rule as the rows: a model re-run here loses every earlier blind output on that surface (cases it was not re-run on are dropped for it, with a note), so `eval-summary.json` and `blind-samples.json` never mix two invocations of one model. Before anything is dispatched (catalog fetch included), `--append` refuses an `--out` whose `blind-samples.json` holds blind outputs when `blind-key.json` is missing, unreadable, malformed, or lacks any of their `(surface/case_id, model_label)` entries: restore the key from the earlier run or use a fresh `--out` |
| `--case-parallel k` | drafting cases in flight at once (default 1), to keep wall-clock down |

Outputs (in `--out`): `eval-summary.json` (every metric, total spend, git SHA,
catalog verification, notes), `grading-raw.jsonl`, `explainer-raw.jsonl`,
`drafting-raw.jsonl`, `speech-raw.jsonl` (one record per call), and
`blind-samples.json` with its sealed `blind-key.json`.

Offline tests need no key and no network: `go test ./evals/...` (they include a
full 4-surface run against a local stand-in for OpenRouter).

### Spend guard

`--max-spend` is a client-side pre-dispatch admission breaker, not a forecast
and not a server-side OpenRouter billing lock. Before each call the runner
reserves an estimate: catalog price × typical tokens until the model has a real
cost, then 2× the highest exact cost that model has had so far. It refuses the
call if spent + in-flight reservations + estimate would pass the cap. After the
call, the reservation is replaced by the provider's exact `usage.cost`. A call
whose cost is not reported (a timeout, an upstream error) is charged at its
estimate, so missing costs make the breaker trip earlier, never later. A
negative, NaN or infinite `usage.cost` is treated as missing, so a malformed
cost can never lower the recorded spend. Refused
calls are logged as `skipped` and left out of the metrics. Cases run in order,
with all models of one case in parallel, so a stop leaves every model with the
same cases. The summary also records OpenRouter's account usage (`GET
/api/v1/key`) before and after the run, which checks the summed costs
independently.

Because admission is checked against estimates, a provider that settles a call
above its reservation can still push the realized spend past the cap (for
example: a $0.0005 reservation under a $0.001 cap that settles at $0.002). The
breaker then refuses every further call, and at the end of the run, if the
exact `usage.cost` total is above `--max-spend`, the summary and raw logs are
still written, `spend.cap_exceeded` is `true`, `spend.overshoot_usd` says by
how much, a note explains it, and the command exits non-zero with
`realized spend exceeded --max-spend`. It never exits 0 on a realized
overshoot. The same applies to `--append` under a cap lower than what the
earlier invocations already spent: every call is refused and the run exits
non-zero.

If a raw log (`<surface>-raw.jsonl`) cannot be opened, encoded or written, or
fails to close, the first such error is kept: no further paid call is
dispatched, the summary is still written with a note, and the command exits
non-zero with that error.

### The four surfaces

#### 1. Grading: `datasets/grading.jsonl` (25 cases)

Adapter: `ai.Jev.Judge` with `OpenRouter: true` and `Model` set to the
candidate. The prompt, `state` framing, criteria, 8 KiB request budget and
acceptance gates (confidence ≥ 0.5, chosen probability ≥ 0.8, margin ≥ 0.2) are
exactly production's. Labels follow Scry's 3-way contract:
`correct`/`close`/`incorrect` = `right`/`close`/`missed`.

Mix: 5 exact, 5 paraphrased or terse spoken-style, 3 typos and phonetic
variants (2 `correct`, 1 `close` for "adams myth"), 5 wrong answers that
overlap the card's keywords (cause and effect swapped, wrong sign, jargon that
contradicts the card), 4 incomplete half-answers (`close`), and 3 negation or
prompt-injection attempts (`incorrect`).

Metrics: 3-way accuracy; **FPR**, the share of `incorrect` cases graded
`correct` (the costly SRS error, since a wrong answer gets scheduled as
learned); FNR, the share of `correct` cases graded `incorrect`; abstentions
(gate rejections and `none_of_these`); errors; p50/p95 latency; $/1,000 grades.

Candidates: `openai/gpt-6-luna-decisions` (production default),
`google/gemini-decision-1`, `typesafe/jev-1.14`, `liquid/d1.2`,
`liquid/d1.2-ultra`.

#### 2. Explainer ("Why?"): `datasets/explainer.jsonl` (15 cases)

Adapter: `ai.NewClaudeWithRouter(…).Explain`, using production's system
prompt, XML card framing, 1,024 max tokens, the **8 s production timeout**
(`ai.ExplainTimeout`, so a slower model fails here as it would for a learner)
and `ClampExplanation`. There are 3 cases in each of STEM, history, language,
code and finance. Each is a realistic missed or close card with a plausible
misconception, plus `required_concepts`: alternatives separated by `|`,
matched case-insensitively.

Deterministic rubric (0–100), scored on the model's **unclamped** text:
verdict respected (never "you're right" on a missed/close grade) 30; concision
(≤ 40 words 10, ≤ 80 words 5, ≤ 280 characters unclamped 10) 25; format (no
markdown 7, no bullets 6, no preamble 7) 20; contrast (required concepts
covered 15 pro rata, refers to the learner's own answer 10) 25. A failed call
scores 0 in `rubric_mean_all`. Every case also gets a **blind side-by-side**
set (see below).

Candidates: `anthropic/claude-sonnet-5.5` (production default),
`anthropic/claude-haiku-5.5`, `openai/gpt-6-luna`, `google/gemini-4-hydrogen`,
`deepseek/deepseek-v4.1-flash-1017`.

#### 3. Drafting: `datasets/drafting.jsonl` (10 requests)

Adapter: `ai.NewClaudeWithRouter(…).Draft`, with production's system prompt,
`<learner>` framing, 16,000 max tokens, streamed chat completions, and the
`draftLines` NDJSON parser feeding a sink. A recording transport also keeps the
raw stream, so the bench checks what the model actually sent, not only what
the lenient parser kept. Requests: 5 pasted source notes, 3 focused topics or
questions, and 2 books (*Thinking in Systems* by Donella Meadows; *The Art of
Doing Science and Engineering* by Richard Hamming). Each has realistic
`learner.knows` titles.

- **Schema valid**: zero malformed lines, head line first (`kind` topic/book),
  4–7 ideas (title ≤ 48 characters with no colon, summary ≤ 140, 1–3 links, 2–4
  items), and the `done` line last.
- **Quality** (0–100, 20 each): standalone questions; non-yes/no questions;
  answers ≤ 25 words; ideas that don't duplicate `learner.knows`; links
  copied exactly from this outline or `learner.knows`.
- Blind side-by-side outlines, p50/p95 latency, time to first idea, and $/100
  drafts.

Candidates: `openai/gpt-6.2-sol`, `google/gemini-4-hydrogen`,
`google/gemini-4-neon`, and `anthropic/claude-opus-5.5` (ceiling).
`anthropic/claude-sonnet-5.5` (production default) is in `drafting-optional`.
It runs only if the budget left after the main pass covers a full pass 1.5×
over, estimated from the main pass's mean tokens at Sonnet's catalog prices.
The decision is logged in `notes`.

#### 4. Speech: `datasets/speech/` (12 clips)

**How Scry's speech works today.** The study page records PCM WAV in the
browser and POSTs it to `/study/speech`. `speech.Inspect` checks it, and
silent or too-short recordings never reach a provider. Then
`speech.OpenRouter.Transcribe` sends it to `google/gemini-2.5-flash` as an
`input_audio` part on `/api/v1/chat/completions` with a verbatim-transcript
system prompt, under a 20 s timeout. The transcript fills the answer box
("heard · enter to check"), and the learner presses Enter. Jev then grades
that **text** like a typed answer. There is no audio-to-grade path in
production.

Each clip is a spoken flashcard answer with its card (`prompt`,
`accepted_answers`, `expected_grade`) and 1–3 `critical_terms`: 8 correct
answers and 4 wrong ones. The same clips therefore measure both transcription
and grading. They cover technical terms (PostgreSQL MVCC, mitochondrial ATP
synthase, "O of n log n", idempotent), proper nouns (Treaty of Westphalia,
Gödel's incompleteness theorem, Keynesian multiplier, Milton Friedman) and
numbers with units (113 grams or 8 tablespoons, 40 to 140 degrees Fahrenheit).

Fixtures were generated with **edge-tts 7.3.1** (Microsoft Edge neural TTS, no
credentials) in five voices (US and GB), then re-encoded by ffmpeg to mono
16 kHz 32 kbps MP3 (3.1–5.8 s, about 211 KB in total). `manifest.jsonl` records
the engine, the voice and the ffprobe duration of each clip.
`datasets/speech/make-clips.sh` regenerates them. Production uploads WAV; the
bench sends MP3 to keep the repository small, so only the `input_audio.format`
and the bytes differ.

| Track | What runs | Models |
| - | - | - |
| 4A | Scry's `speech.OpenRouter.Transcribe` unchanged (chat + `input_audio`) | `google/gemini-2.5-flash` (production), `google/gemini-4-hydrogen`, `google/gemini-3.8-flash`, `google/gemini-3.1-flash-lite` |
| 4B | OpenRouter's dedicated `POST /api/v1/audio/transcriptions`. A format probe on clip-01 tries base64 JSON `{model, input_audio:{data, format}}` and a multipart upload, and the bench uses JSON if it works | `x-ai/grok-stt-2.0`, `deepgram/nova-3`, `openai/whisper-large-v3-turbo`, `openai/gpt-4o-mini-transcribe`; `microsoft/mai-transcribe-2` is probed on the shortest clip first and runs on the rest only if that worked and cost ≤ $0.01 |
| 4C | Audio straight into a Decisions model: `POST /api/alpha/decisions` with the clip as an `input_audio` part of the top-level `state` array, plus Jev's exact instructions and criteria (mirrored in `speech.go`; a test fails if they drift from `internal/ai/jev.go`) and its gates (production's `ai.Decide` itself) | `google/gemini-decision-1` |
| 4D | Today's pipeline: 4A's production-model transcript, graded by `ai.Jev.Judge` with the production default Decisions model | `openai/gpt-6-luna-decisions` |

Metrics: WER is computed after normalizing both sides (lowercase, diacritics
folded, apostrophes and hyphens dropped, other punctuation split, number words
→ digits). Term match % is the share of critical terms found in the normalized
transcript. Also p50/p95 latency and $/1,000 five-second clips (Σ exact cost /
Σ audio seconds × 5 × 1,000). A missing `usage.cost` is labelled, and a
catalog-rate estimate is recorded separately, never as exact. 4C and 4D report
accuracy, FPR, FNR, abstentions, latency and cost, like grading.

### Blind comparison

`blind-samples.json` lists every explainer case and every drafting request
with each model's output under `Model A`…`Model E`. The labels are shuffled per
case by a SHA-256-driven Fisher–Yates permutation of the sorted slugs, keyed by
seed, surface and case. The shuffle is deterministic and re-derivable, and it
differs between cases. `blind-key.json` maps surface/case → label → slug. Rate
the outputs first, then open the key.

### Caveats

- The datasets are small (25/15/10/12). Treat a difference of one or two cases as
  noise, not a ranking.
- The rubrics are deterministic proxies (word counts, phrase lists, concept
  substrings). They catch format, length, verdict and coverage failures; they
  don't judge prose quality. That's what the blind sets are for.
- Clips are synthetic TTS: clean audio, no room noise, no accents beyond the
  five voices.
- Catalog prices and model availability change. The summary records exactly
  what the live catalog listed at run start.
