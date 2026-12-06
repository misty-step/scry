package srs

import (
	"testing"
	"time"
)

var t0 = time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)

func days(s State, now time.Time) float64 { return s.Due.Sub(now).Hours() / 24 }

func TestMissedComesBackTomorrow(t *testing.T) {
	s := Next(State{}, Right, t0)
	s = Next(s, Right, s.Due)
	s = Next(s, Right, s.Due)
	at := s.Due
	m := Next(s, Missed, at)
	if got := days(m, at); got != 1 {
		t.Fatalf("missed item due in %v days, want 1", got)
	}
	if m.Lapses != 1 {
		t.Fatalf("lapses = %d, want 1", m.Lapses)
	}
	if m.Stability >= s.Stability {
		t.Fatalf("stability should fall after a miss: %v -> %v", s.Stability, m.Stability)
	}
}

func TestRightSpacesFurtherEachTime(t *testing.T) {
	s := State{}
	now := t0
	prev := 0.0
	for i := 0; i < 6; i++ {
		s = Next(s, Right, now)
		d := days(s, now)
		if d < 1 {
			t.Fatalf("review %d: interval %v < 1 day", i, d)
		}
		if d <= prev {
			t.Fatalf("review %d: interval %v did not grow past %v", i, d, prev)
		}
		prev = d
		now = s.Due
	}
}

func TestVerdictOrdering(t *testing.T) {
	base := Next(Next(State{}, Right, t0), Right, t0.Add(4*24*time.Hour))
	at := base.Due
	r, c, m := Next(base, Right, at), Next(base, Close, at), Next(base, Missed, at)
	if !(days(r, at) > days(c, at) && days(c, at) >= days(m, at)) {
		t.Fatalf("want right > close >= missed, got %v %v %v", days(r, at), days(c, at), days(m, at))
	}
	if !(r.Difficulty < c.Difficulty && c.Difficulty < m.Difficulty) {
		t.Fatalf("difficulty should rise with worse verdicts: %v %v %v", r.Difficulty, c.Difficulty, m.Difficulty)
	}
}

func TestFirstReview(t *testing.T) {
	for _, v := range []Verdict{Right, Close, Missed} {
		s := Next(State{}, v, t0)
		if s.Reps != 1 || s.Stability <= 0 || s.Difficulty < 1 || s.Difficulty > 10 {
			t.Fatalf("%s: bad first state %+v", v, s)
		}
		if days(s, t0) < 1 {
			t.Fatalf("%s: first interval under a day", v)
		}
	}
	if !Verdict("right").Valid() || Verdict("perfect").Valid() {
		t.Fatal("Valid() wrong")
	}
}

func TestRetrievability(t *testing.T) {
	if r := Retrievability(10, 10); r < 0.899 || r > 0.901 {
		t.Fatalf("R(S,S) = %v, want 0.9", r)
	}
	if Retrievability(0, 5) != 1 {
		t.Fatal("R(0) should be 1")
	}
}

func TestImplicitStabilityKeepsDirectReviewDateAndMaximumInterval(t *testing.T) {
	for _, tc := range []struct {
		d, b, g                   float64
		directDays, days, capDays int64
		after                     float64
	}{
		{4, 4, 1, 4, 5, 6, 5}, {4, 5, 10, 4, 6, 6, 6}, {4, 6, 2, 4, 6, 6, 6}, {4, 4, .1, 8, 8, 8, 4.1},
		{3650, 3650, 2500, 3650, 3650, 3650, 5475},
	} {
		at := t0.Unix()
		s, due, cap := ImplicitSchedule(tc.b, tc.d, tc.g, Retention, at, at+tc.directDays*86400)
		if s != tc.after || due != at+tc.days*86400 || cap != at+tc.capDays*86400 {
			t.Fatal(tc, s, due, cap)
		}
		state := State{Stability: s, Difficulty: 5, Reps: 1, Last: t0, Due: time.Unix(due, 0)}
		if _, err := NextChecked(state, Missed, state.Due); err != nil {
			t.Fatal(err)
		}
	}
}

func TestImplicitCreditUsesRecordedRetention(t *testing.T) {
	at := t0.Unix()
	_, due, deadline := ImplicitSchedule(10, 10, 3, .8, at, at+86400)
	if due != at+31*86400 || deadline != at+36*86400 {
		t.Fatalf("80%% retention dates = %v, %v", due, deadline)
	}
}
