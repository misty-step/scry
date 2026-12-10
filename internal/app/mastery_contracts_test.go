package app

import (
	"fmt"
	"os"
	"regexp"
	"strconv"
	"testing"
	"time"

	"pgregory.net/rapid"

	"scry/internal/srs"
	"scry/internal/store"
)

// Mastery contract of formal/srs_mastery.qnt (masteryLevel, conceptState,
// inv_mastery_requires_judged_recall) bound to MasteryOf and
// ConceptMastery. The spec's thresholds are parsed, so either side drifting
// alone fails go test.

var masterySpecVal = regexp.MustCompile(`(?m)^\s*pure val ([A-Z0-9_]+): int = (-?\d+)`)

func masterySpec(t testing.TB) map[string]int {
	t.Helper()
	src, err := os.ReadFile("../../formal/srs_mastery.qnt")
	if err != nil {
		t.Fatalf("read the formal spec: %v", err)
	}
	out := map[string]int{}
	for _, m := range masterySpecVal.FindAllStringSubmatch(string(src), -1) {
		n, err := strconv.Atoi(m[2])
		if err != nil {
			t.Fatal(err)
		}
		out[m[1]] = n
	}
	for _, k := range []string{"LEVEL2_STABILITY_MILLI", "LEVEL3_STABILITY_MILLI", "LEVEL4_STABILITY_MILLI",
		"LEVEL5_STABILITY_MILLI", "MISSED_CAP_LEVEL", "TUTOR_MAX_LEVEL", "MASTERING_MIN_LEVEL"} {
		if _, ok := out[k]; !ok {
			t.Fatalf("formal/srs_mastery.qnt no longer defines %s", k)
		}
	}
	return out
}

func TestFormalMasteryLadderMatchesGo(t *testing.T) {
	q := masterySpec(t)
	for level, name := range map[int]string{2: "LEVEL2_STABILITY_MILLI", 3: "LEVEL3_STABILITY_MILLI",
		4: "LEVEL4_STABILITY_MILLI", 5: "LEVEL5_STABILITY_MILLI"} {
		days := float64(q[name]) / 1000
		if got := stabilityLevel(days); got != level {
			t.Errorf("drift: stabilityLevel(%v) = %d, spec %s starts level %d", days, got, name, level)
		}
		if got := stabilityLevel(days - 0.001); got != level-1 {
			t.Errorf("drift: stabilityLevel(%v) = %d, want %d below %s", days-0.001, got, level-1, name)
		}
	}
	min := q["MASTERING_MIN_LEVEL"]
	if masteryState(min) != Mastering || masteryState(min-1) != Learning || masteryState(0) != Queued {
		t.Errorf("drift: the ladder no longer starts Mastering at level %d", min)
	}
	reviewed := srs.State{Reps: 3, Stability: 100, Last: time.Unix(1_800_000_000, 0)}
	if got := MasteryOf(reviewed, srs.Missed, store.LearnRun{}).Level; got != q["MISSED_CAP_LEVEL"] {
		t.Errorf("drift: a latest Missed caps at %d, spec says %d", got, q["MISSED_CAP_LEVEL"])
	}
	if got := MasteryOf(srs.State{}, "", store.LearnRun{Level: 99}).Level; got != q["TUTOR_MAX_LEVEL"] {
		t.Errorf("drift: the tutor lifts to %d, spec says %d", got, q["TUTOR_MAX_LEVEL"])
	}
}

type masteryFunc func(srs.State, srs.Verdict, store.LearnRun) Mastery

// masteryContract checks one card placement against the spec: the state
// word is the level's; Mastering needs a review, a latest verdict other
// than Missed and 21+ days of stability; a never-reviewed card is never
// Mastering; and the Learn run is never the reason a card is Mastering.
func masteryContract(of masteryFunc, s srs.State, last srs.Verdict, run store.LearnRun, q map[string]int) error {
	m := of(s, last, run)
	switch {
	case m.Level < 0 || m.Level > 5 || m.State != masteryState(m.Level):
		return fmt.Errorf("level %d state %q off the ladder", m.Level, m.State)
	case m.State != Mastering:
		return nil
	case s.Reps == 0:
		return fmt.Errorf("a never-reviewed card is Mastering (run %+v)", run)
	case last == srs.Missed:
		return fmt.Errorf("a card whose latest verdict is Missed is Mastering")
	case s.Stability*1000 < float64(q["LEVEL4_STABILITY_MILLI"]):
		return fmt.Errorf("Mastering with stability %v days", s.Stability)
	case of(s, last, store.LearnRun{}).State != Mastering:
		return fmt.Errorf("the Learn run %+v lifted the card into Mastering", run)
	}
	return nil
}

