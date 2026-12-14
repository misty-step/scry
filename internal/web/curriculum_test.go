package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

// [PLAN-1] [PLAN-2] Study is usable without ever accepting a proposal.
// No answer or lesson appears in the HTML before an explicit request.
func TestStory_PLAN1_PracticeInsideStudy(t *testing.T) {
	const email = "goal@example.com"
	const settings = "/settings/practice"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	ids := w.addCards(token, "Economics", "What is opportunity cost?", "The best alternative given up.")
	at := w.now().Add(-24 * time.Hour)
	if _, err := us.RecordReview(ctx, store.Review{ItemID: ids[0], At: at, Verdict: srs.Close},
		srs.State{Reps: 1, Last: at, Due: w.now().Add(240 * time.Hour), Stability: 12, Difficulty: 5}, false); err != nil {
		t.Fatal(err)
	}
	hasNot(t, b.mustGet("/library"), `href="/plan"`, "Practice plan")
	has(t, b.mustGet("/settings"), `href="/settings/practice"`)
	has(t, b.mustGet(settings), `href="/settings/practice" aria-current="page">Study`, "Focus", "Library analysis")
	hasNot(t, b.mustGet("/plan"), "No suggestions yet", "Practice plan", "data-practice>")
	if b.path != "/study" {
		t.Fatalf("empty plan went to %s", b.path)
	}
	post := func(path string, fields ...string) string {
		t.Helper()
		status, body := b.post(path, fields...)
		if status != http.StatusOK {
			t.Fatalf("post %s status %d", path, status)
		}
		return body
	}
	has(t, post(settings, "action", "goal", "focus", "apply", "goal", "Use economics", "revision", "0"), "Use economics")
	ceiling := fmt.Sprint(w.app.CurriculumBudget())
	if status, _ := b.post(settings, "action", "run", "revision", "1", "run", "0", "batches", "1", "ceiling", "1"); status != 409 {
		t.Fatalf("changed cost: %d", status)
	}
	has(t, post(settings, "action", "run", "revision", "1", "run", "0", "batches", "1", "ceiling", ceiling), "Analyzing")
	if err := w.app.WorkCurriculum(ctx); err != nil {
		t.Fatal(err)
	}
	plan, err := us.PracticePlan(ctx, w.now())
	if err != nil || len(plan.Suggestions) != 1 || plan.Analyzed != 1 {
		t.Fatalf("plan: %+v %v", plan, err)
	}
	p := plan.Suggestions[0]
	path := "/plan/" + p.ID
	has(t, b.mustGet(settings+"?pick="+p.ID), "Why this?", "Save for later", "Skip")
	decide := func(action string) string { return post(settings, "action", action, "revision", "1", "proposal", p.ID) }
	has(t, decide("skip"), "skipped", "Undo")
	hasNot(t, b.mustGet("/study"), p.Question)
	has(t, decide("undo"), p.Question)
	has(t, decide("apply"), "Up next")
	has(t, b.mustGet("/study"), p.Question)
	has(t, b.mustGet(path+"/check"), "data-practice", p.Question, path+"/answer")
	has(t, decide("undo"), p.Question)

	calls := w.model.judgeCalls()
	for _, page := range []string{"/study", "/plan"} {
		html := b.mustGet(page)
		has(t, html, p.Question, "Economics", "Teach me", path+"/answer", "data-mic", "Check answer", "voice.js")
		hasNot(t, html, p.Answer, p.Lesson, p.Title, p.Reason, "Practice plan", "Plan this next")
		if strings.Count(html, p.Question) != 1 {
			t.Fatal("repeated question")
		}
	}
	hasNot(t, b.mustGet("/study/done?rest=1"), p.Question)
	draft := "Attending the concert."
	has(t, post(path+"/teach", "answer", draft, "revision", "1"), draft, p.Lesson, p.Question)
	after, err := us.PracticePlan(ctx, w.now())
	if err != nil || after.Planned != nil || after.Reviews != 1 || w.model.judgeCalls() != calls || len(after.Recent) != 0 {
		t.Fatalf("view/reveal modified practice %+v %v", after, err)
	}
	if status, body := b.post(path+"/answer", "revision", "0", "answer", draft); status != 409 || !strings.Contains(body, draft) {
		t.Fatalf("stale draft: %d", status)
	}
	if status, body := b.post(path+"/answer", "revision", "1", "answer", " "); status != 422 || !strings.Contains(body, p.Question) {
		t.Fatalf("blank answer: %d", status)
	}
	for range 2 {
		result := post(path+"/answer", "revision", "1", "answer", draft)
		has(t, result, p.Answer, p.Question, p.Lesson, draft, "Compare answers", "With help", "Done")
		hasNot(t, result, "Back to plan", "Plan this next")
	}
	after, err = us.PracticePlan(ctx, w.now())
	if err != nil || after.Reviews != 1 || after.Planned != nil || len(after.Recent) != 1 || !after.Recent[0].Assisted || after.Recent[0].Result == "" || after.Recent[0].Later != "" || w.model.judgeCalls() != calls+1 {
		t.Fatalf("practice changed recall %+v %v", after, err)
	}
	hasNot(t, b.mustGet("/study"), p.Question)
}

// A session break offers practice only after the scheduled queue is clear.
func TestStory_PLAN1_DueBeforePractice(t *testing.T) {
	const email = "due-first@example.com"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	ids := w.addCards(token, "Economics", "What is opportunity cost?", "The best alternative given up.", "What is a price?", "What a buyer pays.")
	at := w.now().Add(-24 * time.Hour)
	for i, id := range ids {
		due := w.now().Add(240 * time.Hour)
		if i == 1 {
			due = at
		}
		if _, err := us.RecordReview(ctx, store.Review{ItemID: id, At: at, Verdict: srs.Close}, srs.State{Reps: 1, Last: at, Due: due, Stability: 12, Difficulty: 5}, false); err != nil {
			t.Fatal(err)
		}
	}
	card, err := us.PlanCard(ctx, ids[0], w.now())
	if err != nil {
		t.Fatal(err)
	}
	p, err := us.Propose(ctx, ids[0], card.Revision, store.Insight{Kind: "bridge", Title: "Free tickets", Question: "What if a concert is free?", Answer: "It still costs time.", Lesson: "Time at the concert replaces time elsewhere."}, "Tutor", w.now())
	if err != nil {
		t.Fatal(err)
	}
	html := b.mustGet("/study")
	has(t, html, "What is a price?")
	hasNot(t, html, p.Question)
	b.answer(mustItem(t, us, ids[1]), "What a buyer pays.")
	html = b.next()
	has(t, html, "Done.", "data-done-reviews>1<", "data-done-continue", `href="/study/done?more=1"`)
	hasNot(t, html, p.Question, "data-practice>", "data-fit-form")
	html = b.mustGet("/study/done?more=1")
	has(t, html, p.Question, "Session summary", "data-done-reviews>1<", "data-done-continue")
	hasNot(t, html, p.Answer)
	ended, err := us.LastEndedSession(ctx)
	if err != nil || ended == nil {
		t.Fatal("missing completed session", err)
	}
	session := fmt.Sprint(ended.ID)
	has(t, html, `name="session" value="`+session+`"`, `rest=1&session=`+session)
	hasNot(t, b.mustGet("/study/done?rest=1"), p.Question, "data-done-reviews")
	hasNot(t, b.mustGet("/study/done?rest=1&session=999999"), p.Question, "data-done-reviews")
	finished := b.mustGet("/study/done?rest=1&session=" + session)
	has(t, finished, "Done.", "data-done-reviews>1<")
	hasNot(t, finished, p.Question)
}
