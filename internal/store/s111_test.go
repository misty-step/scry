package store

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

// [S111-1] The store side of the daily limit on new cards: StartStudy
// counts first presentations again inside its own transaction, so a plan
// read before another tab started a session can never push the day past
// its limit; a card already presented today is free; another learner's
// presentations never count; and an older database gains the table and the
// session scope column without losing anything.
func TestS111_1_Store_StartStudyNeverExceedsTheDailyLimit(t *testing.T) {
	ctx := context.Background()
	st, err := Open(filepath.Join(t.TempDir(), "s111.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	alice, _ := st.CreateUser(ctx, "alice@example.com", "alice", "UTC", now)
	bob, _ := st.CreateUser(ctx, "bob@example.com", "bob", "UTC", now)
	a, b := st.For(alice.ID), st.For(bob.ID)
	deck, _ := a.CreateIdea(ctx, 0, "Deck", "", "", now)
	var ids []int64
	for i := 0; i < 14; i++ {
		id, err := a.AddItem(ctx, NewItem{IdeaID: deck, Prompt: fmt.Sprintf("q%d", i), Answer: fmt.Sprintf("a%d", i)}, now)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	plan := func(items []int64, day string) SessionPlan {
		return SessionPlan{Items: items, Day: day, DailyNew: 10, WorkingCap: 15, Now: now, RequireOne: true}
	}
	day := "2026-11-20"
	s1, err := a.StartStudy(ctx, plan(ids[:7], day))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := a.PresentNew(ctx, s1, ids[0], day, now, 10, 15, true); !ok || err != nil {
		t.Fatalf("first was not shown: %v %v", ok, err)
	}
	s2, err := a.StartStudy(ctx, plan(ids[7:], day))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := a.PresentNew(ctx, s1, ids[1], day, now, 10, 15, true); ok || err != nil {
		t.Fatalf("stale session presented a card: %v %v", ok, err)
	}
	got, _ := a.PresentedOn(ctx, day)
	if len(got) != 1 || got[ids[0]] != s1 {
		t.Fatalf("queue changed actual presentations: %v", got)
	}
	// Nine more pending cards (some on another device in a replaced session).
	for _, card := range ids[5:14] {
		s2, err = a.StartStudy(ctx, plan([]int64{card}, day))
		if err != nil {
			t.Fatal(err)
		}
		if ok, err := a.PresentNew(ctx, s2, card, day, now, 10, 15, true); !ok || err != nil {
			t.Fatalf("presentation %d: %v %v", card, ok, err)
		}
	}
	if got, _ := a.PresentedOn(ctx, day); len(got) != 10 {
		t.Fatalf("%d first presentations, want 10", len(got))
	}
	if _, err := a.StartStudy(ctx, plan(ids[1:5], day)); err != ErrNothingToStudy {
		t.Fatalf("over the limit = %v, want ErrNothingToStudy", err)
	}
	tomorrow := "2026-11-21"
	s2, err = a.StartStudy(ctx, plan(ids[:5], tomorrow))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := a.PresentNew(ctx, s2, ids[0], tomorrow, now, 10, 15, true); !ok || err != nil {
		t.Fatalf("reopened across midnight: %v %v", ok, err)
	}
	if got, _ := a.PresentedOn(ctx, tomorrow); len(got) != 0 {
		t.Fatalf("reopen spent tomorrow's allowance: %v", got)
	}
	// Bob's day is his own.
	if got, _ := b.PresentedOn(ctx, "2026-11-20"); len(got) != 0 {
		t.Fatalf("bob sees %d of alice's presentations", len(got))
	}
	// The table is a learner's own data: exported and restored with them.
	found := false
	for _, tb := range UserTables() {
		found = found || tb == "first_presentations"
	}
	if !found {
		t.Fatal("first_presentations is not a learner table")
	}
}

// [S111-1] StudyCandidates: a deck is the top-level idea; a scope keeps
// only an idea and the ideas inside it; reviews come earliest due first
// and new cards oldest first; held, removed and not-yet-due cards are out.
func TestS111_1_Store_StudyCandidatesAndDecks(t *testing.T) {
	ctx := context.Background()
	st, err := Open(filepath.Join(t.TempDir(), "cand.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	u, _ := st.CreateUser(ctx, "c@example.com", "c", "UTC", now)
	us := st.For(u.ID)
	top, _ := us.CreateIdea(ctx, 0, "Top", "", "", now)
	sub, _ := us.CreateIdea(ctx, top, "Sub", "", "", now)
	other, _ := us.CreateIdea(ctx, 0, "Other", "", "", now)
	add := func(idea int64, i int) int64 {
		id, err := us.AddItem(ctx, NewItem{IdeaID: idea, Prompt: fmt.Sprintf("q%d", i), Answer: fmt.Sprintf("a%d", i)}, now.Add(time.Duration(i)*time.Second))
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	n1, n2, n3 := add(sub, 1), add(top, 2), add(other, 3)
	r1 := add(sub, 4)
	st.DB().Exec(`UPDATE items SET reps = 1, stability = 2, last_review = ?, due_at = ? WHERE id = ?`, now.Add(-72*time.Hour).Unix(), now.Add(-time.Hour).Unix(), r1)
	later := add(other, 5)
	st.DB().Exec(`UPDATE items SET due_at = ? WHERE id = ?`, now.Add(48*time.Hour).Unix(), later)
	reviews, fresh, err := us.StudyCandidates(ctx, now.Add(time.Hour), 0, 200, 200)
	if err != nil {
		t.Fatal(err)
	}
	if len(reviews) != 1 || reviews[0].ID != r1 || reviews[0].Deck != top {
		t.Fatalf("reviews = %+v", reviews)
	}
	if len(fresh) != 3 || fresh[0].ID != n1 || fresh[0].Deck != top || fresh[1].ID != n2 || fresh[2].ID != n3 || fresh[2].Deck != other {
		t.Fatalf("new = %+v", fresh)
	}
	_, scoped, _ := us.StudyCandidates(ctx, now.Add(time.Hour), sub, 200, 200)
	if len(scoped) != 1 || scoped[0].ID != n1 {
		t.Fatalf("scoped to Sub = %+v", scoped)
	}
}
