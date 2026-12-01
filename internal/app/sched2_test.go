package app_test

import (
	"slices"
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

func sched2Score(w *deckWorld, id int64, stability float64, verdict srs.Verdict, at, due time.Time) {
	w.t.Helper()
	_, err := w.us.RecordReview(w.ctx, store.Review{ItemID: id, At: at, Verdict: verdict},
		srs.State{Stability: stability, Difficulty: 5, Reps: 1, Last: at, Due: due}, false)
	if err != nil {
		w.t.Fatal(err)
	}
}

func TestSched2_StoredThresholdLatestScoredVerdictAndLiveScope(t *testing.T) {
	w := newDeckWorld(t)
	top := w.idea("Deck", "")
	w.idea("Inside", "Deck")
	w.idea("Other", "")
	at, due := w.now().Add(-48*time.Hour), w.now().Add(20*24*time.Hour)
	score := func(idea string, stability float64, verdict srs.Verdict) int64 {
		id := w.fresh(idea, "Deck", false)
		sched2Score(w, id, stability, verdict, at, due)
		return id
	}
	score("Deck", 7, srs.Right) // exactly seven, not active
	score("Deck", 6.9999, srs.Right)
	almost := score("Inside", 50, srs.Close)
	score("Inside", 100, srs.Missed)
	score("Other", 2, srs.Right)
	removed := score("Inside", 2, srs.Right)
	if err := w.us.RemoveItem(w.ctx, removed, w.now()); err != nil {
		t.Fatal(err)
	}
	held := score("Inside", 2, srs.Right)
	if _, err := w.us.AcceptBridges(w.ctx, held, "sched2-test", []store.BridgeCard{
		{Prompt: "Scaffold question", Answer: "Scaffold answer"},
	}, w.now()); err != nil {
		t.Fatal(err)
	}
	w.fresh("Inside", "Deck", false) // unseen
	if _, err := w.us.RecordReview(w.ctx, store.Review{ItemID: almost, At: w.now(), Verdict: srs.Right, Practice: true}, srs.State{}, false); err != nil {
		t.Fatal(err)
	}
	got, pending, err := w.us.WorkingSet(w.ctx, top)
	if err != nil || got != 3 || pending != 0 {
		t.Fatalf("focused active/pending = %d/%d (%v)", got, pending, err)
	}
	got, _, err = w.us.WorkingSet(w.ctx, 0)
	if err != nil || got != 4 {
		t.Fatalf("global active = %d (%v)", got, err)
	}
	// A later scored Correct graduates at exactly 7, independently of
	// that practice attempt or the earlier Almost.
	sched2Score(w, almost, 7, srs.Right, at.Add(time.Hour), due)
	got, _, err = w.us.WorkingSet(w.ctx, top)
	if err != nil || got != 2 {
		t.Fatalf("graduation: active = %d (%v)", got, err)
	}
}

func TestSched2_PendingReservesSlotAcrossFocusSwitchAndMidnight(t *testing.T) {
	w := newDeckWorld(t)
	focus := w.idea("Deck", "")
	other := w.idea("Other", "")
	for range 6 {
		id := w.fresh("Deck", "Deck", false)
		sched2Score(w, id, 2, srs.Right, w.now(), w.now().Add(10*24*time.Hour))
	}
	first := w.fresh("Deck", "Deck", false)
	w.fresh("Deck", "Deck", false)
	w.fresh("Other", "Other", false)
	s, err := w.app.StudyIdea(w.ctx, w.user, focus)
	if err != nil || !slices.Equal(ids(s), []int64{first}) {
		t.Fatalf("initial plan: %v, %v", ids(s), err)
	}
	active, pending, err := w.us.WorkingSet(w.ctx, focus)
	if err != nil || active != 6 || pending != 1 {
		t.Fatalf("initial presentation should reserve only: %d+%d, %v", active, pending, err)
	}
	if _, err := w.app.StudyIdea(w.ctx, w.user, other); err != nil {
		t.Fatal(err)
	}
	w.advance(24 * time.Hour)
	s, err = w.app.StudyIdea(w.ctx, w.user, focus)
	if err != nil || !slices.Equal(ids(s), []int64{first}) {
		t.Fatalf("reopened plan unexpectedly admitted a second fresh card: %v, %v", ids(s), err)
	}
	presented, err := w.us.PresentedOn(w.ctx, app.LearnerDay(w.user, w.now()))
	if err != nil || len(presented) != 0 {
		t.Fatalf("reopen counted twice: %v, %v", presented, err)
	}
	w.finish()
	active, pending, err = w.us.WorkingSet(w.ctx, focus)
	if err != nil || active != 7 || pending != 0 {
		t.Fatalf("after score: %d+%d, %v", active, pending, err)
	}
	if opts, err := w.app.StudyChoices(w.ctx, w.user, focus); err != nil || !opts.Practice || !opts.Override {
		t.Fatalf("choices: %+v, %v", opts, err)
	}
}

func TestSched2_PracticeMissOrderExactLineOrderAndSchedule(t *testing.T) {
	w := newDeckWorld(t)
	focus := w.idea("Deck", "")
	older := w.fresh("Deck", "Deck", false)
	newer := w.fresh("Deck", "Deck", false)
	line2 := w.exactLine("Deck", "Deck", "Two lines", 2)
	line1 := w.exactLine("Deck", "Deck", "Two lines", 1)
	at, due := w.now().Add(-24*time.Hour), w.now().Add(240*time.Hour)
	sched2Score(w, line1, 4, srs.Right, at, due)
	sched2Score(w, line2, 1, srs.Right, at, due)
	sched2Score(w, newer, 2, srs.Missed, at.Add(time.Hour), due)
	sched2Score(w, older, 2, srs.Missed, at, due)
	sched2Score(w, older, 2, srs.Close, at.Add(2*time.Hour), due) // latest graded, not latest miss
	s, err := w.app.ChooseStudy(w.ctx, w.user, focus, store.StudyPractice)
	if err != nil || !slices.Equal(ids(s), []int64{line1, line2, newer, older}) {
		t.Fatalf("practice order: %v, %v", ids(s), err)
	}
	before, _ := w.us.Item(w.ctx, line1)
	r, err := w.app.Answer(w.ctx, w.user, line1, before.Answer, "typed")
	if err != nil || !r.Practice || r.Verdict != srs.Right || r.Judge != "exact" {
		t.Fatalf("practice judgment: %+v, %v", r, err)
	}
	after, _ := w.us.Item(w.ctx, line1)
	if before.Sched != after.Sched {
		t.Fatalf("practice changed the schedule: %+v -> %+v", before.Sched, after.Sched)
	}
	if s, _ := w.us.ActiveSession(w.ctx); s.Reviewed() != 1 || s.Phase() != store.PhasePendingReview {
		t.Fatalf("practice did not advance to review: %+v", s)
	}
}

func TestSched2_OverrideIsDueFirstWithSpareRoomAndExpiresAtDone(t *testing.T) {
	w := newDeckWorld(t)
	focus := w.idea("Deck", "")
	for i := range 7 {
		id := w.fresh("Deck", "Deck", false)
		stability := 2.0
		due := w.now().Add(240 * time.Hour)
		if i == 0 {
			due = w.now().Add(-time.Minute)
			stability = 0.1 // same-day Correct does not graduate this card
		}
		sched2Score(w, id, stability, srs.Right, w.now().Add(-2*time.Hour), due)
	}
	for range 12 {
		w.fresh("Deck", "Deck", false)
	}
	w.app.Cfg.SessionBudget = 40 * time.Second // one due review + one first presentation
	s, err := w.app.ChooseStudy(w.ctx, w.user, focus, store.StudyOverride)
	if err != nil || s == nil || len(s.Entries) != 2 || s.Entries[0].Item.Sched.Reps == 0 || !s.Entries[1].Item.Sched.New() {
		t.Fatalf("override didn't reserve room for the due review: %+v, %v", s, err)
	}
	w.finish()
	opts, err := w.app.StudyChoices(w.ctx, w.user, focus)
	if err != nil || opts.Due || !opts.Practice || !opts.Override {
		t.Fatalf("expected full set with daily room left after override: %+v, %v", opts, err)
	}
	if s, err := w.app.StudyIdea(w.ctx, w.user, focus); err != nil || s != nil {
		t.Fatalf("ordinary Study inherited the override: %+v, %v", s, err)
	}
	day, _ := w.us.PresentedOn(w.ctx, app.LearnerDay(w.user, w.now()))
	if len(day) != 1 {
		t.Fatalf("override should have spent one of ten introductions: %v", day)
	}
}
