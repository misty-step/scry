package store

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// [PIN-1] A learner can reach past the 200-card planning window without
// changing a card's due timestamp, membership or admission rules.
func TestStory_PIN1_PinsOutliveRestartAndBeatTheCandidateWindow(t *testing.T) {
	ctx := t.Context()
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "pins.db")
	open := func() *Store {
		t.Helper()
		s, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	_, err := s.db.Exec(`
		INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1);
		INSERT INTO ideas(user_id,title,created_at) VALUES (1,'Backlog',1),(1,'New favorite',2);
		WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<205)
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at)
			SELECT 1,CASE WHEN n>203 THEN 2 ELSE 1 END,'Q'||n,'A',n,n FROM seq;`)
	if err != nil {
		t.Fatal(err)
	}
	pinned := true
	if err := s.For(1).ChangeIdeaConnections(ctx, 2, IdeaConnections{Pinned: &pinned}, now); err != nil {
		t.Fatal(err)
	}
	if err := s.For(1).SnoozeItem(ctx, 204, now.Add(48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = open()
	defer s.Close()
	us := s.For(1)
	check := func(want int64) {
		t.Helper()
		_, newCards, err := us.StudyCandidates(ctx, now, 0, 1, 200)
		if err != nil || len(newCards) != 200 || newCards[0].ID != want {
			t.Fatalf("expected 200 candidates headed by %d, got %d candidates, err %v", want, len(newCards), err)
		}
		for _, card := range newCards[1:] {
			if card.Pinned || card.IdeaID != 1 {
				t.Fatalf("snoozed or duplicate candidate: %+v", card)
			}
		}
	}
	check(205)
	if err := us.SetTopicPaused(ctx, 2, true, now); err != nil {
		t.Fatal(err)
	}
	check(1)
	if err := us.SetTopicPaused(ctx, 2, false, now); err != nil {
		t.Fatal(err)
	}
	check(205)
	plan := strings.Join(explainStudy(t, s.db, perfQuery{"pinned", studyPinnedFreshSQL, []any{1, now.Unix(), 0, 200}}), "\n")
	if !strings.Contains(plan, "ideas_study_pinned") || !strings.Contains(plan, "items_concept_ready") || strings.Contains(plan, "SCAN ") {
		t.Fatalf("pin lookup scanned the library: %s", plan)
	}
}
