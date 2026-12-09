---
surface: https://scry.mistystep.io/library
covers: [DESIGN.md, cmd/scry, internal/ai, internal/app, internal/references, internal/store, internal/studio, internal/tutor/eval_battery_test.go, internal/web, scripts/studio-smoke.cjs, scripts/tutor-smoke.cjs]
checks:
  - test: go test -count=1 ./internal/tutor -run '^TestTutorEvalBattery$'
  - test: go test -count=1 ./internal/app ./internal/web -run 'TestTutor|TestSTUDIO1Tutor' && go test -p 2 -count=1 ./internal/references ./internal/web -run '^TestConceptStudio(References|RoundTrip|Private|Uses|Explorer)' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 -v ./internal/web -run '^Test(FB1StickyViewportAndSTUDIO1TutorBrowser|ConceptStudioBrowserSmoke)$'
---
# Learn and practice a concept [STUDIO-1]

> [!NOTE]
> **Open design question: tutor container** (2026-12-09 vision audit, amendment A4 item 2). This does not block merge. [STUDIO-1] specifies a drawer over the review, but [LEARN-1] (`stories/learn-one-thing-at-a-time.md`) says the Learn stage has "no drawer, modal or page jump". Pick one before changing the tutor container:
> (a) declare this drawer the post-review *study material* surface, explicitly outside the Learn stage; or
> (b) fold it into the Learn stage's Review-the-idea step and retire the drawer.
> Until then this contract is unchanged.

## Journey

Open **Learn this concept →** after an answer or Reveal. Read the tutor’s explanation, read an inline worked example, and follow external resources. Dismiss the drawer to continue the pending review. Reopen the concept from Library to start focused practice.

## Contracts

The drawer leaves the review in place. Escape, Close and the backdrop restore focus to the launch link without moving the review. The private lesson uses the exact reviewed question and expected answer, the learner’s submission and recent struggles, and mastered connected concepts. Every review launch grounds all teaching in the originating card’s saved question, expected concept/answer and actual learner response, including the absence of a response on Reveal. Legacy reviews without snapshots use the current card. A cardless Library visit uses the selected concept. The drawer presents a short lesson and visible inline worked-example steps, free of rubric text, card counts, explorer controls and topology metadata. On-topic editorial or verified references appear in a ruled list of up to three, each with `target="_blank" rel="noopener noreferrer"`. An empty result omits the resources section.

Lessons and references have separate durable seven-day caches. Keys include the learner-owned concept and a revisioned hash of the relevant inputs. Identical inputs share work across entry points, while edits, changed answer context and prompt/model changes invalidate the affected lesson. Discovery receives only the card topic, question and expected concept. It never receives the learner’s answer or history. Provider failure uses a deterministic card-grounded lesson and eligible editorial links. The tutor never asks the learner to self-grade.

Direct visits show the same lesson and a contextual return action. Practice uses scoped recall, ordinary scheduled admission and supplemental practice that preserves FSRS. The tutor supports keyboard and touch, respects reduced motion and fits 1440×900 and 390×844 without horizontal scrolling or browser errors. Existing Studio explorer and diagram bookmarks use the /studio subroute.

## Deterministic tutor eval [TUTOR-EVAL-1]

`TestTutorEvalBattery` exercises the browser fragment and agent tutor using fixed card and model fixtures. The cohort covers the #590 Anders Ericsson deliberate-practice card and its original `idk` attempt, empty and confused responses, partially correct answers, injected instructions, and hostile provider output. Checks enforce exact card grounding at the model boundary, relevant references, inline explanations and worked examples, and exclusion of internal grader prose, rubric markers and serialized grader state. `make eval-tutor` emits JSON with a result for each scenario and exits nonzero on any failure.
