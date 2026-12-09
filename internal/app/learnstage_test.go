package app_test

import (
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// [LEARN-2] Every card sits on the 0–5 ladder: Queued (0) until studied,
// Learning (1–3) while the tutor and short intervals hold it, Maintaining
// (4–5) once FSRS stability is long.
func TestLearnMastery_LadderMapsFSRSAndTutorRuns(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name  string
		s     srs.State
		last  srs.Verdict
		run   store.LearnRun
		level int
		state string
	}{
		{"never studied", srs.State{}, "", store.LearnRun{}, 0, app.Queued},
		{"tutor started", srs.State{}, "", store.LearnRun{Level: 0, Body: []byte(`{"phase":"diagnose"}`)}, 1, app.Learning},
		{"tutor placed it", srs.State{}, "", store.LearnRun{Level: 3, LearnedAt: at}, 3, app.Learning},
		{"one day", srs.State{Reps: 1, Stability: 1, Last: at}, srs.Right, store.LearnRun{}, 1, app.Learning},
		{"ten days", srs.State{Reps: 3, Stability: 10, Last: at}, srs.Right, store.LearnRun{}, 3, app.Learning},
		{"a month", srs.State{Reps: 5, Stability: 30, Last: at}, srs.Right, store.LearnRun{}, 4, app.Maintaining},
		{"a season", srs.State{Reps: 8, Stability: 120, Last: at}, srs.Right, store.LearnRun{}, 5, app.Maintaining},
		{"missed while long", srs.State{Reps: 8, Stability: 120, Last: at}, srs.Missed, store.LearnRun{}, 2, app.Learning},
		{"relearned after a miss", srs.State{Reps: 4, Stability: 1.5, Last: at}, srs.Missed, store.LearnRun{Level: 3, LearnedAt: at.Add(time.Hour)}, 3, app.Learning},
	} {
		if got := app.MasteryOf(c.s, c.last, c.run); got.Level != c.level || got.State != c.state {
			t.Errorf("%s: %+v, want %d %s", c.name, got, c.level, c.state)
		}
	}
}

// [LEARN-2] Missing a review automatically pulls a Maintaining card back
// to Learning: FSRS shortens its stability and the miss caps the level.
func TestLearnMastery_MissedReviewPullsMaintainingBackToLearning(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	s := srs.State{}
	for i, v := range []srs.Verdict{srs.Right, srs.Right, srs.Right, srs.Right, srs.Right} {
		at = at.AddDate(0, 0, 1+i*int(s.Stability))
		s = srs.Next(s, v, at)
	}
	if m := app.MasteryOf(s, srs.Right, store.LearnRun{}); m.State != app.Maintaining {
		t.Fatalf("five spaced right answers should be Maintaining: stability %.1f → %+v", s.Stability, m)
	}
	s = srs.Next(s, srs.Missed, at.AddDate(0, 0, int(s.Stability)))
	if m := app.MasteryOf(s, srs.Missed, store.LearnRun{}); m.State != app.Learning || m.Level > 2 {
		t.Fatalf("a missed review must pull it back to Learning: %+v", m)
	}
}

// [LEARN-2] A concept is Queued only when none of its cards has been
// studied and Maintaining only when all of them are.
func TestLearnMastery_ConceptRollup(t *testing.T) {
	q, l, m := app.Mastery{Level: 0, State: app.Queued}, app.Mastery{Level: 2, State: app.Learning}, app.Mastery{Level: 5, State: app.Maintaining}
	for _, c := range []struct {
		cards []app.Mastery
		want  app.Mastery
	}{
		{nil, app.Mastery{Level: 0, State: app.Queued}},
		{[]app.Mastery{q, q}, app.Mastery{Level: 0, State: app.Queued}},
		{[]app.Mastery{q, l}, app.Mastery{Level: 1, State: app.Learning}},
		{[]app.Mastery{m, l}, app.Mastery{Level: 3, State: app.Learning}},
		{[]app.Mastery{m, m}, app.Mastery{Level: 5, State: app.Maintaining}},
	} {
		if got := app.ConceptMastery(c.cards); got != c.want {
			t.Errorf("%v → %+v, want %+v", c.cards, got, c.want)
		}
	}
}
