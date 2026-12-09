package srs

import (
	"errors"
	"fmt"
	"math"
	"os"
	"regexp"
	"strconv"
	"testing"
	"time"

	"pgregory.net/rapid"
)

// The formal contract lives in formal/srs_mastery.qnt; these tests bind it
// to the real functions. If the spec or the code changes alone, go test
// fails here.

const specPath = "../../formal/srs_mastery.qnt"

var specVal = regexp.MustCompile(`(?m)^\s*pure val ([A-Z0-9_]+): int = (-?\d+)`)

// specInts reads every `pure val NAME: int = N` of the Quint spec.
func specInts(t testing.TB) map[string]int64 {
	t.Helper()
	src, err := os.ReadFile(specPath)
	if err != nil {
		t.Fatalf("read the formal spec: %v", err)
	}
	out := map[string]int64{}
	for _, m := range specVal.FindAllStringSubmatch(string(src), -1) {
		n, err := strconv.ParseInt(m[2], 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		out[m[1]] = n
	}
	return out
}

func specInt(t testing.TB, vals map[string]int64, name string) int64 {
	t.Helper()
	v, ok := vals[name]
	if !ok {
		t.Fatalf("formal/srs_mastery.qnt no longer defines %s", name)
	}
	return v
}

// modelInterval is the spec's intervalDays: round(S), an exact half
// rounding down, clamped to [1, 3650].
func modelInterval(milli int64) int64 {
	return min(max((milli+499)/1000, 1), 3650)
}

// TestFormalSpecConstantsMatchGo is the drift guard: every bound, initial
// value and unit the spec states must equal what the Go code does.
func TestFormalSpecConstantsMatchGo(t *testing.T) {
	q := specInts(t)
	eq := func(name string, got int64) {
		t.Helper()
		if want := specInt(t, q, name); want != got {
			t.Errorf("drift: formal/srs_mastery.qnt %s = %d, Go has %d", name, want, got)
		}
	}
	milli := func(days float64) int64 { return int64(math.Floor(days*1000 + 1e-9)) }
	centi := func(x float64) int64 { return int64(math.Floor(x*100 + 1e-9)) }
	eq("MIN_STABILITY_MILLI", milli(MinStability))
	eq("MAX_DIRECT_STABILITY_MILLI", milli(maxDays))
	eq("MAX_STABILITY_MILLI", milli(MaxStability))
	eq("MIN_DIFFICULTY_CENTI", centi(MinDifficulty))
	eq("MAX_DIFFICULTY_CENTI", centi(MaxDifficulty))
	eq("MIN_INTERVAL_DAYS", int64(MinInterval/(24*time.Hour)))
	eq("MAX_INTERVAL_DAYS", int64(MaxInterval/(24*time.Hour)))

	// Initial stability and difficulty, read from the real first review.
	for _, c := range []struct {
		v          Verdict
		stab, diff string
	}{
		{Right, "INIT_STAB_RIGHT_MILLI", "INIT_DIFF_RIGHT_CENTI"},
		{Close, "INIT_STAB_CLOSE_MILLI", "INIT_DIFF_CLOSE_CENTI"},
		{Missed, "INIT_STAB_MISSED_MILLI", "INIT_DIFF_MISSED_CENTI"},
	} {
		n := Next(State{}, c.v, t0)
		eq(c.stab, milli(n.Stability))
		eq(c.diff, centi(n.Difficulty))
		if days := n.Due.Sub(t0) / (24 * time.Hour); c.v != Missed && int64(days) != modelInterval(milli(n.Stability)) {
			t.Errorf("%s: first interval %d days, spec says %d", c.v, days, modelInterval(milli(n.Stability)))
		}
	}

	// Implicit credit cap: 1.5 x direct stability.
	num, den := specInt(t, q, "CREDIT_CAP_NUM"), specInt(t, q, "CREDIT_CAP_DEN")
	after, _, _ := ImplicitSchedule(10, 10, 1e9, Retention, t0.Unix(), t0.Unix()+86400)
	if after != 10*float64(num)/float64(den) {
		t.Errorf("drift: implicit cap %v, spec says %d/%d x direct", after, num, den)
	}
}

// TestFormalIntervalAbstractionIsExact: the spec's integer interval is
// exactly the Go interval for every stability on the milli-day grid, up to
// MaxStability. Factor and target retention cancel, but in float64 the
// product lands a hair below S, so an exact half rounds down.
func TestFormalIntervalAbstractionIsExact(t *testing.T) {
	check := func(m int64) {
		if got, want := int64(intervalDays(float64(m)/1000)), modelInterval(m); got != want {
			t.Fatalf("stability %d milli-days: Go interval %d, spec %d", m, got, want)
		}
	}
	for m := int64(100); m <= 5475000; m++ {
		check(m)
	}
}

// TestFormalTransitionTableMatchesGo: the spec's effectOf / isLapse /
// minIntervalOf is the Go table.
func TestFormalTransitionTableMatchesGo(t *testing.T) {
	effect := map[Effect]string{EffectInit: "init", EffectRecall: "recall", EffectForget: "forget"}
	for _, reps := range []int{0, 3} {
		for _, v := range Verdicts {
			want := "recall"
			switch {
			case reps == 0:
				want = "init"
			case v == Missed:
				want = "forget"
			}
			tr, ok := LookupTransition(State{Reps: reps}.CardState(), v)
			if !ok || effect[tr.Effect] != want || tr.Lapse != (reps > 0 && v == Missed) || tr.MinInterval != (v == Missed) {
				t.Errorf("reps=%d %s: Go %+v, spec effect %s", reps, v, tr, want)
			}
		}
	}
}

// selfRatings are manual self-grading controls (intent/invariants/
// no-self-grading.md, the Walking Study gestures of scry#604). None is a
// verdict.
var selfRatings = []Verdict{"again", "hard", "good", "easy", "Again", "Hard", "Good", "Easy",
	"knew it", "missed it", "Knew it", "Missed it", "1", "2", "3", "4", "", "correct", "almost correct", "incorrect"}

// TestNoSelfGradingRatingIsEverAGrade: the only grades are the judge's three
// verdicts; RequiresNext and NextChecked refuse every self-rating and leave
// the schedule untouched.
func TestNoSelfGradingRatingIsEverAGrade(t *testing.T) {
	if len(Verdicts) != 3 {
		t.Fatalf("verdicts = %v", Verdicts)
	}
	for _, s := range []State{{}, Next(State{}, Right, t0)} {
		for _, r := range selfRatings {
			if r.Valid() {
				t.Errorf("%q is a valid verdict", r)
			}
			if err := RequiresNext(s, r); !errors.Is(err, ErrInvalidVerdict) {
				t.Errorf("RequiresNext(%q) = %v", r, err)
			}
			got, err := NextChecked(s, r, t0.Add(48*time.Hour))
			if !errors.Is(err, ErrInvalidVerdict) || !sameState(got, s) {
				t.Errorf("NextChecked(%q) = %+v, %v", r, got, err)
			}
		}
	}
}

// checked is the shape of NextChecked, so mutants can stand in for it.
type checked func(State, Verdict, time.Time) (State, error)

// transitionContract drives next through a fixed battery (every verdict
// sequence of length 6 on due dates, a long run of recalls, early and late
// reviews, every self-rating) and returns the first broken contract:
// a valid state refused (stuck card), a result that breaks EnsuresNext, a
// self-rating admitted, or a result the next review cannot start from.
func transitionContract(next checked) error {
	for _, r := range selfRatings {
		if _, err := next(Next(State{}, Right, t0), r, t0.Add(96*time.Hour)); err == nil {
			return fmt.Errorf("self-rating %q was admitted as a grade", r)
		}
	}
	run := func(seq []Verdict, gap func(State, int) time.Time) error {
		s := State{}
		for i, v := range seq {
			at := gap(s, i)
			if err := RequiresNext(s, v); err != nil {
				return fmt.Errorf("step %d: stuck card %+v: %v", i, s, err)
			}
			n, err := next(s, v, at)
			if err != nil {
				return fmt.Errorf("step %d: %s refused on a valid card: %v", i, v, err)
			}
			if err := EnsuresNext(s, n, v, at); err != nil {
				return fmt.Errorf("step %d: %s: %v", i, v, err)
			}
			s = n
		}
		return nil
	}
	onDue := func(s State, i int) time.Time {
		if s.Due.IsZero() {
			return t0
		}
		return s.Due
	}
	late := func(s State, i int) time.Time { return onDue(s, i).Add(time.Duration(i*400) * 24 * time.Hour) }
	early := func(s State, i int) time.Time { return onDue(s, i).Add(-time.Duration(i%3) * time.Hour) }
	recalls := make([]Verdict, 30)
	for i := range recalls {
		recalls[i] = Right
	}
	for _, g := range []func(State, int) time.Time{onDue, late, early} {
		if err := run(recalls, g); err != nil {
			return err
		}
	}
	seq := make([]Verdict, 6)
	var all func(int) error
	all = func(i int) error {
		if i == len(seq) {
			for _, g := range []func(State, int) time.Time{onDue, late} {
				if err := run(seq, g); err != nil {
					return fmt.Errorf("%v: %w", seq, err)
				}
			}
			return nil
		}
		for _, v := range Verdicts {
			seq[i] = v
			if err := all(i + 1); err != nil {
				return err
			}
		}
		return nil
	}
	return all(0)
}

// TestTransitionContractHolds: the real NextChecked, and the lenient Next
// on valid input, satisfy the whole battery.
func TestTransitionContractHolds(t *testing.T) {
	if err := transitionContract(NextChecked); err != nil {
		t.Fatalf("NextChecked: %v", err)
	}
	lenient := func(s State, v Verdict, now time.Time) (State, error) {
		if !v.Valid() {
			return s, ErrInvalidVerdict
		}
		return Next(s, v, now), nil
	}
	if err := transitionContract(lenient); err != nil {
		t.Fatalf("Next: %v", err)
	}
}

// TestTransitionContractKillsMutants is the negative control: each mutant
// (the Go twin of formal/srs_mastery_mutants/) breaks one rule, and the
// contract must catch it. A mutant that survives means the contract has
// gone soft and go test turns red.
func TestTransitionContractKillsMutants(t *testing.T) {
	mutants := map[string]checked{
		// formal/srs_mastery_mutants/no_upper_clamp.qnt
		"no_upper_clamp": func(s State, v Verdict, now time.Time) (State, error) {
			n, err := NextChecked(s, v, now)
			if err == nil && s.Reps > 0 && v != Missed {
				n.Stability = s.Stability * 10
				n.Due = now.Add(time.Duration(math.Round(n.Stability)) * 24 * time.Hour)
			}
			return n, err
		},
		// formal/srs_mastery_mutants/self_grade_shortcut.qnt
		"self_grade_shortcut": func(s State, v Verdict, now time.Time) (State, error) {
			switch v {
			case "good", "easy", "Good", "Easy", "knew it", "Knew it", "3", "4":
				v = Right
			}
			return NextChecked(s, v, now)
		},
		// formal/srs_mastery_mutants/lapse_stuck.qnt
		"lapse_stuck": func(s State, v Verdict, now time.Time) (State, error) {
			n, err := NextChecked(s, v, now)
			if err == nil && s.Reps > 0 && v == Missed {
				n.Stability, n.Due = s.Stability/100, now
			}
			return n, err
		},
		"lapse_not_counted": func(s State, v Verdict, now time.Time) (State, error) {
			n, err := NextChecked(s, v, now)
			n.Lapses = s.Lapses
			return n, err
		},
		"recall_forgets": func(s State, v Verdict, now time.Time) (State, error) {
			n, err := NextChecked(s, v, now)
			if err == nil && s.Reps > 0 && v == Close {
				n.Stability = max(s.Stability/2, MinStability)
				n.Due = now.Add(time.Duration(max(math.Round(n.Stability), 1)) * 24 * time.Hour)
			}
			return n, err
		},
		"missed_hammered_today": func(s State, v Verdict, now time.Time) (State, error) {
			n, err := NextChecked(s, v, now)
			if err == nil && v == Missed {
				n.Due = now.Add(36 * time.Hour)
			}
			return n, err
		},
	}
	for name, m := range mutants {
		if err := transitionContract(m); err == nil {
			t.Errorf("mutant %s SURVIVED the transition contract", name)
		} else {
			t.Logf("mutant %s killed: %v", name, err)
		}
	}
}

// TestRapidContractAcrossImplicitCredit: random reviews interleaved with
// implicit credit (topology.go propagate -> ImplicitSchedule) never leave a
// card stuck or out of bounds, and every review meets EnsuresNext.
func TestRapidContractAcrossImplicitCredit(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		s, direct := State{}, State{}
		now := t0
		for i, steps := 0, rapid.IntRange(1, 40).Draw(t, "steps"); i < steps; i++ {
			if err := ValidateState(s); err != nil {
				t.Fatalf("step %d: card out of bounds: %v", i, err)
			}
			if s.Reps > 0 && direct.Due.Sub(direct.Last) > MaxInterval {
				t.Fatalf("step %d: direct interval %s", i, direct.Due.Sub(direct.Last))
			}
			if s.Reps > 0 && rapid.Bool().Draw(t, "credit") {
				// Credit only lands on a card whose direct review was a judged Right.
				if direct.Stability <= 0 {
					continue
				}
				before := s.Stability
				cand := rapid.Float64Range(0, 4000).Draw(t, "candidate")
				after, due, deadline := ImplicitSchedule(before, direct.Stability, cand, Retention, direct.Last.Unix(), direct.Due.Unix())
				if after > 1.5*direct.Stability || after > MaxStability || deadline < due || due < direct.Due.Unix() {
					t.Fatalf("credit: after %v due %v deadline %v from direct %+v", after, due, deadline, direct)
				}
				if after < before {
					continue // propagate refuses a negative delta
				}
				s.Stability, s.Due = after, time.Unix(due, 0).UTC()
				continue
			}
			v := verdictGen.Draw(t, "verdict")
			at := now.Add(time.Duration(rapid.IntRange(-6, 24*500).Draw(t, "gapHours")) * time.Hour)
			if err := RequiresNext(s, v); err != nil {
				t.Fatalf("step %d: stuck card %+v: %v", i, s, err)
			}
			n, err := NextChecked(s, v, at)
			if err != nil {
				t.Fatalf("step %d: %v", i, err)
			}
			if err := EnsuresNext(s, n, v, at); err != nil {
				t.Fatalf("step %d: %v", i, err)
			}
			s, now = n, at
			direct = State{}
			if v == Right {
				direct = n
			}
		}
	})
}

