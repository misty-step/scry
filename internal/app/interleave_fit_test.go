package app_test

import (
	"slices"
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// [FIT-1] The bridge gets first use of spare room, with no exception to
// the gate and no change to a due review or the parent hold.
func TestStory_FIT1_BridgeUsesOnlySpareFocusedRoom(t *testing.T) {
	for _, active := range []int{6, 7} {
		w := newDeckWorld(t)
		scope := w.idea("Topic", "")
		due := w.fresh("Topic", "Topic", false)
		sched2Score(w, due, 2, srs.Close, w.now().Add(-time.Hour), w.now())
		for i := 1; i < active; i++ {
			id := w.fresh("Topic", "Topic", false)
			sched2Score(w, id, 2, srs.Close, w.now(), w.now().Add(72*time.Hour))
		}
		w.fresh("Topic", "Topic", false) // older ordinary new card
		parent := w.fresh("Topic", "Topic", false)
		steps, err := w.us.AcceptBridges(w.ctx, parent, "fit", []store.BridgeCard{
			{Prompt: "First step?", Answer: "A"}, {Prompt: "Next step?", Answer: "B"},
		}, w.now())
		if err != nil {
			t.Fatal(err)
		}
		want := []int64{due}
		if active == 6 {
			want = append(want, steps.Bridges[0])
		}
		session, err := w.app.StudyIdea(w.ctx, w.user, scope)
		if err != nil || !slices.Equal(ids(session), want) {
			t.Fatalf("%d active: plan %v, want %v (%v)", active, ids(session), want, err)
		}
		if hold, err := w.us.BridgeState(w.ctx, parent); err != nil || hold.HeldBy != 2 {
			t.Fatalf("planning changed hold: %+v, %v", hold, err)
		}
	}
}

func TestStory_FIT1_AcceptanceCannotSpendTomorrowsAllowance(t *testing.T) {
	w := newDeckWorld(t)
	w.idea("Backlog", "")
	for range app.DailyNewCards {
		w.fresh("Backlog", "Backlog", false)
	}
	w.study()
	if n := w.finish(); n != app.DailyNewCards {
		t.Fatalf("spent %d introductions", n)
	}
	scope := w.idea("Focus", "")
	parent := w.fresh("Focus", "Focus", false)
	steps, err := w.us.AcceptBridges(w.ctx, parent, "fit", []store.BridgeCard{{Prompt: "Step?", Answer: "A"}}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	if session, err := w.app.StudyIdea(w.ctx, w.user, scope); err != nil || session != nil {
		t.Fatalf("focused bridge bypassed the daily limit: %v, %v", ids(session), err)
	}
	w.advance(24 * time.Hour)
	if session, err := w.app.StudyIdea(w.ctx, w.user, scope); err != nil || !slices.Equal(ids(session), steps.Bridges) {
		t.Fatalf("next day: %v, %v", ids(session), err)
	}
}
