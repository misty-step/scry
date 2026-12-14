package store

import (
	"errors"
	"testing"
	"time"

	"scry/internal/srs"
)

func TestStory_PLAN2_StaleEditsAndReplacement(t *testing.T) {
	s, u, now, idea, id := slice75World(t)
	ctx := t.Context()
	propose := func(id int64, kind string) Proposal {
		t.Helper()
		c, e := u.PlanCard(ctx, id, now)
		if e != nil {
			t.Fatal(e)
		}
		p, e := u.Propose(ctx, id, c.Revision, Insight{Kind: kind, Title: "Case", Question: "Another question?", Answer: "New key"}, "Draft", now)
		if e != nil {
			t.Fatal(e)
		}
		return p
	}
	decide := func(p Proposal, action, replace string, want error) {
		t.Helper()
		e := u.Decide(ctx, p.ID, action, replace, "Learner", 0, now)
		if !errors.Is(e, want) {
			t.Fatalf("%s got %v need %v", action, e, want)
		}
	}
	edit := propose(id, "edit")
	if e := s.For(u.uid+1).Decide(ctx, edit.ID, "apply", "", "Learner", 0, now); !errors.Is(e, ErrPlanChanged) {
		t.Fatalf("other owner: %v", e)
	}
	decide(edit, "apply", "", nil)
	decide(edit, "apply", "", nil)
	item, e := u.Item(ctx, id)
	if e != nil || item.Prompt != edit.Question {
		t.Fatalf("edit %v %+v", e, item)
	}
	decide(edit, "undo", "", nil)
	item, e = u.Item(ctx, id)
	if e != nil || item.Prompt != edit.Card.Prompt || item.Answer != edit.Card.Reference {
		t.Fatal("lost original")
	}
	edit = propose(id, "edit")
	decide(edit, "apply", "", nil)
	if e = u.UpdateItem(ctx, id, "Protected", "Manual", false); e != nil {
		t.Fatal(e)
	}
	decide(edit, "undo", "", ErrPlanChanged)
	a := propose(id, "bridge")
	other, e := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "Problem", Answer: "Answer"}, now)
	if e != nil {
		t.Fatal(e)
	}
	b := propose(other, "check")
	decide(a, "apply", "", nil)
	decide(b, "apply", "", ErrPlanChanged)
	decide(b, "apply", a.ID, nil)
	decide(b, "undo", "", nil)
	if _, e = u.CurrentPractice(ctx, a.ID, now); e != nil {
		t.Fatal(e)
	}
	if e = u.UpdateItem(ctx, other, "Revised", "Key", false); e != nil {
		t.Fatal(e)
	}
	decide(b, "apply", a.ID, ErrPlanChanged)
}

func TestStory_PLAN1_ScanAndReprioritize(t *testing.T) {
	_, u, now, idea, id := slice75World(t)
	ctx := t.Context()
	add := func(q string) int64 {
		id, e := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: q, Answer: "key"}, now.AddDate(0, 0, -3))
		if e != nil {
			t.Fatal(e)
		}
		return id
	}
	add("Duplicate?")
	second := add("Duplicate?")
	read := func() PracticePlan {
		t.Helper()
		p, e := u.PracticePlan(ctx, now)
		if e != nil {
			t.Fatal(e)
		}
		return p
	}
	for i := range 2 {
		at := now.Add(-time.Duration(2-i) * 24 * time.Hour)
		_, e := u.RecordReview(ctx, Review{ItemID: id, At: at, Answer: "An attempt", GradedPrompt: "parent q", GradedExpected: "parent a", Verdict: srs.Close}, srs.State{Reps: i + 1, Last: at, Due: now}, false)
		if e != nil {
			t.Fatal(e)
		}
	}
	p := read()
	if p.Cards != 3 || p.Reviews != 3 || p.Reviewed != 1 || len(p.Suggestions) != 2 || p.Suggestions[0].Kind != "retry" {
		t.Fatalf("bad evidence %+v", p)
	}
	stale := p.Suggestions[0]
	if e := u.SetStudyGoal(ctx, StudyGoal{Focus: "quality"}, "Learner"); e != nil {
		t.Fatal(e)
	}
	if e := u.Decide(ctx, stale.ID, "apply", "", "Learner", 0, now); !errors.Is(e, ErrPlanChanged) {
		t.Fatalf("changed goal %v", e)
	}
	p = read()
	d := p.Suggestions[0]
	if d.Kind != "duplicate" || d.Card.ID != second {
		t.Fatalf("order %+v", p)
	}
	for _, action := range []string{"apply", "undo"} {
		if e := u.Decide(ctx, d.ID, action, "", "Learner", 1, now); e != nil {
			t.Fatal(e)
		}
		c, e := u.PlanCard(ctx, second, now)
		if action == "apply" && !errors.Is(e, ErrNotFound) || action == "undo" && (e != nil || c.Snooze != 0) {
			t.Fatalf("%s %v %+v", action, e, c)
		}
	}
	if e := u.UpdateItem(ctx, id, "A new question?", "A new answer.", false); e != nil {
		t.Fatal(e)
	}
	p = read()
	if p.Reviews != 3 || len(p.Suggestions) != 1 || p.Suggestions[0].Kind == "retry" {
		t.Fatalf("stale evidence %+v", p)
	}
}

