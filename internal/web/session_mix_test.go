package web_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

func mixReviewed(t *testing.T, us *store.UserStore, id int64, now, due time.Time) {
	t.Helper()
	at := now.AddDate(0, 0, -3)
	if _, err := us.RecordReview(ctx, store.Review{ItemID: id, At: at, Verdict: srs.Right}, srs.State{
		Reps: 1, Stability: 2, Difficulty: 5, Last: at, Due: due,
	}, false); err != nil {
		t.Fatal(err)
	}
}

// [MIX-1] Each prepared card describes only the part of the session that
// will still follow it, whether the learner answers or snoozes its predecessor.
func TestStory_MIX1_StudyProgressMatchesPreviewAndSnooze(t *testing.T) {
	const email = "mix@example.test"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	ids := w.addCards(token, "Time", "Clock?", "Time", "Pendulum?", "Swing", "Quartz?", "Crystal")
	for _, id := range ids[:2] {
		mixReviewed(t, us, id, w.now(), w.now())
	}
	page := b.mustGet("/study")
	has(t, page, `<details class="session-gauge"`, "Card 1 of 3", "data-session-ratio>1 / 3", "session-tick is-review", "session-tick is-new", "After this card · 1 review · 1 new")
	hasNot(t, page, "Pendulum?", "Quartz?", "Crystal")
	sess, err := us.ActiveSession(ctx)
	if err != nil || sess == nil {
		t.Fatalf("session: %v", err)
	}
	var previews []struct{ HTML string }
	raw := b.mustGet(fmt.Sprintf("/study/prefetch?session=%d&item=%d", sess.ID, ids[0]))
	if err := json.Unmarshal([]byte(raw), &previews); err != nil || len(previews) < 1 {
		t.Fatalf("preview: %v", err)
	}
	has(t, previews[0].HTML, "After this card · 1 new")
	_, page = b.post("/study/snooze", "item_id", learnID(ids[0]))
	has(t, page, "Card 1 of 2", "data-session-ratio>1 / 2", "After this card · 1 new")
	hasNot(t, page, "session-tick is-review")
	has(t, b.answer(mustItem(t, us, ids[1]), "Swing"), "Card 1 of 2", "After this card · 1 new")
	last := b.next()
	has(t, last, "Card 2 of 2")
	hasNot(t, last, "data-session-mix")
}

func TestStory_MIX1_PracticeIsDistinctFromScheduledReview(t *testing.T) {
	const email = "practice-mix@example.test"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	ids := w.addCards(token, "Seasons", "Winter?", "Chilly", "Summer?", "Hot")
	for _, id := range ids {
		mixReviewed(t, us, id, w.now(), w.now().Add(48*time.Hour))
	}
	page := b.mustGet("/study?choose=practice")
	has(t, page, "session-tick is-practice", "After this card · 1 practice card")
	hasNot(t, page, "After this card · 1 review")
}

func TestStory_MIX1_StatsCountOnlyScheduledReviewsDueBeforeLocalMidnight(t *testing.T) {
	const email = "review-count@example.test"
	w, _, token := agentWorld(t, email)
	us := w.lib(email)
	end := app.EndOfDay(w.user(email), w.now())
	ids := w.addCards(token, "Numbers", "One?", "A", "Two?", "B", "Three?", "C", "Four?", "D", "Five?", "E")
	mixReviewed(t, us, ids[0], w.now(), end.Add(-time.Second))
	mixReviewed(t, us, ids[1], w.now(), end)
	mixReviewed(t, us, ids[2], w.now(), w.now().Add(-time.Hour))
	if err := us.SnoozeItem(ctx, ids[4], end); err != nil {
		t.Fatal(err)
	}
	if _, err := us.AcceptBridges(ctx, ids[2], "mix", []store.BridgeCard{{Prompt: "Step?", Answer: "First"}}, w.now()); err != nil {
		t.Fatal(err)
	}
	check := func(total, reviewed, held int64) {
		t.Helper()
		status, body := w.api("GET", "/api/v1/stats", token, "")
		lib := obj(t, body["library"])
		if status != http.StatusOK || num(lib["due_today"]) != total || num(lib["reviews_due_today"]) != reviewed || num(lib["held"]) != held || num(lib["new"]) != 3 {
			t.Fatalf("library counts %v, HTTP %d", lib, status)
		}
	}
	// One graded card, one ungraded card and a bridge are due.
	// A snoozed ungraded card makes subtraction give the wrong answer.
	check(3, 1, 1)
	if _, err := us.ReleaseHold(ctx, ids[2], w.now()); err != nil {
		t.Fatal(err)
	}
	check(4, 2, 0)
}
