package web_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestReviewCraft_ExactTextReviewHasTheRibbonInItsFirstView(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("ribbon@example.com")
	w.addExactText("ribbon@example.com", "Motto", "Know thyself well")
	line, _ := b.current(b.mustGet("/study"))
	review := b.answer(line, "Know yourself well")
	core := between(t, review, `class="compare review-compare`, "data-next-form")
	has(t, core,
		`id="word-comparison"`, `data-diff-ribbon data-diff-view="diff"`,
		`data-diff-legend>2 of 3 words match · 1 swapped</p>`,
		`data-diff-show="diff" aria-keyshortcuts="D">Differences</button>`,
		`data-diff-show="clean" aria-keyshortcuts="D">Clean text</button>`,
		`<del class="x-wrong"><span class="sr">you wrote: </span>yourself</del>`,
		`<span class="sr">the text has: </span><b class="x-char">th</b>yself</ins>`,
		`data-diff-pane="clean" hidden>Know thyself well</p>`,
		">Again</button>")
	has(t, review, "<dt>Differences or clean text</dt><dd><kbd>D</kbd></dd>")
	hasNot(t, review, `href="#word-comparison"`)
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, js, `var ribbon = key === "d" && $("[data-diff-ribbon]");`, "function showDiff(ribbon, view)")
}

func TestReviewCraft_VerdictCarriesItsIconAndDrawnStroke(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("verdict@example.com")
	w.addExactText("verdict@example.com", "Motto", "Know thyself well")
	line, _ := b.current(b.mustGet("/study"))
	review := b.answer(line, "Know yourself well")
	has(t, review, `<p class="verdict" data-verdict-line="missed"><span class="verdict-word"><svg`, `data-verdict-label>Incorrect</strong></span>`)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, "@keyframes verdict-draw { from { clip-path: inset(0 100% 0 0); }",
		`.session-review [data-verdict-line="missed"] .verdict-word::after { background: var(--missed); }`,
		".session-review .verdict-word::after, .diff-line .x-missing, .diff-ribbon .diff-line, .diff-ribbon .diff-clean, .review-related { animation: none !important; }")
}

func TestReviewCraft_ConnectedIdeasAfterGradingNeverBefore(t *testing.T) {
	w, b, token := agentWorld(t, "related@example.com")
	raw, _ := json.Marshal(map[string]any{"source": "test", "items": []map[string]any{
		{"question": "What flattens the forgetting curve?", "answer": "Successful recall", "idea": "Forgetting curve", "relatedIdeas": []string{"Spaced repetition"}},
		{"question": "What is spaced repetition?", "answer": "Reviews at growing intervals", "idea": "Spaced repetition", "summary": "Reviews timed to the edge of forgetting."},
	}})
	if status, out := w.api("POST", "/api/v1/items", token, string(raw)); status != http.StatusCreated {
		t.Fatalf("add: %d %v", status, out)
	}
	waiting := b.mustGet("/study")
	hasNot(t, waiting, "data-review-related", "Connected ideas")
	item, _ := b.current(waiting)
	review := b.answer(item, "recall")
	rel := between(t, review, "data-review-related", "</nav>")
	other := "Spaced repetition"
	if item.IdeaTitle == "Spaced repetition" {
		other = "Forgetting curve"
	}
	has(t, rel, `Connected ideas`, `data-related-idea>`, `<span class="related-name">`+other+`</span>`, "Linked idea")
	// Titles and summaries only: never another card's question or answer.
	hasNot(t, rel, "Reviews at growing intervals", "Successful recall", "What is spaced", "What flattens")
}

func TestReviewCraft_CodeAnswerReviewShowsTheBlock(t *testing.T) {
	w, b, token := agentWorld(t, "code@example.com")
	w.addCards(token, "Go", "How do you read a file?", "Use os.ReadFile:\n```go\ndata, err := os.ReadFile(\"a\")\n```")
	item, _ := b.current(b.mustGet("/study"))
	review := b.answer(item, "os.ReadFile")
	core := between(t, review, `class="compare review-compare`, "data-next-form")
	has(t, core, "data-rich", `<figure class="code-block" data-code-block>`, `<span class="code-line">data, err := os.ReadFile(`, `<dd data-read-answer hidden>`)
	hasNot(t, core, "```")
}
