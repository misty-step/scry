package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/store"
)

func TestStory_FB2_FlagThroughoutStudyWithoutGrading(t *testing.T) {
	const owner = "question-feedback@example.com"
	w, b, token := agentWorld(t, owner)
	w.app.Cfg.LearnFirst = true
	const question = "Who coined the term, and what does it mean?"
	ids := w.addCards(token, "Teaching", question, "Example reference")
	us := w.lib(owner)
	id := ids[0]
	ref := fmt.Sprintf("scry#%d", id)
	check := func(page string) {
		t.Helper()
		has(t, page, `data-feedback-card="`+learnID(id)+`"`, `aria-controls="question-sheet"`, "Flag question",
			`data-prefix="`+store.QuestionFlagPrefix+`"`, "Asks more than one thing")
		if strings.Count(page, "data-card-feedback") != 1 {
			t.Fatal("expected exactly one card report action")
		}
	}
	page := b.mustGet("/study")
	has(t, page, `data-phase="preview"`, question)
	check(page)
	calls := w.model.judgeCalls()
	flag := func() {
		t.Helper()
		body := map[string]string{"path": "/study", "card_ref": ref, "note": store.QuestionFlagPrefix + "Asks more than one thing"}
		if code, response := b.fb1Post("/settings/feedback", body, true); code != http.StatusCreated {
			t.Fatalf("flag: %d %s", code, response)
		}
	}
	flag()
	page = b.mustGet("/study")
	has(t, page, `data-phase="preview"`)
	hasNot(t, page, "Example reference")
	_, lesson := b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	check(lesson)
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	check(page)
	card, ok := b.current(page)
	if !ok || card.ID != id || card.Sched.Reps != 0 || w.model.judgeCalls() != calls {
		t.Fatal("report advanced or graded the card")
	}
	check(b.answer(card, "An attempt"))
	before, err := us.Item(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	flag()
	after, err := us.Item(ctx, id)
	if err != nil || after.Sched != before.Sched || w.model.judgeCalls() != calls+1 {
		t.Fatal("a report changed the grade or schedule")
	}
	check(b.mustGet("/study"))
}

// [FB-2] A report remains available while editing the card that prompted it.
func TestStory_FB2_QuestionFeedbackInCardEditor(t *testing.T) {
	const owner = "flags@example.com"
	w, b, token := agentWorld(t, owner)
	ids := w.addCards(token, "Books", "Who wrote it and when?", "A writer, in 1900", "Where was it printed?", "Paris")
	path := fmt.Sprintf("/library/items/%d", ids[0])
	hasNot(t, b.mustGet(path), `id="question-feedback"`)
	send := func(id int64, note string) {
		t.Helper()
		payload := map[string]string{"path": "/study", "card_ref": fmt.Sprintf("scry#%d", id), "note": note}
		if code, body := b.fb1Post("/settings/feedback", payload, true); code != http.StatusCreated {
			t.Fatalf("feedback: %d %s", code, body)
		}
	}
	send(ids[0], "Flagged question · Asks more than one thing.")
	send(ids[0], "Flagged question · Other\nSeparate author from date.\nKeep the author first.")
	send(ids[0], "General app feedback about the header")
	send(ids[1], "Flagged question · Other\nDifferent card")

	peer := w.browser()
	peer.signUpNoCard("flags-peer@example.com")
	if code, _ := peer.get(path); code != http.StatusNotFound {
		t.Fatalf("peer saw another learner's card: %d", code)
	}
	// Even a stored row with the same reference under a different owner is private.
	foreign := store.Feedback{Path: "/study", CardRef: fmt.Sprintf("scry#%d", ids[0]), Note: "Flagged question · Other\nPeer note"}
	if _, err := w.lib("flags-peer@example.com").AddFeedback(ctx, foreign, w.now(), false); err != nil {
		t.Fatal(err)
	}
	page := b.mustGet(path)
	has(t, page, `class="mb-accordion" data-capture-private`, `<details id="question-feedback">`)
	reports := between(t, page, `<details id="question-feedback">`, "</details>")
	has(t, reports, "Recent question feedback", "Asks more than one thing.", "Separate author from date.\nKeep the author first.", w.now().Format(time.RFC3339))
	hasNot(t, reports, "General app feedback", "Different card", "Peer note", "Flagged question ·", "<img")
	if strings.Index(reports, "Separate author") > strings.Index(reports, "Asks more") {
		t.Fatal("expected the newest report first, including when times tie")
	}
	_, edited := b.post(path, "prompt", "Who wrote it?", "answer", "A writer")
	has(t, edited, "Who wrote it?", "Separate author from date.")

	for i := 1; i <= 5; i++ {
		send(ids[0], fmt.Sprintf("Flagged question · Other\nRevision %d", i))
	}
	send(ids[0], "Unrelated layout feedback")
	reports = between(t, b.mustGet(path), `<details id="question-feedback">`, "</details>")
	has(t, reports, "Revision 5", "Revision 1")
	hasNot(t, reports, "Separate author", "Asks more", "Unrelated layout feedback")
}
