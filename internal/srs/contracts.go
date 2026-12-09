package srs

import (
	"fmt"
	"time"
)

// Contracts of the scheduling state machine. They are the Go side of
// formal/srs_mastery.qnt: RequiresNext is its validState guard on a review,
// EnsuresNext (checkStep) its ensuresNext. NextChecked enforces both on
// every review it schedules, so a change that breaks a rule fails at the
// function, and internal/srs/contracts_test.go binds the two (constants
// parsed from the spec, mutants that must be caught).

// RequiresNext is the precondition of NextChecked: v is one of the three
// judged verdicts (never a self-rating such as Again, Good or Easy) and s
// is a memory state inside the model's bounds. It returns a
// *TransitionError, or nil when the review may be scheduled.
func RequiresNext(s State, v Verdict) error {
	from := s.CardState()
	if _, ok := LookupTransition(from, v); !ok {
		return &TransitionError{From: from, Verdict: v, Err: ErrInvalidVerdict, Detail: fmt.Sprintf("%q is not right, close or missed", string(v))}
	}
	if err := ValidateState(s); err != nil {
		return &TransitionError{From: from, Verdict: v, Err: ErrInvalidState, Detail: err.Error()}
	}
	return nil
}

// EnsuresNext is the postcondition of a review of s judged v at now that
// produced n. It holds whenever RequiresNext(s, v) held and n is
// NextChecked's (or, for valid input, Next's) result.
// A violation matches ErrContractViolation (and so ErrInvalidState).
func EnsuresNext(s, n State, v Verdict, now time.Time) error {
	t, ok := LookupTransition(s.CardState(), v)
	if !ok {
		return fmt.Errorf("%w: %q is not right, close or missed", ErrInvalidVerdict, string(v))
	}
	if err := checkStep(s, n, t, now); err != nil {
		return fmt.Errorf("%w: %v", ErrContractViolation, err)
	}
	return nil
}

// NextRepaired schedules a review of a stored state that fails RequiresNext
// (a legacy row out of bounds): it repairs the state exactly as Next does
// (see sanitize) and then holds the result to the same postcondition as
// NextChecked, relative to the repaired state. It is the only repair path a
// writer may use: unlike Next, it returns a *TransitionError matching
// ErrContractViolation instead of a schedule that breaks the contract.
func NextRepaired(s State, v Verdict, now time.Time) (State, error) {
	if !v.Valid() {
		return s, &TransitionError{From: s.CardState(), Verdict: v, Err: ErrInvalidVerdict, Detail: fmt.Sprintf("%q is not right, close or missed", string(v))}
	}
	r, from := sanitize(s)
	t, _ := LookupTransition(from, v)
	n := apply(t, r, now)
	if err := checkStep(r, n, t, now); err != nil {
		return s, &TransitionError{From: from, Verdict: v, Err: ErrContractViolation, Detail: "repair produced " + err.Error()}
	}
	return n, nil
}

// checkStep is the post-condition of one transition t from s to n:
//   - n is a valid StateReview state (bounded stability, difficulty and a
//     due date 1..3650 days after now);
//   - one more rep, and one more lapse exactly when t is a lapse;
//   - the review is dated now;
//   - a direct review never schedules stability above maxDays (only
//     implicit credit may lift it to MaxStability);
//   - a miss (t.MinInterval) comes back exactly one day later;
//   - a recall never lowers stability that was within maxDays, unless the
//     review is dated before the last one; a lapse never raises it (above
//     the MinStability floor, which only a repaired legacy state is under).
func checkStep(s, n State, t Transition, now time.Time) error {
	if err := ValidateState(n); err != nil {
		return err
	}
	switch {
	case n.CardState() != t.To:
		return fmt.Errorf("%w: state %s, want %s", ErrInvalidState, n.CardState(), t.To)
	case n.Reps != s.Reps+1:
		return fmt.Errorf("%w: reps %d -> %d", ErrInvalidState, s.Reps, n.Reps)
	case t.Lapse && n.Lapses != s.Lapses+1, !t.Lapse && n.Lapses != s.Lapses:
		return fmt.Errorf("%w: lapses %d -> %d", ErrInvalidState, s.Lapses, n.Lapses)
	case !n.Last.Equal(now):
		return fmt.Errorf("%w: last review %s, want %s", ErrInvalidState, n.Last, now)
	case n.Stability > maxDays:
		return fmt.Errorf("%w: a direct review scheduled stability %v above %v", ErrInvalidState, n.Stability, float64(maxDays))
	case t.MinInterval && n.Due.Sub(now) != MinInterval:
		return fmt.Errorf("%w: a miss is due %s later, want %s", ErrInvalidState, n.Due.Sub(now), MinInterval)
	case t.Effect == EffectRecall && s.Stability <= maxDays && !now.Before(s.Last) && n.Stability < s.Stability:
		return fmt.Errorf("%w: a recall lowered stability %v -> %v", ErrInvalidState, s.Stability, n.Stability)
	case t.Effect == EffectForget && n.Stability > max(s.Stability, MinStability):
		return fmt.Errorf("%w: a lapse raised stability %v -> %v", ErrInvalidState, s.Stability, n.Stability)
	}
	return nil
}
