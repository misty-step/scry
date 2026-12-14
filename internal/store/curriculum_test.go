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
