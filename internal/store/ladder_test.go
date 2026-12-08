package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/srs"
)

// [LADDER-1] A Concept is Queued until one of its cards is answered, and a
// missed review pulls it back to Learning.
func TestLadder_ConceptLevelFollowsReviews(t *testing.T) {
	ctx := context.Background()
	st, err := Open(filepath.Join(t.TempDir(), "scry.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	u, err := st.CreateUser(ctx, "ladder@example.com", "", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	us := st.For(u.ID)
	idea, err := us.CreateIdea(ctx, 0, "Occam's razor", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	card, err := us.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "Which razor prefers fewer assumptions?", Answer: "Occam's razor"}, now)
	if err != nil {
		t.Fatal(err)
	}
	level := func() srs.Level {
		t.Helper()
		l, err := us.ConceptLevel(ctx, idea)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	if got := level(); got != 0 || got.State() != srs.Queued {
		t.Fatalf("unstudied concept is level %d (%s), want Queued", got, got.State())
	}
	strong := srs.State{Reps: 4, Stability: 40, Difficulty: 5, Last: now, Due: now.AddDate(0, 0, 40)}
	if _, err := us.RecordReview(ctx, Review{ItemID: card, At: now, Verdict: srs.Right, Reason: "ok", Detail: "{}", Via: "typed"}, strong, false); err != nil {
		t.Fatal(err)
	}
	if got := level(); got.State() != srs.Maintaining {
		t.Fatalf("well-kept concept is level %d (%s), want Maintaining", got, got.State())
	}
	later := now.AddDate(0, 0, 41)
	if _, err := us.RecordReview(ctx, Review{ItemID: card, At: later, Verdict: srs.Missed, Reason: "missed", Detail: "{}", Via: "typed"},
		srs.State{Reps: 5, Lapses: 1, Stability: 40, Difficulty: 6, Last: later, Due: later.AddDate(0, 0, 1)}, false); err != nil {
		t.Fatal(err)
	}
	if got := level(); got.State() != srs.Learning {
		t.Fatalf("after a missed review the concept is level %d (%s), want Learning", got, got.State())
	}
}