// [PLAN-2] A practice response is evidence about practice. Its later
// comparison needs a new, independent opportunity on the target wording.
func TestStory_PLAN2_DelayedEvidence(t *testing.T) {
	_, u, now, _, id := slice75World(t)
	ctx := t.Context()
	card, err := u.PlanCard(ctx, id, now)
	if err != nil {
		t.Fatal(err)
	}
	p, err := u.Propose(ctx, id, card.Revision, Insight{Kind: "check", Title: "New example", Question: "A case?", Answer: "A key"}, "Example", now)
	if err != nil {
		t.Fatal(err)
	}
	if err = u.Decide(ctx, p.ID, "apply", "", "Learner", 0, now); err != nil {
		t.Fatal(err)
	}
	if err = u.FinishPractice(ctx, p, PracticeResult{CheckID: p.ID, Question: p.Question, Reply: "My reply", Verdict: "close"}, "Learner", now); err != nil {
		t.Fatal(err)
	}
	for i, judge := range []string{"model", "agent", "model"} {
		at := now.Add([]time.Duration{time.Hour, 26 * time.Hour, 48 * time.Hour}[i])
		_, err = u.RecordReview(ctx, Review{ItemID: id, At: at, Judge: judge, Verdict: srs.Right, Answer: "answer", GradedPrompt: card.Prompt, GradedExpected: card.Reference}, srs.State{Last: at, Due: at.Add(3 * time.Hour)}, false)
		if err != nil {
			t.Fatal(err)
		}
		plan, err := u.PracticePlan(ctx, at)
		if err != nil || len(plan.Recent) != 1 {
			t.Fatalf("history %v %v", plan.Recent, err)
		}
		last := plan.Recent[0]
		if last.Result != "close" || i < 2 && last.Later != "" || i == 2 && last.Later != "right" {
			t.Fatalf("wrong later result %+v", last)
		}
	}
	signals, err := u.CardSignals(ctx, id)
	if err != nil || signals.Practice != 1 || signals.Events < 5 {
		t.Fatalf("history %+v %v", signals, err)
	}
	latest, err := u.PlanCard(ctx, id, now)
	if err != nil || latest.Correct != 2 {
		t.Fatalf("agent result credited %+v %v", latest, err)
	}
}

func TestStory_PLAN1_InterruptedWorkCannotSpendAgain(t *testing.T) {
	s, u, now, _, _ := slice75World(t)
	ctx := t.Context()
	if err := u.ScheduleAnalysis(ctx, 0, 0, 10, 3, "Learner", now); err != nil {
		t.Fatal(err)
	}
	job, err := s.ClaimAnalysis(ctx, now)
	if err != nil || len(job.Cards) != 1 || job.Remaining != 2 {
		t.Fatalf("first job %+v %v", job, err)
	}
	again, err := s.ClaimAnalysis(ctx, now.Add(5*time.Minute))
	if err != nil || again.UID != 0 {
		t.Fatalf("retried unknown result %+v %v", again, err)
	}
	if err = u.FinishAnalysis(ctx, job, job.Cards[0].ID, Insight{Kind: "check"}, false, now); err != nil {
		t.Fatal(err)
	}
	plan, err := u.PracticePlan(ctx, now)
	if err != nil || plan.Goal.State != "interrupted" || plan.Goal.Remaining != 0 || plan.Analyzed != 0 || len(plan.Suggestions) != 0 {
		t.Fatalf("late result %+v %v", plan, err)
	}
}

func TestStory_PLAN1_StalePlanDoesNotHideFreshExercise(t *testing.T) {
	_, u, now, idea, id := slice75World(t)
	ctx := t.Context()
	offer := func() Proposal {
		t.Helper()
		c, err := u.PlanCard(ctx, id, now)
		if err != nil {
			t.Fatal(err)
		}
		p, err := u.Propose(ctx, id, c.Revision, Insight{Kind: "check", Question: "A case?", Answer: "Key"}, "Draft", now)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	for _, change := range []string{"pin", "snooze"} {
		old := offer()
		if err := u.Decide(ctx, old.ID, "apply", "", "Learner", 0, now); err != nil {
			t.Fatal(err)
		}
		if change == "pin" {
			pin := true
			if err := u.ChangeIdeaConnections(ctx, idea, IdeaConnections{Pinned: &pin}, now); err != nil {
				t.Fatal(err)
			}
		} else {
			now = now.Add(24 * time.Hour)
			if err := u.SnoozeItem(ctx, id, now); err != nil {
				t.Fatal(err)
			}
		}
		fresh := offer()
		plan, err := u.PracticeChoices(ctx, now)
		if err != nil || plan.Planned != nil || len(plan.Suggestions) != 1 || plan.Suggestions[0].ID != fresh.ID {
			t.Fatalf("%s left a stale reservation: %+v, %v", change, plan, err)
		}
	}
}
