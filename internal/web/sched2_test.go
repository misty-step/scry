package web_test

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

func TestSched2_APIAndBrowserShareAdmission(t *testing.T) {
	w, b, token := agentWorld(t, "working-set@example.com")
	const cap = 7
	var qa []string
	for i := range cap + 12 {
		qa = append(qa, fmt.Sprintf("Question %d?", i), fmt.Sprintf("Answer %d.", i))
	}
	ids := w.addCards(token, "Scheduling", qa...)
	us := w.lib("working-set@example.com")
	it := mustItem(t, us, ids[0])
	query := fmt.Sprintf("?idea=%d", it.IdeaID)
	browserRoute := fmt.Sprintf("/study/idea/%d", it.IdeaID)
	seed := func(id int64, verdict srs.Verdict, due time.Time) {
		at := w.now().Add(-30 * 24 * time.Hour)
		if _, err := us.RecordReview(ctx, store.Review{ItemID: id, At: at, Verdict: verdict}, srs.State{
			Reps: 1, Last: at, Due: due, Stability: 12, Difficulty: 5,
		}, false); err != nil {
			t.Fatal(err)
		}
	}
	future := w.now().Add(240 * time.Hour)
	seed(ids[0], srs.Close, w.now().Add(-time.Hour))
	for _, id := range ids[1 : cap-1] {
		seed(id, srs.Missed, future)
	}
	due := func() map[string]any {
		status, body := w.api("GET", "/api/v1/due"+query, token, "")
		if status != http.StatusOK {
			t.Fatalf("due HTTP %d: %v", status, body)
		}
		return body
	}
	stats := func(query string, active, wantCap, presented int) {
		status, body := w.api("GET", "/api/v1/stats"+query, token, "")
		if status != http.StatusOK {
			t.Fatalf("stats HTTP %d", status)
		}
		set, tally := obj(t, body["working_set"]), obj(t, body["new_cards"])
		if num(set["active"]) != int64(active) || num(set["cap"]) != int64(wantCap) ||
			set["new_cards_gated"] != (active >= wantCap) || num(tally["presented_today"]) != int64(presented) {
			t.Fatalf("stats: %v %v", set, tally)
		}
	}
	if body := due(); len(body["queue"].([]any)) != 2 || num(obj(t, body["current"])["id"]) != it.ID {
		t.Fatalf("due review plus one initial slot: %v", body)
	}
	// In the interval between queueing and showing: another active card
	// appears. GET hides the old new card; browser Next must then defer it.
	seed(ids[cap+10], srs.Missed, future)
	stats(query, cap, cap, 0)
	stats("", cap, 15, 0)
	if body := due(); len(body["queue"].([]any)) != 1 {
		t.Fatalf("API leaked the old queue at cap: %v", body)
	}
	b.mustGet(browserRoute)
	page := b.answer(it, "not quite")
	hasNot(t, page, "Introduce new cards anyway")
	// The default model fixture returns Right, so the review frees headroom.
	stats(query, cap-1, cap, 0)
	if body := due(); len(body["queue"].([]any)) != 1 {
		t.Fatalf("eligible again behind held review: %v", body)
	}
	// Refill before Next: the still-unseen entry must not spend allowance.
	seed(ids[cap+11], srs.Close, future)
	page = b.next()
	has(t, page, "Done.", "New cards are paused. Your active set is full.", "Practice active set", "Introduce new cards anyway")
	stats(query, cap, cap, 0)
	if body := due(); body["session"] != nil || len(body["queue"].([]any)) != 0 {
		t.Fatalf("ordinary API Study bypassed the gate: %v", body)
	}
	// [STUDY-1]: on Study itself the pause status opens the centered column
	// under the visually hidden Study heading; no visible "Study." heading.
	study := b.mustGet(browserRoute)
	has(t, study, `<header class="sr" data-study-heading><h1 tabindex="-1">Study</h1><p>Recall what`, "New cards are paused. Your active set is full.", "Practice active set")
	hasNot(t, study, `<h1 class="display" tabindex="-1">Study.</h1>`, `class="session-margin`)
	page = b.mustGet(browserRoute + "?choose=practice")
	card, ok := b.current(page)
	if !ok {
		t.Fatal("no current practice card")
	}
	before := mustItem(t, us, card.ID).Sched
	status, body := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id":%d,"answer":"%s"}`, card.ID, card.Answer))
	if status != http.StatusCreated || obj(t, body["review"])["practice"] != true {
		t.Fatalf("active-set practice via shared API: %d %v", status, body)
	}
	if after := mustItem(t, us, card.ID).Sched; after != before {
		t.Fatalf("practice changed the schedule: %v -> %v", before, after)
	}
	stats(query, cap, cap, 0)
	foreign := w.browser()
	foreign.signUp("foreign-working-set@example.com")
	foreignToken := w.token("foreign-working-set@example.com")
	if status, _ := w.api("GET", "/api/v1/stats"+query, foreignToken, ""); status != http.StatusNotFound {
		t.Fatalf("scoped stats accepted another learner's selector: %d", status)
	}
}
