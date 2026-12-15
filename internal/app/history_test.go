package app_test

import (
	"path/filepath"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestStory_REV2_CheckExplainsItsOwnMissOnce(t *testing.T) {
	for _, mode := range []string{"success", "fail"} {
		t.Run(mode, func(t *testing.T) {
			w := newStudyWorld(t, filepath.Join(t.TempDir(), "check.db"))
			defer w.st.Close()
			id := w.addItems(t, false)[0]
			w.app.Model = &ai.Fake{Verdicts: []srs.Verdict{srs.Close}}
			ex := &ai.FakeExplainer{Mode: mode}
			w.app.Explainer = ex
			check, err := w.app.CheckLesson(w.ctx, w.user, id, 0, "", "")
			if err != nil || ex.Calls() > 0 {
				t.Fatalf("creating a question started an explanation or failed: %v", err)
			}
			for range 2 {
				const reply = "My practice answer"
				answer, err := w.app.CheckLesson(w.ctx, w.user, id, 0, check.ID, reply)
				if err != nil || answer.Result == nil {
					t.Fatalf("check: %+v %v", answer, err)
				}
				got := answer.Result
				want := ai.FakeExplanation(ai.ExplainInput{Question: check.Question, Expected: got.Reference, Answer: reply, Verdict: srs.Close})
				if mode == "fail" {
					want = got.Reference
				}
				if got.Verdict != srs.Close || got.Reason != want || ex.Calls() != 1 {
					t.Fatalf("practice result %+v, wanted %q, calls %d", got, want, ex.Calls())
				}
			}
		})
	}
}

func TestLedger_LessonChecksRemainSeparateFromRecall(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "checks.db"))
	defer w.st.Close()
	id := w.addItems(t, false)[0]
	check, err := w.app.CheckLesson(w.ctx, w.user, id, 0, "", "")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		feedback, err := w.app.CheckLesson(w.ctx, w.user, id, 0, check.ID, "my attempt")
		if err != nil || feedback.Result == nil {
			t.Fatalf("check: %+v %v", feedback, err)
		}
	}
	events, err := w.us.Interactions(w.ctx, 0, id, 20)
	if err != nil || len(events) != 2 || events[1].Kind != "lesson_check" || events[1].Effect != "right" || events[1].ReviewID != 0 {
		t.Fatalf("unexpected evidence: %+v %v", events, err)
	}
	rows, err := w.us.History(w.ctx, id)
	if err != nil || len(rows) > 0 {
		t.Fatalf("assisted attempt became a review: %+v %v", rows, err)
	}
}