// TestRapidReplayIsDeterministic (internal/store/review_replay.go): a review
// log replays to the same schedule bit for bit, whether it is recomputed
// from the verdicts or re-applied from the recorded direct states, as
// ReplayReview does.
func TestRapidReplayIsDeterministic(t *testing.T) {
	type event struct {
		v      Verdict
		at     time.Time
		direct State
	}
	rapid.Check(t, func(t *rapid.T) {
		var log []event
		s, now := State{}, t0
		for i, n := 0, rapid.IntRange(1, 30).Draw(t, "events"); i < n; i++ {
			v := verdictGen.Draw(t, "verdict")
			at := now.Add(time.Duration(rapid.IntRange(0, 24*400).Draw(t, "gapHours")) * time.Hour)
			next, err := NextChecked(s, v, at)
			if err != nil {
				t.Fatal(err)
			}
			log = append(log, event{v, at, next})
			s, now = next, at
		}
		recomputed, recorded := State{}, State{}
		for _, e := range log {
			recomputed = Next(recomputed, e.v, e.at)
			recorded = e.direct
		}
		if !sameState(recomputed, s) || !sameState(recorded, s) {
			t.Fatalf("replay diverged: live %+v recomputed %+v recorded %+v", s, recomputed, recorded)
		}
	})
}

