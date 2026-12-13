package store

import (
	"strings"
	"testing"
	"time"
)

// [FIT-1] Only one step jumps the backlog. The normal pin class still wins,
// and a bridge that fits on the ordinary page must not appear twice.
func TestStory_FIT1_AcceptedStepSurvivesTheCandidateLimit(t *testing.T) {
	ctx := t.Context()
	s, us, now, idea, parent := slice75World(t)
	_, err := s.db.Exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<220)
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at)
		SELECT ?,?,'Backlog '||n,'A',n,n FROM seq`, us.uid, idea)
	if err != nil {
		t.Fatal(err)
	}
	other, err := us.CreateIdea(ctx, 0, "My priority", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	pin, err := us.AddItem(ctx, NewItem{IdeaID: other, Prompt: "Pinned", Answer: "A"}, now)
	if err != nil {
		t.Fatal(err)
	}
	pinned := true
	if err := us.ChangeIdeaConnections(ctx, other, IdeaConnections{Pinned: &pinned}, now); err != nil {
		t.Fatal(err)
	}
	accepted, err := us.AcceptBridges(ctx, parent, "fit", twoBridges, now)
	if err != nil {
		t.Fatal(err)
	}
	first, second := accepted.Bridges[0], accepted.Bridges[1]
	before := now.Add(time.Hour)
	candidates := func(scope int64, limit, count int) []StudyCandidate {
		t.Helper()
		_, fresh, err := us.StudyCandidates(ctx, before, scope, 1, limit)
		if err != nil || len(fresh) != count {
			t.Fatalf("scope=%d limit=%d got %d cards, want %d (%v)", scope, limit, len(fresh), count, err)
		}
		seen := map[int64]bool{}
		for _, c := range fresh {
			if seen[c.ID] || c.ID == parent {
				t.Fatalf("duplicate or held card %d", c.ID)
			}
			seen[c.ID] = true
		}
		return fresh
	}
	if candidates(0, 1, 1)[0].ID != pin {
		t.Fatal("a bridge displaced an explicit pin")
	}
	page := candidates(0, 200, 200)
	if page[0].ID != pin || page[1].ID != first || page[2].Prompt != "Backlog 1" || page[199].Prompt != "Backlog 198" {
		t.Fatal("expected pin, one bridge and the oldest 198 other cards")
	}
	if candidates(other, 200, 1)[0].ID != pin || candidates(idea, 240, 222)[0].ID != first {
		t.Fatal("step ignored the focused scope")
	}
	if err := us.SnoozeItem(ctx, first, now.Add(24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if candidates(0, 2, 2)[1].ID != second {
		t.Fatal("a snoozed bridge blocked the next eligible step")
	}
	if err := us.SetTopicPaused(ctx, idea, true, now); err != nil {
		t.Fatal(err)
	}
	if candidates(0, 200, 1)[0].ID != pin {
		t.Fatal("an interleaved session included a paused topic")
	}
	if err := us.SetTopicPaused(ctx, idea, false, now); err != nil {
		t.Fatal(err)
	}
	if err := us.ChangeIdeaConnections(ctx, idea, IdeaConnections{Pinned: &pinned}, now); err != nil {
		t.Fatal(err)
	}
	if candidates(0, 1, 1)[0].ID != second {
		t.Fatal("a pinned bridge was lost in the pinned backlog")
	}
	if _, err := us.ReleaseHold(ctx, parent, now); err != nil {
		t.Fatal(err)
	}
	if candidates(0, 1, 1)[0].Prompt != "Backlog 1" {
		t.Fatal("a released bridge still took priority")
	}
	plan := strings.Join(explainStudy(t, s.db, perfQuery{"step", studyBridgeFreshSQL, []any{us.uid, before.Unix(), 0, 1}}), "\n")
	if !strings.Contains(plan, "item_bridges_active") || !strings.Contains(plan, "SEARCH t USING INTEGER PRIMARY KEY") || strings.Contains(plan, "SCAN ") {
		t.Fatalf("step lookup must start with active holds and seek individual cards: %s", plan)
	}
}

// [FIT-1] A moved step remains in its own deck. It has priority only
// while the learner who accepted it still has the parent in the library.
func TestStory_FIT1_PriorityNeedsALivePrivateHold(t *testing.T) {
	ctx := t.Context()
	s, us, now, idea, parent := slice75World(t)
	other, err := s.CreateUser(ctx, "other@local", "other", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	deck, err := us.CreateIdea(ctx, 0, "Moved", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	older, err := us.AddItem(ctx, NewItem{IdeaID: deck, Prompt: "Older", Answer: "A"}, now.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	accepted, err := us.AcceptBridges(ctx, parent, "fit", twoBridges, now)
	if err != nil {
		t.Fatal(err)
	}
	step := accepted.Bridges[0]
	if _, err := us.EditItemIdea(ctx, step, "Step", "A", "Moved", now); err != nil {
		t.Fatal(err)
	}
	before := now.Add(time.Hour)
	if _, fresh, err := s.For(other.ID).StudyCandidates(ctx, before, 0, 1, 200); err != nil || len(fresh) != 0 {
		t.Fatalf("other learner got %d cards (%v)", len(fresh), err)
	}
	check := func(want int64) {
		t.Helper()
		_, fresh, err := us.StudyCandidates(ctx, before, deck, 1, 2)
		if err != nil || len(fresh) != 2 || fresh[0].ID != want {
			t.Fatalf("want %d first, got %+v (%v)", want, fresh, err)
		}
	}
	check(step)
	if err := us.RemoveIdea(ctx, idea, now); err != nil {
		t.Fatal(err)
	}
	check(older)
	if err := us.RestoreIdea(ctx, idea); err != nil {
		t.Fatal(err)
	}
	check(step)
}
