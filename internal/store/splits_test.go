package store

import (
	"errors"
	"testing"
	"time"

	"scry/internal/repair"
)

var authorPair = repair.Split{
	First:  repair.Card{Question: "Who wrote Middlemarch?", Answer: "George Eliot."},
	Second: repair.Card{Question: "In which century was Middlemarch published?", Answer: "The nineteenth century."},
	Reason: "Knowing one need not imply the other.",
}
var bookCard = repair.Card{Question: "Who wrote Middlemarch, and in which century was it published?", Answer: "George Eliot. The nineteenth century."}

func TestStory_SPLIT2_OneTransaction(t *testing.T) {
	s, u, now, idea, id := slice75World(t)
	ctx := t.Context()
	if err := u.UpdateItem(ctx, id, bookCard.Question, bookCard.Answer, false); err != nil {
		t.Fatal(err)
	}
	before, _ := u.Item(ctx, id)
	history, _ := u.History(ctx, id)
	if len(history) == 0 {
		t.Fatal("expected review history")
	}
	c, _ := u.PlanCard(ctx, id, now)
	proposal, err := u.ProposeSplit(ctx, id, c.Revision, authorPair, "agent:editor", now)
	if err != nil {
		t.Fatal(err)
	}
	decide := func(action string) error { return u.DecideSplit(ctx, proposal, action, "Learner", now) }
	if err = s.For(u.uid+1).DecideSplit(ctx, proposal, "apply", "Learner", now); !errors.Is(err, ErrNotFound) {
		t.Fatal("cross-owner edit", err)
	}
	if _, err = u.ProposeSplit(ctx, id, c.Revision, authorPair, "second", now); !errors.Is(err, ErrPlanChanged) {
		t.Fatal("duplicate", err)
	}
	// The child insert precedes the update. A failed update must leave neither change.
	if _, err = s.db.Exec(`CREATE TRIGGER fail_edit BEFORE UPDATE OF prompt ON items BEGIN SELECT RAISE(ABORT,'fail'); END`); err != nil {
		t.Fatal(err)
	}
	if err = decide("apply"); err == nil {
		t.Fatal("expected rollback")
	}
	if _, err = s.db.Exec("DROP TRIGGER fail_edit"); err != nil {
		t.Fatal(err)
	}
	checkCount := func(want int) {
		var n int
		if err := s.db.QueryRow("SELECT count(*) FROM items WHERE user_id=? AND deleted_at=0", u.uid).Scan(&n); err != nil || n != want {
			t.Fatalf("cards=%d: %v", n, err)
		}
	}
	checkCount(1)
	for range 2 {
		if err = decide("apply"); err != nil {
			t.Fatal(err)
		}
	}
	checkCount(2)
	list, err := u.Splits(ctx, id, 0)
	if err != nil || len(list) != 1 || list[0].State != "applied" || list[0].Source != "agent:editor" {
		t.Fatal(list, err)
	}
	child, err := u.Item(ctx, list[0].Child)
	if err != nil || child.IdeaID != idea || child.Sched.Reps != 0 || child.Sched.Stability != 0 || child.Answer != authorPair.Second.Answer {
		t.Fatal(child, err)
	}
	current, _ := u.Item(ctx, id)
	if current.Sched != before.Sched || current.Prompt != authorPair.First.Question {
		t.Fatal("schedule or question")
	}
	for range 2 {
		if err = decide("undo"); err != nil {
			t.Fatal(err)
		}
	}
	checkCount(1)
	after, _ := u.Item(ctx, id)
	if after.Prompt != before.Prompt || after.Answer != before.Answer || after.Sched != before.Sched {
		t.Fatal(after)
	}
	h, _ := u.History(ctx, id)
	if len(h) != len(history) || h[0].ID != history[0].ID {
		t.Fatal("rewrote history")
	}
}
func TestStory_SPLIT1_LimitedConsent(t *testing.T) {
	s, u, now, idea, _ := slice75World(t)
	ctx := t.Context()
	id, err := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: bookCard.Question, Answer: bookCard.Answer}, now)
	if err != nil {
		t.Fatal(err)
	}
	grant := SplitSettings{Remaining: 10, Automatic: true, Ceiling: 3000}
	if err = u.ConfigureSplits(ctx, grant, now); err != nil {
		t.Fatal(err)
	}
	req := SplitRequest{ItemID: id, Revision: bookCard.Revision(), Ceiling: 3000, Generation: 1}
	report := func(want bool) {
		f, err := u.AddFeedback(ctx, Feedback{Note: "flag", Split: &req}, now, false)
		if err != nil || f.Checking != want {
			t.Fatal(f, err)
		}
	}
	req.Revision = "old"
	report(false)
	req.Revision = bookCard.Revision()
	report(true)
	report(false)
	settings, _ := u.SplitSettings(ctx)
	if settings.Remaining != 9 {
		t.Fatal(settings)
	}
	job, err := s.ClaimSplit(ctx, now)
	if err != nil || job.ItemID != id {
		t.Fatal(job, err)
	}
	if other, _ := s.ClaimSplit(ctx, now); other.ID != 0 {
		t.Fatal("double bill")
	}
	settings.Remaining = 0
	if err = u.ConfigureSplits(ctx, settings, now); err != nil {
		t.Fatal(err)
	}
	if err = u.FinishSplit(ctx, job, authorPair, "safe", now); err != nil {
		t.Fatal(err)
	}
	original, _ := u.Item(ctx, id)
	if original.Prompt != bookCard.Question {
		t.Fatal("cancelled work applied")
	}
	report(false)
	grant.Generation = 2
	if err = u.ConfigureSplits(ctx, grant, now); err != nil {
		t.Fatal(err)
	}
	req.Generation = 3
	report(true)
	job, err = s.ClaimSplit(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	if err = u.FinishSplit(ctx, job, authorPair, "safe", now); err != nil {
		t.Fatal(err)
	}
	list, _ := u.Splits(ctx, id, 0)
	if len(list) != 2 || list[0].State != "applied" || list[0].Actor != "Scry" {
		t.Fatal(list)
	}
	events, err := u.Interactions(ctx, 0, id, 100)
	if err != nil || len(events) == 0 || events[len(events)-1].Actor != "Scry" {
		t.Fatal("incorrect edit attribution", events, err)
	}
	if err = u.UpdateItem(ctx, list[0].Child, "A newer question", "edited", false); err != nil {
		t.Fatal(err)
	}
	if err = u.DecideSplit(ctx, job.ID, "undo", "Learner", now); !errors.Is(err, ErrPlanChanged) {
		t.Fatal("stale undo", err)
	}
}