// TestNextRepairedIsContractChecked: the writer's repair path agrees with
// NextChecked on valid states, repairs every broken state into a valid one
// exactly as Next does, and reports a drifted result as ErrContractViolation
// (which also matches ErrInvalidState) instead of returning it.
func TestNextRepairedIsContractChecked(t *testing.T) {
	at := t0.Add(72 * time.Hour)
	valid := []State{{}, Next(State{}, Right, t0), Next(Next(State{}, Close, t0), Missed, t0.Add(48*time.Hour))}
	for _, s := range valid {
		for _, v := range Verdicts {
			want, err := NextChecked(s, v, at)
			got, rerr := NextRepaired(s, v, at)
			if err != nil || rerr != nil || !sameState(got, want) {
				t.Fatalf("NextRepaired(%+v, %s) = %+v, %v; NextChecked = %+v, %v", s, v, got, rerr, want, err)
			}
		}
	}
	broken := []State{
		{Stability: math.NaN(), Difficulty: 5, Reps: 1, Last: t0, Due: t0.Add(48 * time.Hour)},
		{Stability: 3, Difficulty: math.Inf(1), Reps: 1, Last: t0, Due: t0.Add(48 * time.Hour)},
		{Reps: -1},
		{Stability: 3, Difficulty: 5, Reps: 1, Lapses: 2, Last: t0, Due: t0.Add(48 * time.Hour)},
		{Stability: 0.01, Difficulty: 5, Reps: 1, Last: t0, Due: t0.Add(48 * time.Hour)},
		{Stability: 3, Difficulty: 11, Reps: 1, Last: t0, Due: t0.Add(-time.Hour)},
		{Stability: 9000, Difficulty: 5, Reps: 2, Last: t0, Due: t0.Add(time.Hour)},
	}
	for _, s := range broken {
		for _, v := range Verdicts {
			if _, err := NextChecked(s, v, at); !errors.Is(err, ErrInvalidState) || errors.Is(err, ErrContractViolation) {
				t.Fatalf("NextChecked(%+v) = %v, want a precondition ErrInvalidState", s, err)
			}
			got, err := NextRepaired(s, v, at)
			if err != nil || ValidateState(got) != nil || !sameState(got, Next(s, v, at)) {
				t.Fatalf("NextRepaired(%+v, %s) = %+v, %v", s, v, got, err)
			}
		}
	}
	if _, err := NextRepaired(State{}, "good", at); !errors.Is(err, ErrInvalidVerdict) {
		t.Fatalf("NextRepaired(good) = %v, want ErrInvalidVerdict", err)
	}
	// The cold verifier's drift: a miss 48 hours out.
	s := Next(State{}, Right, t0)
	n := Next(s, Missed, at)
	n.Due = at.Add(48 * time.Hour)
	if err := EnsuresNext(s, n, Missed, at); !errors.Is(err, ErrContractViolation) || !errors.Is(err, ErrInvalidState) {
		t.Fatalf("EnsuresNext on a 48-hour miss = %v, want ErrContractViolation", err)
	}
}
