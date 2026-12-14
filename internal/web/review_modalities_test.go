package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"golang.org/x/net/html"
	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

func TestReviewClozeRevealKeepsAnswerOutOfWaitingMarkup(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "cloze@example.com")
	w.addCards(token, "Astronomy", "The outermost layer of the Sun is the […].", "corona")
	waiting := b.mustGet("/study")
	item, ok := b.current(waiting)
	if !ok {
		t.Fatal("no waiting card")
	}
	has(t, waiting, "data-cloze", "recall-blank", `aria-keyshortcuts="Space"`)
	hasNot(t, waiting, "corona", "data-cloze-revealed", "data-related-bridges")
	status, review := b.post("/study/answer", "item_id", fmt.Sprint(item.ID), "reveal", "1")
	if status != http.StatusOK {
		t.Fatalf("reveal returned %d", status)
	}
	has(t, review, "data-cloze-revealed", "corona", "No answer given.")
	hasNot(t, review, "data-related-bridges")
}

func TestReviewRelatedBridgesShowsOnlyLinkedConceptsAndCitedExcerptsAfterAnswer(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "related-bridges@example.com")
	addIdea := func(body string) map[string]any {
		t.Helper()
		status, result := w.api("POST", "/api/v1/ideas", token, body)
		if status != http.StatusCreated {
			t.Fatalf("create concept returned %d: %v", status, result)
		}
		return result
	}
	linked := addIdea(`{"title":"Validators","summary":"Validators identify a cached response.","ideaResources":[{"kind":"explainer","title":"Validator notes","body":"Validators distinguish versions."}]}`)
	ideaID := int64(linked["idea"].(map[string]any)["id"].(float64))
	source := addIdea(fmt.Sprintf(`{"title":"Conditional requests","linkIdeas":[%d],"ideaResources":[{"kind":"explainer","title":"Revalidation","body":"Revalidation saves a transfer when a cached copy is current."}]}`, ideaID))
	sourceID := int64(source["resources"].([]any)[0].(map[string]any)["id"].(float64))
	status, _ := w.api("POST", "/api/v1/items", token, fmt.Sprintf(`{"items":[{"idea":"Conditional requests","question":"What does a 304 mean?","answer":"The representation did not change.","sourceMaterialId":%d,"resources":[{"kind":"explainer","title":"Notes","body":"Check the response headers."}]}]}`, sourceID))
	if status != http.StatusCreated {
		t.Fatalf("create card returned %d", status)
	}
	waiting := b.mustGet("/study")
	item, ok := b.current(waiting)
	if !ok {
		t.Fatal("no waiting card")
	}
	hasNot(t, waiting, "data-related-bridges", "Revalidation saves", "Validators identify")
	review := b.answer(item, "The representation did not change.")
	drawer := between(t, review, "data-related-bridges", "</details>")
	has(t, drawer, "Related concepts", "Validators identify", "Inspect Validators, Related",
		"Inspect", `target="_blank" rel="noopener"`, fmt.Sprintf(`href="/library/ideas/%d"`, ideaID))
	hasNot(t, drawer, "recall-relation", "Builds on", "Prerequisite", "Derived from", "Revalidation saves", "The representation did not change.")
	checkMaterials := func(page string) {
		t.Helper()
		materials := between(t, page, "data-review-materials", "</ul>")
		has(t, materials, "Revalidation saves", "Check the response headers.")
		if strings.Count(page, "Revalidation saves") != 1 {
			t.Fatal("the cited reading must appear once, under Study materials")
		}
	}
	checkMaterials(review)

	// Only a directed edge can make the linked idea a prerequisite. It
	// still has just one entry, even with both kinds of link.
	lib := w.lib("related-bridges@example.com")
	if err := lib.SetConceptEdge(ctx, ideaID, item.IdeaID, store.Prerequisite, .9); err != nil {
		t.Fatal(err)
	}
	drawer = between(t, b.mustGet("/study"), "data-related-bridges", "</details>")
	has(t, drawer, "Prerequisites", "Inspect Validators, Prerequisite", "Validators identify")
	hasNot(t, drawer, "recall-relation", "Builds on this")
	if strings.Count(drawer, "Validators identify") != 1 {
		t.Fatal("duplicate idea in prerequisites")
	}
	next, err := lib.CreateIdea(ctx, 0, "Cache invalidation", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if err := lib.SetConceptEdge(ctx, item.IdeaID, next, store.Prerequisite, .8); err != nil {
		t.Fatal(err)
	}
	if _, err := lib.CreateIdea(ctx, item.IdeaID, "Proxy caches", "", "", w.now()); err != nil {
		t.Fatal(err)
	}
	drawer = between(t, b.mustGet("/study"), "data-related-bridges", "</details>")
	has(t, drawer, "Connections")
	for title, relation := range map[string]string{
		"Validators": "Prerequisite", "Cache invalidation": "Builds on this", "Proxy caches": "Related",
	} {
		row := between(t, drawer, "Inspect "+title+", "+relation, "</a>")
		_, afterTitle, found := strings.Cut(row, `class="recall-bridge-title">`+title+`</span>`)
		if !found || !strings.Contains(afterTitle, `class="recall-relation">`+relation+`</span>`) {
			t.Errorf("expected %s before %s in %s", title, relation, row)
		}
	}

	if _, err := lib.EditItemIdea(ctx, item.ID, item.Prompt, item.Answer, "HTTP responses", w.now()); err != nil {
		t.Fatal(err)
	}
	moved := b.mustGet("/study")
	hasNot(t, moved, "data-related-bridges")
	checkMaterials(moved)
}

func TestCorrectNATOReviewDOMShowsOneScheduleAndNoSiblingChunk(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("nato-review-dom@example.com")
	b.addSet("nato-alphabet")
	it, ok := b.current(b.mustGet("/study"))
	if !ok {
		t.Fatal("missing NATO card")
	}
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "Correct code word."}}
	body := b.answer(it, it.Answer)
	hasNot(t, body, "data-explain-label", "data-related-bridges", "Related Bridges", "data-interval")
	root, err := html.Parse(strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	found := map[string]int{}
	for node := range root.Descendants() {
		for _, attr := range node.Attr {
			switch attr.Key {
			case "data-next":
				if node.FirstChild == nil || node.FirstChild.Type != html.TextNode || node.FirstChild.Data != "Next card" || node.FirstChild.NextSibling != nil {
					t.Error("unexpected Next card content")
				}
			case "data-next-rel", "data-stability", "data-difficulty", "data-trail-verdict":
				var disclosure *html.Node
				for p := node.Parent; p != nil; p = p.Parent {
					if p.Data == "details" {
						disclosure = p
						break
					}
				}
				if disclosure == nil {
					t.Fatalf("%s outside schedule disclosure", attr.Key)
				}
				for _, a := range disclosure.Attr {
					if a.Key == "open" {
						t.Error("technical details open by default")
					}
				}
				if attr.Key == "data-trail-verdict" && (node.FirstChild != nil || attr.Val != "right") {
					t.Error("history should contain one empty verdict dot")
				}
			default:
				continue
			}
			found[attr.Key]++
		}
	}
	for _, key := range []string{"data-next", "data-next-rel", "data-stability", "data-difficulty", "data-trail-verdict"} {
		if found[key] != 1 {
			t.Errorf("%s count %d", key, found[key])
		}
	}
}
