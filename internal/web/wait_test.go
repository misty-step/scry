package web_test

import (
	"strings"
	"testing"
)

// WAIT-1. Exercise the actual starter lesson including the handoff from
// guided practice. Every phase has a stable place for progress or retry.
func TestStory_WAIT_1_StudyActionsKeepTheirStatusWithTheQuestion(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("study-waits@example.test")
	b.addSet("mental-models")
	page := b.mustGet("/study")
	_, id := learnStage(t, page)
	check := func(phase string) {
		t.Helper()
		current, item := learnStage(t, page)
		if current != phase || item != id {
			t.Fatalf("got %q on %d, want %q on %d", current, item, phase, id)
		}
		if strings.Count(page, "data-learn-status") != 1 {
			t.Fatalf("%s needs a single stage status", phase)
		}
		has(t, page, `class="meta status-line learn-wait"`, `role="status"`, `/static/learn.css?v=`)
		hasNot(t, page, "Opening lesson", "Checking answer", "Loading next card")
	}
	check("preview")
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	check("teach")
	for _, action := range []string{"ask", "check"} {
		form := between(t, page, `data-learn-form="`+action+`"`, "</form>")
		has(t, form, `role="status" data-learn-local`)
	}
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "check")
	check("check")
	_, page = b.post("/study/learn/answer", "item_id", learnID(id), "step", learnStepRE.FindStringSubmatch(page)[1], "answer", "Keep verified facts")
	check("done")
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	has(t, page, `data-answer-form`, `aria-live="polite" data-status`)
	it, ok := b.current(page)
	if !ok || it.ID != id {
		t.Fatal("expected the same item in recall")
	}
	review := b.answer(it, "Keep verified facts")
	has(t, review, `data-next-form`, `role="status" data-next-status`)
}
