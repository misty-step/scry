package store

import (
	"errors"
	"testing"
	"time"
)

// [FOCUS-1] Changing only a goal changes what gets introduced, even when
// the named deck has no cards in the ordinary 200-card window.
func TestStory_FOCUS1_StudySteersWithinEligibility(t *testing.T) {
	s, u, now, backlog, _ := slice75World(t)
	ctx := t.Context()
	if _, err := s.db.Exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<220)
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at)
		SELECT ?,?,'Older '||n,'A',n,n FROM seq`, u.uid, backlog); err != nil {
		t.Fatal(err)
	}
	add := func(title, child string) (int64, int64) {
		t.Helper()
		deck, err := u.CreateIdea(ctx, 0, title, "", "", now)
		if err != nil {
			t.Fatal(err)
		}
		id, err := u.CreateIdea(ctx, deck, child, "", "", now)
		if err != nil {
			t.Fatal(err)
		}
		card, err := u.AddItem(ctx, NewItem{IdeaID: id, Prompt: "Question", Answer: "Answer"}, now)
		if err != nil {
			t.Fatal(err)
		}
		return deck, card
	}
	nato, a := add("NATO phonetic alphabet", "Letters A–I")
	kitchen, b := add("Kitchen numbers", "Spoons and cups")
	goal := func(rev int64, text string) {
		t.Helper()
		if err := u.SetStudyGoal(ctx, StudyGoal{Focus: "balanced", Goal: text, Revision: rev}, "Learner"); err != nil {
			t.Fatal(err)
		}
	}
	first := func(scope int64) StudyCandidate {
		t.Helper()
		_, cards, err := u.StudyCandidates(ctx, now.Add(time.Hour), scope, 1, 2)
		if err != nil || len(cards) == 0 || len(cards) > 2 || (len(cards) == 2 && cards[0].ID == cards[1].ID) {
			t.Fatalf("page %v %v", cards, err)
		}
		return cards[0]
	}
	goal(0, "Use the NATO phonetic alphabet reliably.")
	if c := first(0); c.ID != a || c.GoalPriority == 0 {
		t.Fatalf("first goal %v", c)
	}
	goal(1, "Fix gaps in kitchen numbers")
	if c := first(0); c.ID != b || c.GoalPriority == 0 {
		t.Fatalf("second goal %v", c)
	}
	if c := first(nato); c.ID != a {
		t.Fatalf("scope lost %v", c)
	}
	if err := u.SetTopicPaused(ctx, kitchen, true, now); err != nil {
		t.Fatal(err)
	}
	if c := first(0); c.IdeaID != backlog {
		t.Fatalf("pause lost %v", c)
	}
	if err := u.SetTopicPaused(ctx, kitchen, false, now); err != nil {
		t.Fatal(err)
	}
	pinned := true
	if err := u.ChangeIdeaConnections(ctx, backlog, IdeaConnections{Pinned: &pinned}, now); err != nil {
		t.Fatal(err)
	}
	if c := first(0); c.IdeaID != backlog || !c.Pinned {
		t.Fatalf("pin lost %v", c)
	}
}

func TestStory_FOCUS1_TeachingIsPrivateEvidenceNotAReview(t *testing.T) {
	s, u, now, _, id := slice75World(t)
	ctx := t.Context()
	card, err := u.PlanCard(ctx, id, now)
	if err != nil {
		t.Fatal(err)
	}
	p, err := u.Propose(ctx, id, card.Revision, Insight{Kind: "check", Title: "Another case", Question: "A case?", Answer: "A key"}, "Draft", now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.For(u.uid+1).TeachPractice(ctx, p.ID, 0, now); !errors.Is(err, ErrPlanChanged) {
		t.Fatalf("other owner %v", err)
	}
	if _, err = u.TeachPractice(ctx, p.ID, 1, now); !errors.Is(err, ErrPlanChanged) {
		t.Fatalf("stale %v", err)
	}
	for range 2 {
		if _, err = u.TeachPractice(ctx, p.ID, 0, now); err != nil {
			t.Fatal(err)
		}
	}
	if plan, err := u.PracticePlan(ctx, now); err != nil || len(plan.Recent) != 0 || plan.Planned != nil {
		t.Fatalf("help changed plan %v %+v", err, plan)
	}
	if err = u.FinishExercise(ctx, 0, PracticeResult{CheckID: p.ID, Question: p.Question, Reply: "A key", Verdict: "right"}, "Learner", now); err != nil {
		t.Fatal(err)
	}
	if result, err := u.PracticeResult(ctx, p.ID); err != nil || !result.Assisted {
		t.Fatalf("result %v %+v", err, result)
	}
	if plan, err := u.PracticePlan(ctx, now); err != nil || len(plan.Recent) != 1 || !plan.Recent[0].Assisted {
		t.Fatalf("history %v %+v", err, plan)
	}
	if signals, err := u.CardSignals(ctx, id); err != nil || signals.Help != 1 || signals.PracticeRight != 0 || signals.Practice != 0 {
		t.Fatalf("signals %v %+v", err, signals)
	}
	if _, err = u.TeachPractice(ctx, p.ID, 0, now); !errors.Is(err, ErrPlanChanged) {
		t.Fatalf("answered %v", err)
	}
	if after, err := u.PlanCard(ctx, id, now); err != nil || after.Due != card.Due || after.Attempts != card.Attempts {
		t.Fatalf("review changed %v %+v", err, after)
	}
	second, err := u.Propose(ctx, id, card.Revision, Insight{Kind: "check", Title: "Second case", Question: "A second case?", Answer: "Another key"}, "Draft", now)
	if err != nil {
		t.Fatal(err)
	}
	if err = u.FinishExercise(ctx, 0, PracticeResult{CheckID: second.ID, Question: second.Question, Reply: "Another key", Verdict: "right", Assisted: true}, "Learner", now); err != nil {
		t.Fatal(err)
	}
	if signals, err := u.CardSignals(ctx, id); err != nil || signals.Help != 1 || signals.PracticeRight != 1 || signals.Practice != 1 {
		t.Fatalf("independent signals %v %+v", err, signals)
	}
}
