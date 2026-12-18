package app

import (
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

// [S111-1] The plan's ranking and ordering rules, on their own: equal
// retrievability falls back to the earliest due; budget room goes to due
// reviews before new cards, an exact line that no longer fits is passed
// over for an ordinary card that does; a card already presented today
// costs no first presentation; and the last deck repeats only when no
// other deck has a card, due reviews first within it.
func TestS111_1_PlanRanksAndOrdersCards(t *testing.T) {
	now := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	review := func(id, deck int64, last time.Duration, due time.Duration) store.StudyCandidate {
		return store.StudyCandidate{Deck: deck, Item: store.Item{ID: id, IdeaID: deck,
			Sched: srs.State{Reps: 1, Stability: 3, Difficulty: 5, Last: now.Add(-last), Due: now.Add(-due)}}}
	}
	fresh := func(id, deck int64, exact bool) store.StudyCandidate {
		return store.StudyCandidate{Deck: deck, Item: store.Item{ID: id, IdeaID: deck, Exact: exact}}
	}
	ids := func(p []planned) []int64 {
		var out []int64
		for _, c := range p {
			out = append(out, c.ID)
		}
		return out
	}
	eq := func(a, b []int64) bool {
		if len(a) != len(b) {
			return false
		}
		for i := range a {
			if a[i] != b[i] {
				return false
			}
		}
		return true
	}

	// Equal retrievability (same stability, same last review): the earlier
	// due wins; the deck rule then alternates.
	got := ids(planSession([]store.StudyCandidate{
		review(1, 10, 72*time.Hour, time.Hour),
		review(2, 10, 72*time.Hour, 3*time.Hour),
		review(3, 20, 72*time.Hour, 2*time.Hour),
	}, nil, now, 300, 10, nil, nil))
	if want := []int64{2, 3, 1}; !eq(got, want) {
		t.Fatalf("ties by due: %v, want %v", got, want)
	}

	// New cards cannot break a streak of due reviews, even from another deck.
	got = ids(planSession([]store.StudyCandidate{
		review(1, 10, 96*time.Hour, time.Hour),
		review(2, 10, 72*time.Hour, time.Hour),
		review(3, 10, 48*time.Hour, time.Hour),
	}, []store.StudyCandidate{fresh(4, 20, false), fresh(5, 10, false)}, now, 300, 10, nil, nil))
	if want := []int64{1, 2, 3, 4, 5}; !eq(got, want) {
		t.Fatalf("streak breaking: %v, want %v", got, want)
	}

	// Budget: 14 reviews spend 280 s; a 30 s exact line no longer fits,
	// an ordinary 20 s new card still does.
	var many []store.StudyCandidate
	for i := int64(1); i <= 14; i++ {
		many = append(many, review(i, i%2, time.Duration(100+i)*time.Hour, time.Hour))
	}
	got = ids(planSession(many, []store.StudyCandidate{fresh(100, 5, true), fresh(101, 6, false)}, now, 300, 10, nil, nil))
	in := map[int64]bool{}
	for _, id := range got {
		in[id] = true
	}
	if len(got) != 15 || in[100] || !in[101] {
		t.Fatalf("14 reviews (280 s) and one more: %v; the exact line cannot fit, the ordinary card can", got)
	}

	// The daily limit: with none left, only a card already presented today
	// may come.
	got = ids(planSession(nil, []store.StudyCandidate{fresh(7, 1, false), fresh(8, 2, false)}, now, 300, 0, map[int64]int64{8: 1}, nil))
	if want := []int64{8}; !eq(got, want) {
		t.Fatalf("limit spent: %v, want %v", got, want)
	}
}

func TestLearnMastery_PlanCapsQueuedConceptsWithoutCappingKnownCards(t *testing.T) {
	fresh := []store.StudyCandidate{}
	for i, concept := range []int64{10, 10, 20, 30, 40} {
		fresh = append(fresh, store.StudyCandidate{Deck: concept, Item: store.Item{ID: int64(i + 1), IdeaID: concept}})
	}
	got := planSession(nil, fresh, time.Now(), 300, 10, nil,
		func(it store.Item) bool { return it.IdeaID != 40 })
	if len(got) != 4 {
		t.Fatalf("plan has %d cards, want two new concepts plus the learned card", len(got))
	}
	for _, card := range got {
		if card.IdeaID == 30 {
			t.Fatal("a third unlearned concept entered the session")
		}
	}
}

// [FOCUS-1] A goal can lead the chosen reviews. It cannot displace a riskier
// card, break a pin, or increase the session budget.
func TestStory_FOCUS1_AimOrdersOnlySelectedReviews(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	review := func(id int64, days, priority int) store.StudyCandidate {
		return store.StudyCandidate{Deck: id, GoalPriority: priority, Item: store.Item{ID: id, Sched: srs.State{Reps: 1, Stability: 3, Difficulty: 5, Last: now.AddDate(0, 0, -days), Due: now}}}
	}
	reviews := []store.StudyCandidate{review(1, 1, 5), review(2, 4, 0), review(3, 3, 2)}
	check := func(first, second int64) {
		t.Helper()
		p := planSession(reviews, nil, now, 40, 10, nil, nil)
		if len(p) != 2 || p[0].ID != first || p[1].ID != second {
			t.Fatalf("plan %v", p)
		}
	}
	check(3, 2)
	reviews[1].Pinned = true
	check(2, 3)
}

func TestS111_1_AlternateOnlyWithinEligiblePriority(t *testing.T) {
	first := store.StudyCandidate{Deck: 1, GoalPriority: 1, Item: store.Item{ID: 1}}
	repeat := store.StudyCandidate{Deck: 1, GoalPriority: 1, Item: store.Item{ID: 2}}
	other := store.StudyCandidate{Deck: 2, GoalPriority: 1, Item: store.Item{ID: 3}}
	check := func(t *testing.T, other store.StudyCandidate, want int64) {
		t.Helper()
		plan := planSession(nil, []store.StudyCandidate{first, repeat, other}, time.Now(), 40, 2, nil, nil)
		if len(plan) != 2 || plan[0].ID != first.ID || plan[1].ID != want {
			t.Fatalf("expected %d then %d, got %+v", first.ID, want, plan)
		}
	}
	check(t, other, other.ID)
	other.Exact = true // only twenty seconds left
	check(t, other, repeat.ID)
	other.Exact = false
	other.GoalPriority = 0
	check(t, other, repeat.ID)
}
