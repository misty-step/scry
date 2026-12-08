package srs

import "testing"

// [LADDER-1] The mastery ladder: Queued 0, Learning 1–3, Maintaining 4–5.
func TestLadder_StatesAndLevels(t *testing.T) {
	for level, want := range map[Level]string{0: Queued, 1: Learning, 2: Learning, 3: Learning, 4: Maintaining, 5: Maintaining} {
		if got := level.State(); got != want {
			t.Errorf("level %d is %q, want %q", level, got, want)
		}
	}
	seen := func(stability float64, missed bool) CardRung {
		return CardRung{Sched: State{Reps: 1, Stability: stability}, LastMissed: missed}
	}
	for _, tc := range []struct {
		name  string
		cards []CardRung
		want  Level
	}{
		{"no cards", nil, 0},
		{"never studied is Queued", []CardRung{{}, {}}, 0},
		{"one answer starts Learning", []CardRung{seen(0.4, false), {}}, 1},
		{"short stability is Learning", []CardRung{seen(5, false)}, 3},
		{"weeks of stability is Maintaining", []CardRung{seen(12, false), seen(20, false)}, 4},
		{"months of stability tops the ladder", []CardRung{seen(45, false)}, 5},
		{"a missed review pulls the Concept back to Learning", []CardRung{seen(45, false), seen(45, false), seen(45, false), seen(45, true)}, 3},
	} {
		if got := ConceptLevel(tc.cards); got != tc.want {
			t.Errorf("%s: level %d, want %d", tc.name, got, tc.want)
		}
	}
}