func TestStory_SPLIT2_StaleAndDuplicate(t *testing.T) {
	_, u, now, idea, id := slice75World(t)
	ctx := t.Context()
	c, _ := u.PlanCard(ctx, id, now)
	proposal, err := u.ProposeSplit(ctx, id, c.Revision, authorPair, "agent:editor", now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: authorPair.Second.Question, Answer: authorPair.Second.Answer}, now); err != nil {
		t.Fatal(err)
	}
	apply := func() {
		if e := u.DecideSplit(ctx, proposal, "apply", "Learner", now); !errors.Is(e, ErrPlanChanged) {
			t.Fatal("unsafe change", e)
		}
	}
	apply()
	if err = u.UpdateItem(ctx, id, c.Prompt, c.Reference, true); err != nil {
		t.Fatal(err)
	}
	apply()
	if err = u.UpdateItem(ctx, id, c.Prompt, c.Reference, false); err != nil {
		t.Fatal(err)
	}
	apply()
	if rows, _ := u.Splits(ctx, id, 0); rows[0].State != "superseded" {
		t.Fatal(rows)
	}
}

func TestStory_SPLIT1_InterruptedWork(t *testing.T) {
	s, u, now, _, id := slice75World(t)
	ctx := t.Context()
	c, _ := u.PlanCard(ctx, id, now)
	req := SplitRequest{ItemID: id, Revision: repair.Card{Question: c.Prompt, Answer: c.Reference}.Revision(), Ceiling: 5000}
	if _, err := u.AddFeedback(ctx, Feedback{Note: "flag", Split: &req}, now, false); err != nil {
		t.Fatal(err)
	}
	job, err := s.ClaimSplit(ctx, now)
	if err != nil || job.State != "checking" {
		t.Fatal(err, job)
	}
	if j, e := s.ClaimSplit(ctx, now.Add(4*time.Minute)); e != nil || j.ID != 0 {
		t.Fatal("reissued uncertain charge", j, e)
	}
	if rows, _ := u.Splits(ctx, id, 0); rows[0].State != "failed" {
		t.Fatal(rows)
	}
}
