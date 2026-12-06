package web_test

import (
	"net/http"
	"strings"
	"testing"

	"golang.org/x/net/html"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestSemanticConceptGradingUI(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "semantic-concept@example.com")
	const reference = "Photosynthesis converts sunlight into chemical energy."
	const paraphrase = "Plants harness light to make sugars."
	w.addCards(token, "Plant biology", "What does photosynthesis do?", reference)
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "It explains how plants use light to make sugars."}}

	item, ok := b.current(b.mustGet("/study"))
	if !ok || item.Exact {
		t.Fatal("expected a conceptual card")
	}
	review := b.answer(item, paraphrase)
	has(t, review, "data-verdict-grade>Correct</span>", "data-verdict-label>Understood</span>", "data-submitted>"+paraphrase, reference,
		"It explains how plants use light to make sugars.")
	if calls := w.model.judgeCalls(); calls != 1 {
		t.Fatalf("conceptual answer called the model %d times, want 1", calls)
	}
	root, err := html.Parse(strings.NewReader(review))
	if err != nil {
		t.Fatal(err)
	}
	for node := range root.Descendants() {
		if node.Type != html.ElementNode {
			continue
		}
		if node.Data == "ins" || node.Data == "del" {
			t.Errorf("conceptual review renders <%s> word-diff markup", node.Data)
		}
		for _, attr := range node.Attr {
			if attr.Key == "id" && attr.Val == "word-comparison" ||
				attr.Key == "href" && attr.Val == "#word-comparison" {
				t.Error("conceptual review renders a word comparison")
			}
			if attr.Key == "class" {
				for _, class := range strings.Fields(attr.Val) {
					switch class {
					case "exact-line", "diff-del", "diff-ins", "word-diff", "x-wrong", "x-missing", "x-same":
						t.Errorf("conceptual review renders word-diff class %q", class)
					}
				}
			}
		}
	}
	b.next()

	status, _ := w.api("POST", "/api/v1/items", token, `{"items":[{"idea":"Exact recall","question":"Recite the line","answer":"Measure twice","exact":true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("creating exact card: HTTP %d", status)
	}
	item, ok = b.current(b.mustGet("/study"))
	if !ok || !item.Exact {
		t.Fatal("expected an exact-text card")
	}
	review = b.answer(item, "Measure once")
	if calls := w.model.judgeCalls(); calls != 1 {
		t.Fatalf("exact answer called the model %d additional times, want 0", calls-1)
	}
	has(t, review, `data-kind="exact"`, `id="word-comparison"`,
		`<span class="x-same">Measure</span>`,
		`<del class="x-wrong"><span class="sr">you wrote: </span>once</del>`,
		`<ins class="x-missing"><span class="sr">the text has: </span>twice</ins>`)
}
