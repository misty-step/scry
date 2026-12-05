package web_test

import (
	"fmt"
	"net/http"
	"strings"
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

// Track C-1: every literal […] stays a fixed placeholder until grading and
// the canonical answer covering both blanks is the reveal. An older Anki
// hint in ordinary brackets keeps the ordinary controls (Space dictates).
func TestReviewClozeTwoBlanksRevealOneAnswerAndAnkiHintKeepsOrdinaryControls(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "cloze-two@example.com")
	w.addCards(token, "Go slices", "A Go […] is a view into an underlying […].", "slice; array")
	waiting := b.mustGet("/study")
	item, ok := b.current(waiting)
	if !ok {
		t.Fatal("no waiting card")
	}
	prompt := between(t, waiting, `id="prompt"`, "</h1>")
	if n := strings.Count(prompt, `class="recall-blank"`); n != 2 {
		t.Fatalf("%d placeholders in %s", n, prompt)
	}
	hasNot(t, waiting, "slice; array", "data-cloze-revealed")
	_, review := b.post("/study/answer", "item_id", fmt.Sprint(item.ID), "reveal", "1")
	has(t, review, "data-cloze-revealed", "slice; array", "No answer given.")

	hint, hintToken := s139Learner(t, w, "anki-hint@example.com")
	w.addCards(hintToken, "Geography", "The capital of France is [city].", "Paris")
	waiting = hint.mustGet("/study")
	has(t, waiting, "The capital of France is [city].", "Dictate (empty answer)")
	hasNot(t, waiting, "data-cloze", "recall-blank", `aria-keyshortcuts="Space"`, "Reveal (empty answer)")
}
