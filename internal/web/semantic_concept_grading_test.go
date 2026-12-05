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
	b, token := s139Learner(t, w, "semantic-concept-grading@example.com")
	w.addCards(token, "Physics", "Why do orbiting astronauts appear weightless?", "Continuous free fall.")
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "Both are accelerating together."}}

	item, ok := b.current(b.mustGet("/study"))
	if !ok || item.Exact {
		t.Fatal("expected a conceptual card")
	}
	answer := "Crew and spacecraft accelerate together under gravity."
	review := b.answer(item, answer)
	has(t, review, `data-verdict-label>Correct</strong>`, "data-submitted>"+answer, "Continuous free fall.")
	if w.model.judgeCalls() != 1 {
		t.Fatal("expected the model to judge the conceptual answer")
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
			t.Errorf("conceptual review renders <%s> diff markup", node.Data)
		}
		for _, attr := range node.Attr {
			if attr.Key == "id" && attr.Val == "word-comparison" ||
				attr.Key == "href" && attr.Val == "#word-comparison" {
				t.Errorf("conceptual review renders %s=%q", attr.Key, attr.Val)
			}
			if attr.Key == "class" {
				for _, class := range strings.Fields(attr.Val) {
					switch class {
					case "exact-line", "x-same", "x-wrong", "x-missing", "diff-del", "diff-ins":
						t.Errorf("conceptual review renders diff class %q", class)
					}
				}
			}
		}
	}
	b.next()

	status, body := w.api("POST", "/api/v1/items", token, `{"items":[{"idea":"Exact recall","question":"Recite the line","answer":"Measure twice","exact":true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("creating exact card: HTTP %d: %s", status, body)
	}
	item, ok = b.current(b.mustGet("/study"))
	if !ok || !item.Exact {
		t.Fatal("expected an exact-text card")
	}
	review = b.answer(item, "Measure once")
	has(t, review, `data-kind="exact"`, `id="word-comparison"`,
		`<span class="x-same">Measure</span>`,
		`<del class="x-wrong"><span class="sr">you wrote: </span>once</del>`,
		`<ins class="x-missing"><span class="sr">the text has: </span>twice</ins>`)
	if w.model.judgeCalls() != 1 {
		t.Fatal("exact-text answer was sent to the model")
	}
}
