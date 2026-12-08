package srs

// The mastery ladder ([LADDER-1]): every Concept stands on one of six
// rungs, 0 to 5, in one of three states.
//
//	Queued       0     never studied. Scry teaches it before it quizzes it.
//	Learning     1–3   being learned with the tutor.
//	Maintaining  4–5   kept by FSRS reviews.
//
// The rung is derived from the Concept's cards and their graded history:
// nothing is stored, so it can never drift from the schedule. A missed
// review pulls the Concept back to Learning until that card is answered
// right again.
type Level int

// The three states, as the learner reads them.
const (
	Queued      = "Queued"
	Learning    = "Learning"
	Maintaining = "Maintaining"
)

// TopLevel is the highest rung.
const TopLevel Level = 5

// State names the state a rung belongs to.
func (l Level) State() string {
	switch {
	case l <= 0:
		return Queued
	case l <= 3:
		return Learning
	}
	return Maintaining
}

// CardRung is what the ladder needs to know about one card.
type CardRung struct {
	Sched State
	// LastMissed reports that the card's latest graded answer was a miss.
	LastMissed bool
}

// CardLevel places one card by how long FSRS expects it to hold.
func CardLevel(c CardRung) Level {
	switch s := c.Sched; {
	case s.New():
		return 0
	case c.LastMissed, s.Stability < 1:
		return 1
	case s.Stability < 3:
		return 2
	case s.Stability < 7:
		return 3
	case s.Stability < 30:
		return 4
	}
	return 5
}

// ConceptLevel places a Concept from its cards: Queued until one has been
// answered, then the mean of its cards' rungs rounded down (unseen cards
// count as 0), never below 1, and never above Learning while any card's
// latest graded answer was a miss.
func ConceptLevel(cards []CardRung) Level {
	total, seen, missed := 0, false, false
	for _, c := range cards {
		total += int(CardLevel(c))
		seen = seen || !c.Sched.New()
		missed = missed || (c.LastMissed && !c.Sched.New())
	}
	if !seen {
		return 0
	}
	level := Level(total / len(cards))
	if level < 1 {
		level = 1
	}
	if missed && level > 3 {
		level = 3
	}
	return level
}
