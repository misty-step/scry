package app_test

import (
	"path/filepath"
	"testing"
)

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
