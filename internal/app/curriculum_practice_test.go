package app_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

type practiceJudge struct {
	*scriptedModel
	before func(ai.JudgeInput)
}

func (m practiceJudge) Judge(ctx context.Context, in ai.JudgeInput) (ai.Judgment, ai.Usage, error) {
	m.before(in)
	return m.scriptedModel.Judge(ctx, in)
}

func TestStory_PLAN1_AnswerLibraryExerciseInStudy(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "study.db"))
	defer w.st.Close()
	id := w.addItems(t, false)[0]
	card, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		at := w.now().Add(time.Duration(i-2) * 24 * time.Hour)
		_, err := w.us.RecordReview(w.ctx, store.Review{ItemID: id, At: at, Verdict: srs.Close, Answer: "Almost", GradedPrompt: card.Prompt, GradedExpected: card.Answer}, srs.State{Reps: i + 1, Last: at, Due: w.now().Add(24 * time.Hour)}, false)
		if err != nil {
			t.Fatal(err)
		}
	}
	before, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	plan, err := w.us.PracticeChoices(w.ctx, w.now())
	if err != nil || len(plan.Suggestions) != 1 || plan.Suggestions[0].Kind != "retry" || plan.Planned != nil || len(plan.Recent) != 0 || plan.Cards != 0 || plan.Reviews != 0 {
		t.Fatalf("plan %+v: %v", plan, err)
	}
	p := plan.Suggestions[0]
	w.app.Model = practiceJudge{w.model, func(in ai.JudgeInput) {
		if in.Question != card.Prompt || in.Expected != card.Answer || in.Answer != "My answer" {
			t.Fatalf("judged a different exercise: %+v", in)
		}
	}}
	answer := func(reply string) (app.LessonCheck, error) {
		return w.app.AnswerPractice(w.ctx, w.user, p.ID, plan.Goal.Revision, reply, "Learner")
	}
	w.model.fail = true
	if _, err = answer("My answer"); !errors.Is(err, app.ErrJudgeUnavailable) {
		t.Fatalf("judge failure: %v", err)
	}
	plan, err = w.us.PracticePlan(w.ctx, w.now())
	if err != nil || len(plan.Recent) != 0 || plan.Planned != nil || len(plan.Suggestions) != 1 {
		t.Fatalf("failed judgment consumed the exercise: %+v %v", plan, err)
	}
	w.model.fail = false
	for range 2 {
		out, err := answer(" My answer ")
		if err != nil || out.Question != card.Prompt || out.Result == nil || out.Result.Reference != card.Answer || out.Result.Verdict != srs.Right {
			t.Fatalf("check %+v: %v", out, err)
		}
	}
	if _, err = answer("Other reply"); !errors.Is(err, app.ErrCheckExpired) || w.model.calls != 2 {
		t.Fatalf("replay: %v, calls %d", err, w.model.calls)
	}
	after, err := w.us.Item(w.ctx, id)
	if err != nil || before.Sched != after.Sched {
		t.Fatalf("changed schedule %+v: %v", after.Sched, err)
	}
	plan, err = w.us.PracticePlan(w.ctx, w.now())
	if err != nil || len(plan.Recent) != 1 || plan.Recent[0].State != "practiced" || plan.Recent[0].Result != "right" || plan.Reviews != 2 || plan.Planned != nil || len(plan.Suggestions) != 0 {
		t.Fatalf("practice evidence %+v: %v", plan, err)
	}
}

