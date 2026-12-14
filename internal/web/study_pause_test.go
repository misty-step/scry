package web_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"scry/internal/app"
)

// [FOCUS-1] The no-script submitter, G N and the footer all use the
// waiting form's pause action. The next lesson is independent of the draft.
func TestStory_FOCUS1_PauseToLearnAndResumeTheSameAnswer(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "pause-study@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	has(t, page, `id="study-answer"`, `form="study-answer" formaction="/study/pause" formnovalidate data-study-pause`, "Learn something new")
	card, ok := b.current(page)
	if !ok {
		t.Fatal("missing waiting card")
	}
	us := w.lib(email)
	sess, err := us.ActiveSession(ctx)
	if err != nil || sess == nil {
		t.Fatal(err)
	}
	study, item := learnID(sess.ID), learnID(card.ID)
	const draft = "I recall  a phrase\n\n  with a second line… "
	code, composer := b.post("/study/pause", "item_id", item, "study_id", study, "answer", strings.ReplaceAll(draft, "\n", "\r\n"))
	if code != http.StatusOK || b.path != "/learn" {
		t.Fatalf("pause led to %d %s", code, b.path)
	}
	has(t, composer, "data-ask-input")
	hasNot(t, composer, draft)
	if w.model.judgeCalls() != 0 || len(w.model.drafts) != 0 {
		t.Fatal("the interruption called a model")
	}
	paused, err := us.ActiveSession(ctx)
	if err != nil || paused == nil || paused.ID != sess.ID || paused.Current().AnswerDraft != draft || paused.Current().HelpDraft != nil {
		t.Fatalf("not an independent pending answer: %v", err)
	}
	raw, _ := json.Marshal(paused)
	if strings.Contains(string(raw), "I recall") {
		t.Fatal("a private draft is serializable")
	}
	_, _ = b.post("/learn", "q", "Why can I recognize a word but struggle to recall it?")
	w.app.WaitDrafts()
	lesson := b.mustGet(b.path)
	has(t, lesson, `href="/study?on=1">Resume study`)
	hasNot(t, lesson, draft)
	resumed := b.mustGet("/study?on=1")
	has(t, resumed, draft+"</textarea>")
	after, ok := b.current(resumed)
	if !ok || after.ID != card.ID || after.Sched != card.Sched {
		t.Fatal("the saved answer changed the question or schedule")
	}
	review := b.answer(card, card.Answer)
	has(t, review, "data-review")
	hasNot(t, review, draft, "data-study-pause")
	graded, err := us.ActiveSession(ctx)
	if err != nil || graded == nil || graded.Entries[0].AnswerDraft != "" || graded.PendingReviewID == 0 || w.model.judgeCalls() != 1 {
		t.Fatalf("independent grade failed to clear the draft: %v", err)
	}
	_, late := b.post("/study/pause", "item_id", item, "study_id", study, "answer", "late")
	has(t, late, "data-review")
}

// [FOCUS-1] Only the waiting, unaided card can be paused. The answer can
// move to assisted practice, but must never exist as two competing drafts.
func TestStory_FOCUS1_PauseCannotOverwriteAnAssistedOrDifferentCard(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "pause-stale@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	card, ok := b.current(b.mustGet("/study"))
	if !ok {
		t.Fatal("missing waiting card")
	}
	us := w.lib(email)
	sess, err := us.ActiveSession(ctx)
	if err != nil || sess == nil || len(sess.Entries) < 2 {
		t.Fatal("expected two entries")
	}
	item, study := learnID(card.ID), learnID(sess.ID)
	pause := func(session, id, draft string) string {
		t.Helper()
		_, page := b.post("/study/pause", "item_id", id, "study_id", session, "answer", draft)
		return page
	}
	long := strings.Repeat("é", app.MaxAnswerLen)
	has(t, pause(study, item, long+"overflow"), "data-ask-input")
	has(t, pause(learnID(sess.ID+1), item, "late session"), long+"</textarea>")
	has(t, pause(study, learnID(sess.Entries[1].Item.ID), "other item"), long+"</textarea>")
	_, page := b.post("/study/teach", "item_id", item, "study_id", study, "answer", "updated effort")
	has(t, page, "Continue answer")
	hasNot(t, page, "data-study-pause")
	has(t, pause(study, item, "late pause"), "Continue answer")
	assisted, err := us.ActiveSession(ctx)
	if err != nil || assisted == nil || assisted.Current().AnswerDraft != "" || assisted.Current().HelpDraft == nil || *assisted.Current().HelpDraft != "updated effort" {
		t.Fatalf("expected a single assisted draft: %v", err)
	}
	if w.model.judgeCalls() != 0 {
		t.Fatal("a pause or help invoked the judge")
	}
}
