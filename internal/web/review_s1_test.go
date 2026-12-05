package web_test

import (
	"encoding/json"
	"net/http"
	"regexp"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

// Review S1: the post-answer review's content states, each named here.

// One card through the API, its review after a scripted verdict.
func reviewS1(t *testing.T, w *world, email string, item map[string]any, verdict srs.Verdict, answer string) string {
	t.Helper()
	b, token := s139Learner(t, w, email)
	raw, _ := json.Marshal(map[string]any{"items": []any{item}})
	if st, out := w.api("POST", "/api/v1/items", token, string(raw)); st != http.StatusCreated {
		t.Fatalf("POST items: %d %v", st, out)
	}
	it, ok := b.current(b.mustGet("/study"))
	if !ok {
		t.Fatal("no waiting card")
	}
	w.model.script = []ai.Judgment{{Verdict: verdict, Reason: ai.CriterionSentence(verdict)}}
	return b.answer(it, answer)
}

// Correct, Almost and Incorrect each say themselves in words, with their
// own line icon, and carry a verdict class the colours hang on.
func TestReviewS1_VerdictStatesHaveWordIconAndColour(t *testing.T) {
	for _, tc := range []struct {
		verdict srs.Verdict
		word    string
	}{{srs.Right, "Correct"}, {srs.Close, "Almost"}, {srs.Missed, "Incorrect"}} {
		w := newWorld(t)
		review := reviewS1(t, w, "v-"+string(tc.verdict)+"@example.com",
			map[string]any{"question": "What does a larger sample reduce?", "answer": "Sampling variation.", "idea": "Sampling"},
			tc.verdict, "something")
		line := between(t, review, `class="verdict `, "</p>")
		has(t, line, `verdict-is-`+string(tc.verdict), `icon-verdict-`+string(tc.verdict),
			`data-verdict-label>`+tc.word+`</strong>`, `class="why"`)
	}
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, ".verdict-is-right .verdict-word { color: var(--right); }",
		".verdict-is-close .verdict-word { color: var(--close-ink); }",
		".verdict-is-missed .verdict-word { color: var(--missed); }",
		".verdict-word strong { color: inherit; }")
	// Every verdict colour is readable text (4.5:1) on the page, light and dark.
	for _, mode := range []string{":root {", "@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=\"light\"]) {", ":root[data-theme=\"dark\"] {"} {
		block := cssBlock(t, css, mode)
		page := cssToken(t, block, "--page")
		for _, tok := range []string{"--right", "--close-ink", "--missed"} {
			if c := contrast(cssToken(t, block, tok), page); c < 4.5 {
				t.Errorf("%s %s is %.2f:1 on page, want >= 4.5", mode, tok, c)
			}
		}
	}
}

// An exact text's word diff sits in "Your answer" itself, in the first
// viewport, with Again beside Next card; there is no separate Word
// comparison below the fold.
func TestReviewS1_ExactTextDiffIsInlineWithAgainInTheDock(t *testing.T) {
	w := newWorld(t)
	review := reviewS1(t, w, "exact@example.com",
		map[string]any{"question": "Recite the motto.", "answer": "Measure twice before you receive a conclusion", "idea": "Mottos", "exact": true},
		srs.Missed, "Measure once before you recieve conclusion today")
	compare := between(t, review, `class="compare review-compare`, "</dl>")
	has(t, compare, `data-exact-diff`,
		`<del class="x-wrong"><span class="sr">you wrote: </span>once</del>`,
		`<ins class="x-missing"><span class="sr">the text has: </span>twice</ins>`,
		`<ins class="x-missing"><span class="sr">missing: </span>a</ins>`,
		`<del class="x-wrong"><span class="sr">not in the text: </span>today</del>`,
		`<span class="sr">the text has: </span>rec<b class="x-char">ei</b>ve</ins>`)
	has(t, review, `data-exact-legend`, `<p class="meta exact-label">`, `data-verdict-label>Incorrect</strong>`)
	dock := between(t, review, `class="review-dock"`, "</div>")
	has(t, dock, `data-again`, `aria-keyshortcuts="A"`, ">Again</button>", "data-next")
	hasNot(t, review, "Word comparison")
	has(t, compare, `id="word-comparison"`)
	// The comparison and its key come before the schedule and the dock.
	between(t, review, "data-exact-legend", "data-next-form")
}