func TestStory_PLAN2_AnswerOnlyCurrentExercises(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "practice.db"))
	defer w.st.Close()
	ids := w.addItems(t, false, false, false)
	offer := func(index int, kind string) store.Proposal {
		t.Helper()
		card, err := w.us.PlanCard(w.ctx, ids[index], w.now())
		if err != nil {
			t.Fatal(err)
		}
		p, err := w.us.Propose(w.ctx, card.ID, card.Revision, store.Insight{Kind: kind, Question: "Case?", Answer: "Key", Lesson: "Lesson", Followup: "Next idea"}, "Draft", w.now())
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	answer := func(p store.Proposal, revision int64, want error) {
		t.Helper()
		check, err := w.app.AnswerPractice(w.ctx, w.user, p.ID, revision, "My answer", "Learner")
		if !errors.Is(err, want) {
			t.Fatalf("%s got %v want %v", p.Kind, err, want)
		}
		if err == nil && (check.Question != p.Question || check.Result == nil || check.Result.Reference != p.Answer || check.Result.Lesson != p.Lesson || check.Result.Followup != p.Followup) {
			t.Fatalf("check %+v", check)
		}
	}
	planned, direct := offer(0, "bridge"), offer(1, "advance")
	if err := w.us.Decide(w.ctx, planned.ID, "apply", "", "Learner", 0, w.now()); err != nil {
		t.Fatal(err)
	}
	answer(offer(0, "check"), 0, store.ErrPlanChanged) // hidden by the same card's saved exercise
	answer(offer(2, "edit"), 0, store.ErrPlanChanged)
	answer(offer(2, "duplicate"), 0, store.ErrPlanChanged)
	answer(direct, 4, store.ErrPlanChanged)
	if _, err := w.st.For(w.user.ID+1).PracticeExercise(w.ctx, direct.ID, 0, w.now()); !errors.Is(err, store.ErrPlanChanged) || w.model.calls != 0 {
		t.Fatalf("invalid offer: %v, calls %d", err, w.model.calls)
	}
	answer(direct, 0, nil)
	plan, err := w.us.PracticePlan(w.ctx, w.now())
	if err != nil || plan.Planned == nil || plan.Planned.ID != planned.ID {
		t.Fatalf("displaced saved exercise: %+v, %v", plan, err)
	}
	answer(planned, 0, nil)
	stale := offer(2, "prerequisite")
	w.app.Model = practiceJudge{w.model, func(ai.JudgeInput) {
		if err := w.us.SetStudyGoal(w.ctx, store.StudyGoal{Focus: "apply"}, "Learner"); err != nil {
			t.Fatal(err)
		}
	}}
	answer(stale, 0, store.ErrPlanChanged)
	w.app.Model = practiceJudge{w.model, func(ai.JudgeInput) {
		if err := w.us.Decide(w.ctx, stale.ID, "skip", "", "Learner", 1, w.now()); err != nil {
			t.Fatal(err)
		}
	}}
	answer(stale, 1, store.ErrPlanChanged)
	plan, err = w.us.PracticePlan(w.ctx, w.now())
	if err != nil || plan.Planned != nil || len(plan.Recent) != 3 || plan.Recent[0].State != "skipped" || plan.Recent[0].Result != "" || plan.Reviews != 0 {
		t.Fatalf("stale practice committed %+v, %v", plan, err)
	}
}

func TestStory_PLAN2_ConcurrentPracticeUsesOneJudgment(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "overlap.db"))
	defer w.st.Close()
	card, err := w.us.PlanCard(w.ctx, w.addItems(t, false)[0], w.now())
	if err != nil {
		t.Fatal(err)
	}
	p, err := w.us.Propose(w.ctx, card.ID, card.Revision, store.Insight{Kind: "check", Question: "Case?", Answer: "Key"}, "Draft", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if err = w.us.Decide(w.ctx, p.ID, "apply", "", "Learner", 0, w.now()); err != nil {
		t.Fatal(err)
	}
	gate, arrived := make(chan struct{}), make(chan struct{}, 4)
	w.model.gate, w.model.arrived = gate, arrived
	first := make(chan error, 1)
	go func() {
		_, err := w.app.AnswerPractice(w.ctx, w.user, p.ID, 0, "Same", "Learner")
		first <- err
	}()
	select {
	case <-arrived:
	case err := <-first:
		t.Fatalf("first submission never reached the judge: %v", err)
	}
	// A canceled legacy request must leave the first judgment in flight.
	ctx, cancel := context.WithTimeout(w.ctx, 100*time.Millisecond)
	_, canceled := w.app.PlanCheck(ctx, w.user, p.ID, p.ID, "Retry", "Agent")
	cancel()
	replay, conflict := make(chan error, 1), make(chan error, 1)
	go func() {
		_, err := w.app.PlanCheck(w.ctx, w.user, p.ID, p.ID, "Same", "Agent")
		replay <- err
	}()
	go func() {
		_, err := w.app.AnswerPractice(w.ctx, w.user, p.ID, 0, "Different", "Learner")
		conflict <- err
	}()
	close(gate)
	firstErr, replayErr, conflictErr := <-first, <-replay, <-conflict
	if !errors.Is(canceled, context.DeadlineExceeded) || firstErr != nil || replayErr != nil || !errors.Is(conflictErr, app.ErrCheckExpired) || w.model.calls != 1 {
		t.Fatalf("cancel=%v first=%v replay=%v conflict=%v calls=%d", canceled, firstErr, replayErr, conflictErr, w.model.calls)
	}
}
