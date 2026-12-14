package web_test

import (
	"fmt"
	"net/http"
	"testing"
)

// [PLAN-1] [PLAN-2] Follow the learner path with HTML and ordinary forms.
// The agent and the learner see the same suggestion. Its solution stays
// hidden until the exercise has an answer.
func TestStory_PLAN1_PracticeFromTopics(t *testing.T) {
	const email = "goal@example.com"
	w, b, token := agentWorld(t, email)
	w.addCards(token, "Economics", "What is opportunity cost?", "The best alternative given up.")
	us := w.lib(email)
	has(t, b.mustGet("/library"), `href="/plan"`)
	has(t, b.mustGet("/plan"), "Practice plan", "Focus", "Library analysis", "No suggestions yet")
	post := func(path string, fields ...string) string {
		t.Helper()
		status, body := b.post(path, fields...)
		if status != http.StatusOK {
			t.Fatalf("post %s status %d", path, status)
		}
		return body
	}
	has(t, post("/plan", "action", "goal", "focus", "apply", "goal", "Use economics", "revision", "0"), "Use economics")
	ceiling := fmt.Sprint(w.app.CurriculumBudget())
	if status, _ := b.post("/plan", "action", "run", "revision", "1", "run", "0", "batches", "1", "ceiling", "1"); status != 409 {
		t.Fatalf("changed cost: %d", status)
	}
	has(t, post("/plan", "action", "run", "revision", "1", "run", "0", "batches", "1", "ceiling", ceiling), "Analyzing")
	if err := w.app.WorkCurriculum(ctx); err != nil {
		t.Fatal(err)
	}
	page := b.mustGet("/plan")
	has(t, page, "One free evening", "Plan this next", "Skip")
	hasNot(t, page, "The value of attending")
	plan, err := us.PracticePlan(ctx, w.now())
	if err != nil || len(plan.Suggestions) != 1 || plan.Analyzed != 1 {
		t.Fatalf("plan: %+v %v", plan, err)
	}
	id := plan.Suggestions[0].ID
	decide := func(action string) string { return post("/plan", "action", action, "revision", "1", "proposal", id) }
	has(t, decide("skip"), "skipped", "Undo")
	has(t, decide("undo"), "One free evening")
	has(t, decide("apply"), "Try it")
	if next, err := us.NextPractice(ctx, w.now()); err != nil || next == nil || next.ID != id {
		t.Fatal("session break lost practice", err)
	}
	path := "/plan/" + id + "/check"
	asking := b.mustGet(path)
	has(t, asking, "Practice · No grade", "What is the opportunity cost?")
	hasNot(t, asking, "The value of attending", "Revisit lesson")
	result := post(path, "check_id", id, "answer", "The value of the concert.")
	has(t, result, "What is the opportunity cost?", "The value of attending", "Even free tickets", "Try next", "Back to plan")
	after, err := us.PracticePlan(ctx, w.now())
	if err != nil || after.Reviews != 0 || after.Planned != nil || len(after.Recent) != 1 || after.Recent[0].Result == "" || after.Recent[0].Later != "" {
		t.Fatalf("practice changed recall %+v %v", after, err)
	}
}