func TestRapidMasteryContract(t *testing.T) {
	q := masterySpec(t)
	base := time.Unix(1_800_000_000, 0).UTC()
	verdicts := []srs.Verdict{"", srs.Right, srs.Close, srs.Missed}
	rapid.Check(t, func(t *rapid.T) {
		cards := make([]Mastery, rapid.IntRange(1, 6).Draw(t, "cards"))
		for i := range cards {
			s := srs.State{Reps: rapid.IntRange(0, 6).Draw(t, "reps")}
			if s.Reps > 0 {
				s.Stability = rapid.Float64Range(srs.MinStability, srs.MaxStability).Draw(t, "stability")
				s.Last = base.Add(time.Duration(rapid.IntRange(0, 1000).Draw(t, "lastHours")) * time.Hour)
			}
			last := rapid.SampledFrom(verdicts).Draw(t, "last")
			run := store.LearnRun{Level: rapid.IntRange(-2, 9).Draw(t, "runLevel")}
			if rapid.Bool().Draw(t, "learned") {
				run.LearnedAt = base.Add(time.Duration(rapid.IntRange(0, 2000).Draw(t, "learnedHours")) * time.Hour)
			}
			if err := masteryContract(MasteryOf, s, last, run, q); err != nil {
				t.Fatalf("MasteryOf(%+v, %q, %+v): %v", s, last, run, err)
			}
			cards[i] = MasteryOf(s, last, run)
		}
		c := ConceptMastery(cards)
		all := func(state string) bool {
			for _, m := range cards {
				if m.State != state {
					return false
				}
			}
			return true
		}
		sum := 0
		for _, m := range cards {
			sum += m.Level
		}
		if (c.State == Mastering) != all(Mastering) || (c.State == Queued) != all(Queued) || c.Level != sum/len(cards) {
			t.Fatalf("ConceptMastery(%+v) = %+v", cards, c)
		}
	})
}

// TestMasteryContractKillsMutants: the negative controls of
// formal/srs_mastery_mutants/tutor_lifts_mastery.qnt and friends, in Go.
func TestMasteryContractKillsMutants(t *testing.T) {
	q := masterySpec(t)
	base := time.Unix(1_800_000_000, 0).UTC()
	mutants := map[string]masteryFunc{
		"tutor_lifts_mastery": func(s srs.State, last srs.Verdict, run store.LearnRun) Mastery {
			m := MasteryOf(s, last, run)
			if run.Level > m.Level && !run.LearnedAt.IsZero() {
				return Mastery{min(run.Level, 5), masteryState(min(run.Level, 5))}
			}
			return m
		},
		"missed_keeps_mastery": func(s srs.State, last srs.Verdict, run store.LearnRun) Mastery {
			if s.Reps == 0 {
				return MasteryOf(s, last, run)
			}
			l := stabilityLevel(s.Stability)
			return Mastery{l, masteryState(l)}
		},
		"unreviewed_mastery": func(s srs.State, last srs.Verdict, run store.LearnRun) Mastery {
			l := stabilityLevel(s.Stability)
			return Mastery{l, masteryState(l)}
		},
	}
	cases := []struct {
		s    srs.State
		last srs.Verdict
		run  store.LearnRun
	}{
		{srs.State{}, "", store.LearnRun{Level: 5, LearnedAt: base}},
		{srs.State{Stability: 90}, "", store.LearnRun{}},
		{srs.State{Reps: 2, Stability: 1, Last: base}, srs.Right, store.LearnRun{Level: 5, LearnedAt: base.Add(time.Hour)}},
		{srs.State{Reps: 4, Stability: 90, Last: base}, srs.Missed, store.LearnRun{}},
	}
	for name, m := range mutants {
		killed := false
		for _, c := range cases {
			if err := masteryContract(m, c.s, c.last, c.run, q); err != nil {
				t.Logf("mutant %s killed: %v", name, err)
				killed = true
				break
			}
		}
		if !killed {
			t.Errorf("mutant %s SURVIVED the mastery contract", name)
		}
	}
	for _, c := range cases {
		if err := masteryContract(MasteryOf, c.s, c.last, c.run, q); err != nil {
			t.Errorf("MasteryOf breaks its contract on %+v: %v", c, err)
		}
	}
}
