package web_test

import (
	"context"
	"fmt"
	"testing"

	"scry/internal/ai"
)

// [DIAGRAM-STUDY-1] [LEARN-3] A card whose concept has a step diagram
// shows that animated diagram, not its supplemental PNG, in both visual
// slots of real Study: the Learn stage's plate and the review after an
// answer. The PNG stays stored (an upgrade, not a deletion).
func TestStory_LEARN_DiagramBeatsSupplementalPNGInStudy(t *testing.T) {
	email := "diagram-over-png@example.com"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	w.app.ImageGenerator = ai.FakeImageGenerator{}
	ids := w.addCards(token, "TCP three-way handshake", "What three segments open a TCP connection?", "SYN, SYN-ACK, ACK.")
	code, out := w.api("POST", fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, ids[0]), token,
		`{"prompt":"Draw the handshake.", "alt_text":"Two lifelines with three arrows."}`)
	if code != 201 {
		t.Fatalf("generate supplemental aid: %d %v", code, out)
	}
	if aids, err := w.lib(email).VisualAids(context.Background(), ids[0], true); err != nil || aids.Supplemental.ID == 0 {
		t.Fatalf("supplemental aid not stored: %v %v", aids, err)
	}

	// Learn stage: Show me (the diagnostic's stuck action) opens the
	// micro-intuition with the diagram in the plate slot.
	page := b.mustGet("/study")
	phase, id := learnStage(t, page)
	if phase != "diagnose" || id != ids[0] {
		t.Fatalf("Learn stage = %s on %d", phase, id)
	}
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "tell")
	has(t, page, `data-learn-diagram`)
	checkFigure(t, figureOf(t, page), "tcp-three-way-handshake", 5)
	hasNot(t, page, "/api/v1/visual-aids/", "data-plate-zoom")

	// Back to recall, answer: the review's visual slot is the diagram too.
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	has(t, page, "data-asking", `data-diagram-warm`)
	hasNot(t, page, "data-diagram-spec") // the waiting card warms the engine, never the spec
	_, page = b.post("/study/answer", "item_id", learnID(id), "answer", "SYN, SYN-ACK, ACK")
	has(t, page, "data-review", `data-review-diagram`)
	checkFigure(t, figureOf(t, page), "tcp-three-way-handshake", 5)
	hasNot(t, page, "/api/v1/visual-aids/")

	// A card without a diagram keeps its supplemental PNG in the review.
	other := w.addCards(token, "Spoons and cups", "How many teaspoons in a tablespoon?", "Three.")
	if code, out := w.api("POST", fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, other[0]), token,
		`{"prompt":"Draw three spoons.", "alt_text":"Three teaspoons beside one tablespoon."}`); code != 201 {
		t.Fatalf("generate fallback aid: %d %v", code, out)
	}
	if aids, _ := w.lib(email).VisualAids(context.Background(), other[0], true); aids.Supplemental.ID == 0 {
		t.Fatal("fallback aid missing")
	}
}
