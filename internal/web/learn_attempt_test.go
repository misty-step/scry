package web_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestStory_LEARN7_PracticeAfterMissKeepsReviewAndHidesAnswer(t *testing.T) {
	w := newWorld(t)
	const email = "practice-again@example.com"
	b, card := seedEricsson(t, w, email)
	w.model.script = []ai.Judgment{
		{Verdict: srs.Missed, Reason: "Repetition alone leaves out feedback."},
		{Verdict: srs.Right, Reason: "You named a focused exercise and a feedback loop."},
	}
	b.mustGet("/study")
	const first = "Repeat the whole piece."
	b.answer(card, first)
	us := w.lib(email)
	sess, err := us.ActiveSession(ctx)
	if err != nil || sess == nil {
		t.Fatalf("session: %v", err)
	}
	before, err := us.Item(ctx, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := us.EditItemIdea(ctx, card.ID, "An edited prompt?", "An edited answer.", card.IdeaTitle, w.now()); err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/concepts/%d/tutor?card=%d&review=%d", card.IdeaID, card.ID, sess.PendingReviewID)
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
	req.Header.Set("Accept", "text/html")
	_, tutor := b.do(req)
	has(t, tutor, "Try again from memory", "feedback tells you", "violin teacher", "Save to concept")
	post := func(action string, kv ...string) string {
		t.Helper()
		args := []string{"study_id", learnID(sess.ID), "review_id", learnID(sess.PendingReviewID), "item_id", learnID(card.ID)}
		code, page := b.post("/study/learn/"+action, append(args, kv...)...)
		if code != 200 {
			t.Fatalf("%s = %d", action, code)
		}
		return page
	}
	hasNot(t, post("move", "to", "retry", "review_id", learnID(sess.PendingReviewID+1)), "Practice only")
	page := post("move", "to", "retry")
	has(t, page, ericssonPrompt, "Practice only", "Back to review", "data-learn-input")
	hasNot(t, page, ericssonAnswer, first, "violin teacher", "data-canonical", "data-save-source", "An edited answer.")
	page = post("answer", "phase", "retry", "step", "0", "answer", "Feedback on an isolated motion guides each correction.")
	has(t, page, "data-learn-feedback", "Back to review", "Try again from memory")
	post("answer", "phase", "retry", "step", "0", "answer", "duplicate")
	if n := w.model.judgeCalls(); n != 2 {
		t.Fatalf("got %d judgments", n)
	}
	judged := w.model.judged[1]
	if judged.Expected != ericssonAnswer || judged.Question != ericssonPrompt {
		t.Fatalf("retry graded against a different card: %+v", judged)
	}
	after, err := us.Item(ctx, card.ID)
	if err != nil || before.Sched != after.Sched {
		t.Fatalf("retry moved schedule: %+v, %v", after.Sched, err)
	}
	history, err := us.History(ctx, card.ID)
	if err != nil || len(history) != 1 || history[0].Answer != first {
		t.Fatalf("unexpected grade: %+v %v", history, err)
	}
	afterSession, err := us.ActiveSession(ctx)
	if err != nil || afterSession == nil || afterSession.PendingReviewID != sess.PendingReviewID {
		t.Fatal("practice lost pending review")
	}
	has(t, b.mustGet("/study?on=1"), first, "data-review")
}

func TestStory_LEARN8_SavedSourceIsPrivateDurableAndIdempotent(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	search := &tutorSearch{}
	w.app.References = search
	b := w.browser()
	const email = "reference-owner@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	us := w.lib(email)
	page := b.mustGet("/study")
	_, id := learnStage(t, page)
	card, err := us.Item(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	const title = "The ICAO spelling alphabet"
	hasNot(t, page, title, "data-save-source")
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	has(t, page, "Worked example", card.Answer+" Seven", title, "Save to concept", "Further reading")
	if search.calls != 0 {
		t.Fatal("opening a lesson sent private data to search")
	}
	form := between(t, page, "data-save-source>", "</form>")
	fields := url.Values{}
	for _, k := range []string{"title", "url", "body", "kind", "csrf"} {
		_, tail, ok := strings.Cut(form, `name="`+k+`" value="`)
		if !ok {
			t.Fatalf("missing %s", k)
		}
		value, _, _ := strings.Cut(tail, `"`)
		fields.Set(k, value)
	}
	if fields.Get("title") != title {
		t.Fatal("unexpected source")
	}
	ideaPath := "/library/ideas/" + learnID(card.IdeaID)
	for range 2 {
		req, _ := http.NewRequest(http.MethodPost, w.srv.URL+ideaPath+"/materials", strings.NewReader(fields.Encode()))
		req.Header.Set("Accept", "application/json")
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		status, body := b.do(req)
		if status != 200 || !strings.Contains(body, `"saved":true`) {
			t.Fatalf("save source = %d %s", status, body)
		}
	}
	w.advance(8 * 24 * time.Hour)
	refs, err := us.IdeaResources(ctx, card.IdeaID)
	if err != nil || len(refs) != 1 || refs[0].URL != fields.Get("url") || refs[0].Body != fields.Get("body") {
		t.Fatalf("persisted refs: %+v %v", refs, err)
	}
	has(t, b.mustGet(ideaPath), title)
	lesson := b.mustGet("/study?on=1&learn=1")
	has(t, lesson, "Notes and sources", title)
	if strings.Count(lesson, fields.Get("url")) != 1 {
		t.Fatal("the saved source is repeated as a suggestion")
	}
	other := w.browser()
	other.signUp("reference-other@example.com")
	if status, _ := other.post(ideaPath+"/materials", "title", "Foreign", "url", fields.Get("url"), "kind", "link"); status != 404 {
		t.Fatalf("foreign save = %d", status)
	}
}

func TestStory_LEARN8_TeachShowsCitedNoteThenCardAndConceptMaterials(t *testing.T) {
	w, b, token := agentWorld(t, "my-materials@example.com")
	w.app.Cfg.LearnFirst = true
	status, idea := w.api("POST", "/api/v1/ideas", token, `{"title":"Probability","ideaResources":[
		{"kind":"explainer","title":"Notebook","body":"Restrict the sample to rainy days.\nThen count the late trains."},
		{"kind":"explainer","title":"Older note","body":"Other relevant ideas."},
		{"kind":"article","title":"Timetable","url":"https://reading.example/times","body":"Morning service."},
		{"kind":"explainer","title":"Example cases","body":"Five trains were late."},
		{"kind":"explainer","title":"Newest note","body":"Twenty rainy days."}
	]}`)
	if status != 201 {
		t.Fatalf("create study material %d: %v", status, idea)
	}
	source := int64(idea["resources"].([]any)[0].(map[string]any)["id"].(float64))
	ideaID := int64(idea["idea"].(map[string]any)["id"].(float64))
	status, added := w.api("POST", "/api/v1/items", token, fmt.Sprintf(`{"items":[{"idea":"Probability","question":"What is the denominator?","answer":"The conditioning event.","sourceMaterialId":%d,"resources":[{"kind":"explainer","title":"From this card","body":"The weather decides which days count."}]}]}`, source))
	if status != 201 {
		t.Fatalf("create card %d: %v", status, added)
	}
	first := b.mustGet("/study")
	hasNot(t, first, "Notebook", "rainy days", "reading.example", "data-lesson-sources")
	_, id := learnStage(t, first)
	_, page := b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	reading := between(t, page, "data-lesson-sources", "</details>")
	has(t, reading, "Notes and sources · 5", "SOURCE", "Notebook", "Restrict the sample to rainy days.\nThen count the late trains.", "From this card", "Newest note", "Morning service.", `href="https://reading.example/times"`, fmt.Sprintf("/library/ideas/%d#study-materials", ideaID))
	hasNot(t, reading, "Older note")
	if strings.Index(reading, "Notebook") > strings.Index(reading, "From this card") || strings.Index(reading, "From this card") > strings.Index(reading, "Newest note") {
		t.Fatal("citation and card material must precede concept notes")
	}
	// Moving a card preserves its citation but does not include the rest
	// of the old concept. Removing the old concept hides that citation.
	status, _ = w.api("PATCH", "/api/v1/items/"+learnID(id), token, `{"idea":"Train delays"}`)
	if status != 200 {
		t.Fatalf("move card %d", status)
	}
	moved := b.mustGet("/study")
	has(t, moved, "Notebook", "From this card")
	hasNot(t, moved, "Timetable", "Newest note")
	status, _ = w.api("DELETE", "/api/v1/ideas/"+learnID(ideaID), token, "")
	if status != 200 {
		t.Fatalf("remove concept %d", status)
	}
	page = b.mustGet("/study")
	has(t, page, "From this card")
	hasNot(t, page, "Notebook")
	_, recall := b.post("/study/learn/done", "item_id", learnID(id))
	has(t, recall, "data-answer-input")
	hasNot(t, recall, "From this card", "data-lesson-sources")
}
