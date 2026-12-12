package app

import "scry/internal/store"

// OutlineStanding places just this page on the ladder while keeping the
// library totals global and folder averages weighted by every child card.
func OutlineStanding(p store.OutlinePage) Standing {
	st := Standing{
		Topics: p.Topics, Concepts: p.Concepts, Cards: p.Cards, Queued: p.Queued,
		Learning: p.Concepts - p.Queued - p.Mastering, Mastering: p.Mastering,
		Paused: p.Paused, ByIdea: make(map[int64]Mastery, len(p.Counts)),
	}
	for id, c := range p.Counts {
		st.ByIdea[id] = masteryFromCounts(c.Cards, c.Levels, c.Mastered, c.Levels == 0)
	}
	return st
}
