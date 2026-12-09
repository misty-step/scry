package app_test

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// Learn first ([LEARN-1]) at the app boundary: a lesson is read, judged
// and asked about without a review, a schedule change or a session.

func newTeachWorld(t *testing.T) *studyWorld {
	t.Helper()
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "teach.db"))
	t.Cleanup(func() { w.st.Close() })
	return w
}

func (w *studyWorld) card(t *testing.T, concept, prompt, answer string, exact bool) store.Item {
	t.Helper()
	idea, err := w.us.CreateIdea(w.ctx, 0, concept, "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	id, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: idea, Prompt: prompt, Answer: answer, Exact: exact}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	it, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return it
}

func TestTeachCuratedLessonIsThreeQuestionsAndNeedsNoModel(t *testing.T) {
	w := newTeachWorld(t)
	card := w.card(t, "First principles", "What does it mean to reason from “first principles”?", "Break it down to basic truths and build up.", false)
	lesson, err := w.app.Teach(w.ctx, w.user, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if lesson.Source != app.TeachCurated || lesson.Level != 0 || !lesson.CanAsk || lesson.CanDraw ||
		lesson.Grounding.Plate == nil || lesson.Grounding.Plate.Asset != "learn-first-principles.svg" || lesson.Grounding.Plate.Alt == "" {
		t.Fatalf("curated lesson = %+v", lesson)
	}
	kinds := []string{app.StepProbe, app.StepApply, app.StepDevil}
	if len(lesson.Steps) != 3 {
		t.Fatalf("steps = %+v", lesson.Steps)
	}
	for i, step := range lesson.Steps {
		if step.Kind != kinds[i] || step.Question == "" || step.Expected == "" {
			t.Errorf("step %d = %+v", i, step)
		}
	}
	// Reviewed quick replies come from the lesson itself.
	reply, err := w.app.TeachAsk(w.ctx, w.user, card.ID, ai.FollowExample, "", nil)
	if err != nil || reply.Reply != lesson.Grounding.Example || reply.Ask != "Give me another example." {
		t.Errorf("curated example = %+v %v", reply, err)
	}
	if sub, _ := w.us.Subscription(w.ctx); sub.UsedMicros != 0 || w.model.calls != 0 {
		t.Errorf("reading a curated lesson spent allowance or called the model")
	}

	// An exact text is recited, not taught; another learner's card is not found.
	exact := w.card(t, "Mottos", "Recite the line", "Know thyself", true)
	if _, err := w.app.Teach(w.ctx, w.user, exact.ID); !errors.Is(err, app.ErrNotTeachable) {
		t.Errorf("exact card lesson: %v", err)
	}
	stranger, err := w.st.CreateUser(w.ctx, "stranger@example.com", "stranger", "UTC", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.Teach(w.ctx, stranger, card.ID); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("another learner's lesson: %v", err)
	}
	if _, err := w.app.TeachCheck(w.ctx, stranger, card.ID, app.StepProbe, "a guess"); !errors.Is(err, store.ErrNotFound) || w.model.calls != 0 {
		t.Errorf("another learner's check: %v (%d judge calls)", err, w.model.calls)
	}
}

func TestTeachCheckIsJudgedPracticeThatRecordsNothing(t *testing.T) {
	w := newTeachWorld(t)
	// No tutor writes this card's lesson: it falls back to the card itself.
	card := w.card(t, "Bond pricing", "Why do bond prices fall when rates rise?", "Fixed payments are worth less when new bonds pay more.", false)
	lesson, err := w.app.Teach(w.ctx, w.user, card.ID)
	if err != nil || lesson.Source != app.TeachCard || len(lesson.Steps) != 1 || lesson.Steps[0].Kind != app.StepApply ||
		lesson.Steps[0].Question != ai.FallbackCheckQuestion || lesson.Steps[0].Expected != card.Answer || lesson.CanAsk || lesson.CanDraw {
		t.Fatalf("fallback lesson = %+v %v", lesson, err)
	}
	before, _ := w.us.Subscription(w.ctx)
	for _, verdict := range []srs.Verdict{srs.Right, srs.Close, srs.Missed} {
		w.model.verdict = verdict
		got, err := w.app.TeachCheck(w.ctx, w.user, card.ID, app.StepApply, "  New bonds pay more,\n so old ones are worth less. ")
		if err != nil || got.Verdict != verdict || got.Reason != "scripted reason for "+string(verdict) || got.Expected != card.Answer {
			t.Errorf("check judged %s = %+v %v", verdict, got, err)
		}
	}
	if w.model.calls != 3 {
		t.Errorf("judge calls = %d, want one per check", w.model.calls)
	}
	// Practice only: no review, the schedule untouched, no session opened.
	if history, err := w.us.History(w.ctx, card.ID); err != nil || len(history) != 0 {
		t.Errorf("checks recorded reviews: %+v %v", history, err)
	}
	if now, _ := w.us.Item(w.ctx, card.ID); now.Sched != card.Sched || !now.Sched.New() {
		t.Errorf("checks moved the schedule: %+v", now.Sched)
	}
	if sess, err := w.us.ActiveSession(w.ctx); err != nil || sess != nil {
		t.Errorf("checks opened a session: %+v %v", sess, err)
	}
	if level, _ := w.us.ConceptLevel(w.ctx, card.IdeaID); level != 0 {
		t.Errorf("checks moved the Concept to level %d", level)
	}
	if after, _ := w.us.Subscription(w.ctx); after.UsedMicros <= before.UsedMicros {
		t.Errorf("judged checks were not metered")
	}

	// Nothing to judge, an unknown step, and a judge that is down.
	var field *app.FieldError
	if _, err := w.app.TeachCheck(w.ctx, w.user, card.ID, app.StepApply, " \n "); !errors.As(err, &field) || field.Msg != "Write a line first, or choose Just tell me." {
		t.Errorf("empty check: %v", err)
	}
	if _, err := w.app.TeachCheck(w.ctx, w.user, card.ID, app.StepDevil, "an answer"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("a step the lesson does not have: %v", err)
	}
	w.model.fail = true
	if _, err := w.app.TeachCheck(w.ctx, w.user, card.ID, app.StepApply, "an answer"); !errors.Is(err, app.ErrJudgeUnavailable) {
		t.Errorf("judge down: %v", err)
	}
	if history, _ := w.us.History(w.ctx, card.ID); len(history) != 0 {
		t.Errorf("a failed check recorded a review")
	}
	// Without a tutor a typed question cannot be answered, and says so.
	if _, err := w.app.TeachAsk(w.ctx, w.user, card.ID, "", "Why?", nil); !errors.Is(err, app.ErrTutorUnavailable) {
		t.Errorf("follow-up without a tutor: %v", err)
	}
	// A plate is never drawn without a real generator.
	if _, err := w.app.TeachPlate(w.ctx, w.user, card.ID); !errors.Is(err, app.ErrVisualUnavailable) {
		t.Errorf("plate without a generator: %v", err)
	}
}

func TestTeachInviteFollowsTheLastGradedAnswer(t *testing.T) {
	w := newTeachWorld(t)
	card := w.card(t, "Bond pricing", "Why do bond prices fall when rates rise?", "Fixed payments are worth less.", false)
	if got := w.app.TeachInvite(w.ctx, w.user, card); got != "new" {
		t.Errorf("a new card invites %q", got)
	}
	for _, step := range []struct {
		verdict srs.Verdict
		want    string
	}{{srs.Missed, "missed"}, {srs.Right, ""}} {
		w.model.verdict = step.verdict
		if _, err := w.app.Study(w.ctx, w.user); err != nil {
			t.Fatal(err)
		}
		if _, err := w.app.Answer(w.ctx, w.user, card.ID, "an answer", "typed"); err != nil {
			t.Fatal(err)
		}
		if err := w.app.Next(w.ctx, w.user, false); err != nil {
			t.Fatal(err)
		}
		now, _ := w.us.Item(w.ctx, card.ID)
		if got := w.app.TeachInvite(w.ctx, w.user, now); got != step.want {
			t.Errorf("after %s the card invites %q, want %q", step.verdict, got, step.want)
		}
		w.advance(72 * 60 * 60 * 1e9)
	}
	exact := w.card(t, "Mottos", "Recite the line", "Know thyself", true)
	if got := w.app.TeachInvite(w.ctx, w.user, exact); got != "" {
		t.Errorf("an exact card invites %q", got)
	}
}

func TestDiagnosticPlanIsOneNewCardPerQueuedConcept(t *testing.T) {
	w := newTeachWorld(t)
	topic, err := w.us.CreateIdea(w.ctx, 0, "Tides", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	add := func(concept int64, prompt string, exact bool) int64 {
		id, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: concept, Prompt: prompt, Answer: "answer to " + prompt, Exact: exact}, w.now())
		if err != nil {
			t.Fatal(err)
		}
		w.advance(1e9)
		return id
	}
	var concepts, firsts []int64
	for i := 0; i < 7; i++ {
		concept, err := w.us.CreateIdea(w.ctx, topic, fmt.Sprintf("Concept %d", i), "", "", w.now())
		if err != nil {
			t.Fatal(err)
		}
		concepts = append(concepts, concept)
		if i == 1 {
			add(concept, "Recite line one", true) // an exact text is never diagnosed
		}
		firsts = append(firsts, add(concept, fmt.Sprintf("question %d", i), false))
		add(concept, fmt.Sprintf("second question %d", i), false)
	}
	// Concept 2 has been studied already: it is Learning, not Queued.
	w.model.verdict = srs.Right
	if sess, err := w.app.StudyIdea(w.ctx, w.user, concepts[2]); err != nil || sess == nil {
		t.Fatalf("study one concept: %+v %v", sess, err)
	}
	if _, err := w.app.Answer(w.ctx, w.user, firsts[2], "an answer", "typed"); err != nil {
		t.Fatal(err)
	}
	if err := w.app.Next(w.ctx, w.user, false); err != nil {
		t.Fatal(err)
	}

	sess, err := w.app.StudyDiagnostic(w.ctx, w.user, topic)
	if err != nil || !sess.Diagnostic() || sess.Scope != topic || sess.Phase() != store.PhaseAsking {
		t.Fatalf("diagnostic = %+v %v", sess, err)
	}
	want := []int64{firsts[0], firsts[1], firsts[3], firsts[4], firsts[5]}
	if len(sess.Entries) != app.DiagnosticMax {
		t.Fatalf("diagnostic asks %d questions, want %d", len(sess.Entries), app.DiagnosticMax)
	}
	for i, e := range sess.Entries {
		if e.Item.ID != want[i] {
			t.Errorf("question %d is card %d (%q), want %d", i+1, e.Item.ID, e.Item.Prompt, want[i])
		}
	}
	// Asking again goes on with the same diagnostic, as does plain Study.
	if again, err := w.app.StudyDiagnostic(w.ctx, w.user, topic); err != nil || again.ID != sess.ID {
		t.Errorf("a second ask replaced the diagnostic: %+v %v", again, err)
	}
	if on, err := w.app.Study(w.ctx, w.user); err != nil || on.ID != sess.ID || !on.Diagnostic() {
		t.Errorf("Study did not go on with the diagnostic: %+v %v", on, err)
	}
	// Its answers are ordinary graded reviews.
	out, err := w.app.Answer(w.ctx, w.user, want[0], "an answer", "typed")
	if err != nil {
		t.Fatal(err)
	}
	if history, _ := w.us.History(w.ctx, want[0]); len(history) != 1 || history[0].Practice || history[0].Verdict != srs.Right {
		t.Errorf("diagnostic answer = %+v (%+v)", history, out)
	}

	// Too few Queued Concepts: no diagnostic, and the open session stays.
	small, _ := w.us.CreateIdea(w.ctx, 0, "Knots", "", "", w.now())
	for i := 0; i < 2; i++ {
		concept, _ := w.us.CreateIdea(w.ctx, small, fmt.Sprintf("Knot %d", i), "", "", w.now())
		add(concept, fmt.Sprintf("knot %d", i), false)
	}
	if none, err := w.app.StudyDiagnostic(w.ctx, w.user, small); err != nil || none != nil {
		t.Errorf("a two-Concept Topic got a diagnostic: %+v %v", none, err)
	}
	if open, _ := w.us.ActiveSession(w.ctx); open == nil || open.ID != sess.ID {
		t.Errorf("a refused diagnostic disturbed the open session")
	}
	stranger, _ := w.st.CreateUser(w.ctx, "stranger@example.com", "stranger", "UTC", w.now())
	if _, err := w.app.StudyDiagnostic(w.ctx, stranger, topic); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("another learner's diagnostic: %v", err)
	}
}
