package app_test

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"scry/internal/alert"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// The FSRS contract (formal/srs_mastery.qnt, srs.EnsuresNext) must stop the
// write, not just notice the drift. These tests drift the scheduler of the
// real write path (App.Answer and App.AgentReviews, through nextSchedule) the
// way a bad edit to srs would, and require the review and schedule to be
// refused with nothing stored and no retry through the unchecked srs.Next.

// missedIn48h is the cold verifier's drift: a miss scheduled 48 hours out
// instead of exactly one day, computed without checking its own result.
func missedIn48h(s srs.State, v srs.Verdict, now time.Time) (srs.State, error) {
	n := srs.Next(s, v, now)
	if v == srs.Missed {
		n.Due = now.Add(48 * time.Hour)
	}
	return n, nil
}

// missedIn48hChecked is the same drift inside a checking scheduler (what
// NextChecked returns after such an edit): the bad state with
// ErrContractViolation.
func missedIn48hChecked(s srs.State, v srs.Verdict, now time.Time) (srs.State, error) {
	n, _ := missedIn48h(s, v, now)
	if err := srs.EnsuresNext(s, n, v, now); err != nil {
		return n, &srs.TransitionError{From: s.CardState(), Verdict: v, Err: srs.ErrContractViolation, Detail: err.Error()}
	}
	return n, nil
}

// contractWorld is a study world with one model-judged card answered Missed.
func contractWorld(t *testing.T) (*studyWorld, int64) {
	t.Helper()
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "contract.db"))
	t.Cleanup(func() { _ = w.st.Close() })
	w.model.verdict = srs.Missed
	id := w.addItems(t, false)[0]
	if _, err := w.app.Study(w.ctx, w.user); err != nil {
		t.Fatal(err)
	}
	return w, id
}

// assertNothingStored: the card is still new and has no review.
func assertNothingStored(t *testing.T, w *studyWorld, id int64) {
	t.Helper()
	it, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if it.Sched.Reps != 0 || !it.Sched.Last.IsZero() {
		t.Fatalf("a contract-violating schedule was persisted: %+v", it.Sched)
	}
	history, err := w.us.History(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 0 {
		t.Fatalf("a review was persisted with a refused schedule: %+v", history)
	}
}

func assertAlerted(t *testing.T, w *studyWorld) {
	t.Helper()
	for _, a := range w.app.Alert.(*alert.Recorder).Alerts {
		if strings.Contains(a, "broke the FSRS contract") {
			return
		}
	}
	t.Fatalf("no contract alert: %v", w.app.Alert.(*alert.Recorder).Alerts)
}

func TestAnswerFailsClosedOnScheduleContractViolation(t *testing.T) {
	for name, step := range map[string]func(srs.State, srs.Verdict, time.Time) (srs.State, error){
		"unchecked drift":          missedIn48h,
		"checked drift (no retry)": missedIn48hChecked,
	} {
		t.Run(name, func(t *testing.T) {
			w, id := contractWorld(t)
			w.app.SetScheduleStep(step)
			_, err := w.app.Answer(w.ctx, w.user, id, "a wrong answer", "typed")
			if !errors.Is(err, srs.ErrContractViolation) {
				t.Fatalf("Answer with a drifted scheduler = %v, want ErrContractViolation", err)
			}
			assertNothingStored(t, w, id)
			assertAlerted(t, w)
		})
	}
}

func TestAgentReviewsFailClosedOnScheduleContractViolation(t *testing.T) {
	w, id := contractWorld(t)
	w.app.SetScheduleStep(missedIn48h)
	_, _, err := w.app.AgentReviews(w.ctx, w.user, app.AgentStudyOptions(w.user, w.now(), 0, 10),
		[]store.AgentReview{{ItemID: id, Verdict: srs.Missed, Notes: "Missed the key term."}})
	if !errors.Is(err, srs.ErrContractViolation) {
		t.Fatalf("AgentReviews with a drifted scheduler = %v, want ErrContractViolation", err)
	}
	assertNothingStored(t, w, id)
}

// The control: the real scheduler records the miss, due exactly one day out.
func TestAnswerRecordsContractSchedule(t *testing.T) {
	w, id := contractWorld(t)
	r, err := w.app.Answer(w.ctx, w.user, id, "a wrong answer", "typed")
	if err != nil || r.Verdict != srs.Missed {
		t.Fatalf("Answer = %+v, %v", r, err)
	}
	it, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if it.Sched.Reps != 1 || it.Sched.Due.Sub(it.Sched.Last) != srs.MinInterval {
		t.Fatalf("stored schedule %+v, want one rep due exactly %s after the review", it.Sched, srs.MinInterval)
	}
}
