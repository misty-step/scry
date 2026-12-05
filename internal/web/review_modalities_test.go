package web_test

import (
	"fmt"
	"net/http"
	"testing"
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
	linked := addIdea(`{"title":"Validators","summary":"A prerequisite for conditional requests.","ideaResources":[{"kind":"explainer","title":"Validator notes","body":"Validators distinguish versions."}]}`)
	ideaID := int64(linked["idea"].(map[string]any)["id"].(float64))
	source := addIdea(fmt.Sprintf(`{"title":"Conditional requests","linkIdeas":[%d],"ideaResources":[{"kind":"explainer","title":"Revalidation","body":"Revalidation saves a transfer when a cached copy is current."}]}`, ideaID))
	sourceID := int64(source["resources"].([]any)[0].(map[string]any)["id"].(float64))
	status, _ := w.api("POST", "/api/v1/items", token, fmt.Sprintf(`{"items":[{"idea":"Conditional requests","question":"What does a 304 mean?","answer":"The representation did not change.","sourceMaterialId":%d}]}`, sourceID))
	if status != http.StatusCreated {
		t.Fatalf("create card returned %d", status)
	}
	waiting := b.mustGet("/study")
	item, ok := b.current(waiting)
	if !ok {
		t.Fatal("no waiting card")
	}
	hasNot(t, waiting, "data-related-bridges", "Revalidation saves", "A prerequisite for")
	review := b.answer(item, "The representation did not change.")
	drawer := between(t, review, "data-related-bridges", "</details>")
	has(t, drawer, "Related Bridges", "Related concept", "Derived from", "Revalidation saves",
		"A prerequisite for", "Inspect", `target="_blank" rel="noopener"`)
	hasNot(t, drawer, "The representation did not change.")
}