// A bare "idk" beside a multi-line correct answer is a quiet labelled
// strip on the page ground, not a tinted chip; the correct answer follows
// at reading size.
func TestReviewS1_IdkIsAQuietStripBesideTheCorrectAnswer(t *testing.T) {
	w := newWorld(t)
	review := reviewS1(t, w, "idk@example.com",
		map[string]any{"question": "Why leave sunk costs out?", "answer": "They cannot be recovered.\nOnly what still differs should decide.", "idea": "Sunk costs"},
		srs.Missed, "idk")
	has(t, review, `data-comparison="compact"`, `<dd class="compare-answer" data-submitted>idk</dd>`)
	css, _ := staticAsset(t, w, "/static/app.css")
	strip := cssRule(t, css, `.review-compare[data-comparison="compact"] > :first-child`)
	hasNot(t, strip, "background", "sunken")
	has(t, css, ".review-compare [data-core-answer] { font-size: var(--reading); color: var(--ink); }")
}

// A short multi-line explanation is read whole, as written, beside the
// correct answer in balanced columns; a long one keeps its [S139-1] lead.
func TestReviewS1_ShortMultilineAnswerIsShownWhole(t *testing.T) {
	w := newWorld(t)
	answer := "It spreads people evenly between the groups.\nSo the groups end up comparable."
	review := reviewS1(t, w, "multi@example.com",
		map[string]any{"question": "What does randomizing balance?", "answer": "Confounding factors, known and unknown.\nSo outcome differences can be credited to the treatment.", "idea": "Trials"},
		srs.Close, answer)
	has(t, review, `data-comparison="balanced"`, `<dd class="compare-answer" data-submitted>`+answer+`</dd>`)
	hasNot(t, between(t, review, `class="compare review-compare`, "</dl>"), "Full answer")
}

// Code fences in a card's text are set as Geist Mono blocks, escaped,
// shown whole in the comparison; inline code is a <code> span.
func TestReviewS1_CodeAnswersAreMonospaceBlocks(t *testing.T) {
	w := newWorld(t)
	review := reviewS1(t, w, "code@example.com",
		map[string]any{"question": "Sum xs in Go.", "answer": "```go\ntotal := 0\nfor _, x := range xs {\n\ttotal += x\n}\n```", "idea": "Go"}, srs.Missed, "for x in xs")
	has(t, between(t, review, "data-core-answer", "</dd>"), `<pre class="code-block" data-lang="go"><code>total := 0`)
	css, _ := staticAsset(t, w, "/static/app.css")
	block := cssRule(t, css, ".code-block")
	has(t, block, "var(--mono)", "white-space: pre-wrap;", "overflow-wrap: anywhere;", "background: var(--sunken);")
	hasNot(t, block, "overflow-x: auto", "overflow: auto", "box-shadow")
}

// Related learning materials and bridge content: after grading, the
// Study materials drawer lists the card's materials (a diagram framed in
// mono) and then the ideas its idea connects to, as concept links to
// their pages, never links to their cards. Nothing of it while it waits.
func TestReviewS1_MaterialsDrawerShowsConnectedIdeas(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "ideas@example.com")
	raw, _ := json.Marshal(map[string]any{"items": []any{
		map[string]any{"question": "What is opportunity cost?", "answer": "The best option given up.", "idea": "Opportunity cost", "summary": "What a choice gives up."},
		map[string]any{"question": "Why leave sunk costs out?", "answer": "They cannot be recovered.", "idea": "Sunk costs",
			"relatedIdeas":  []string{"Opportunity cost"},
			"ideaResources": []any{map[string]any{"kind": "diagram", "title": "What still differs", "body": "A ── 40\nB ── 10"}}},
	}})
	if st, out := w.api("POST", "/api/v1/items", token, string(raw)); st != http.StatusCreated {
		t.Fatalf("POST items: %d %v", st, out)
	}
	body := b.mustGet("/study")
	for {
		it, ok := b.current(body)
		if !ok {
			t.Fatal("never reached the sunk cost card")
		}
		if it.Prompt != "Why leave sunk costs out?" {
			body = b.answerNext(it, "x")
			continue
		}
		hasNot(t, body, "data-connected-ideas", "Connected ideas", "What still differs")
		w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: ai.CriterionSentence(srs.Missed)}}
		review := b.answer(it, "idk")
		d := regexp.MustCompile(`(?s)<details[^>]*data-review-materials.*?</details>`).FindString(review)
		has(t, d, `class="connected-body is-diagram"`, "Connected ideas", `class="concept-link" href="/library/ideas/`,
			`#study-materials" data-connected-idea>Opportunity cost`, "What a choice gives up.")
		hasNot(t, d, `href="/library/items/`, "The best option given up.")
		break
	}
}
