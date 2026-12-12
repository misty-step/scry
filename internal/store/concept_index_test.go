package store

import (
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
)

func TestConceptIndexMigratesAndTracksChanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	db, err := sql.Open("sqlite", dsn(path, true))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(schema + "; " + learnRunsSchema + `; PRAGMA user_version=1;
		INSERT INTO users(email,auth_subject,created_at) VALUES('u@local','u',1);
		INSERT INTO ideas(user_id,title,created_at) VALUES(1,'First',1),(1,'Second',1);
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,last_review,stability,difficulty,reps)
		  VALUES(1,1,'Q','A',1,1,1,60,5,1),(1,2,'Q2','A2',1,1,0,0,0,0);
		INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason,practice)
		  VALUES(1,1,2,'A','missed','graded',0),(1,1,3,'A','right','practice',1);
		INSERT INTO learn_runs(user_id,item_id,level) VALUES(1,2,1);`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	us := s.For(1)
	ctx := t.Context()
	check := func(id int64, level, state int) {
		t.Helper()
		l, st, err := us.ConceptStanding(ctx, id)
		if l != level || st != state || err != nil {
			t.Fatalf("idea %d: got level %d state %d err %v, want %d/%d", id, l, st, err, level, state)
		}
	}
	change := func(statement string) {
		t.Helper()
		if _, err := s.db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	check(1, 2, 2)
	check(2, 1, 2)
	if err := us.SaveLearnRun(ctx, 2, 3, nil, true, time.Now()); err != nil {
		t.Fatal(err)
	}
	check(2, 3, 2)
	change("UPDATE reviews SET practice=0 WHERE at=3")
	check(1, 5, 3)
	change("DELETE FROM reviews WHERE at=3")
	check(1, 2, 2)
	change("DELETE FROM reviews")
	check(1, 5, 3)
	for _, tc := range []struct {
		stability    float64
		level, state int
	}{
		{59.9, 4, 3}, {21, 4, 3}, {20.9, 3, 2}, {7, 3, 2}, {6.9, 2, 2}, {2, 2, 2}, {1.9, 1, 2}, {60, 5, 3},
	} {
		if _, err := s.db.Exec("UPDATE items SET stability=? WHERE id=1", tc.stability); err != nil {
			t.Fatal(err)
		}
		check(1, tc.level, tc.state)
	}
	change("UPDATE items SET idea_id=1 WHERE id=2")
	check(1, 4, 2) // mean 4, but the second card is still Learning
	if _, _, err := us.ConceptStanding(ctx, 2); !errors.Is(err, ErrNotFound) {
		t.Fatalf("empty idea visible: %v", err)
	}
	change("DELETE FROM items WHERE id=2")
	check(1, 5, 3)
	change("DELETE FROM users WHERE id=1")
	var n int
	if err := s.db.QueryRow("SELECT count(*) FROM concept_counts").Scan(&n); err != nil || n != 0 {
		t.Fatalf("account removal left %d rows: %v", n, err)
	}
}

func TestConceptIndexQueryPlan(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "plan.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	q := perfQuery{"concepts", conceptIndexSQL, []any{1, time.Now().Unix(), 2, "", 24, 0, false}}
	plan := strings.Join(explainStudy(t, s.db, q), "\n")
	t.Log(plan)
	for _, want := range []string{"items_concept_ready", "SEARCH c USING PRIMARY KEY"} {
		if !strings.Contains(plan, want) {
			t.Errorf("expected indexed lookup via %s", want)
		}
	}
	for _, forbidden := range []string{"SCAN items", "SCAN t ", "items_reviews_ready", "reviews_study", "learn_runs"} {
		if strings.Contains(plan, forbidden) {
			t.Errorf("unexpected card or history scan: %s", forbidden)
		}
	}
	outline := perfQuery{"outline standings", outlineCountsSQL, []any{1}}
	plan = strings.Join(explainStudy(t, s.db, outline), "\n")
	if !strings.Contains(plan, "SEARCH c USING PRIMARY KEY") || strings.Contains(plan, "items") ||
		strings.Contains(plan, "reviews") || strings.Contains(plan, "learn_runs") {
		t.Errorf("outline standings must read only the learner's concept counts and ideas: %s", plan)
	}
	candidates := perfQuery{"candidate tutor runs", candidateLearnSQL, []any{1, "[2,3]"}}
	plan = strings.Join(explainStudy(t, s.db, candidates), "\n")
	if !strings.Contains(plan, "(user_id=? AND item_id=?)") {
		t.Errorf("expected lookup by learner and card: %s", plan)
	}
}

func TestConceptSearchPageKeepsPrivateTotalsAndOnlyLiveMatches(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "search.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx := t.Context()
	_, err = s.db.Exec(`
		INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1),('b@local','b',1);
		INSERT INTO ideas(user_id,title,summary,parent_id,created_at,deleted_at) VALUES
			(1,'100% ocean','',NULL,1,0),
			(1,'Blue whale','',1,1,0),
			(1,'Seal','',1,1,0),
			(1,'Tide','100% Ocean',NULL,1,0),
			(1,'100X ocean','',NULL,1,0),
			(1,'100% ocean deleted','',NULL,1,1),
			(2,'100% ocean private','',NULL,1,0);
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,reps,stability)
			SELECT user_id,id,'Q','A',1,1,id IN (3,4),CASE id WHEN 4 THEN 25 ELSE 0 END FROM ideas WHERE id<>1;`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ state, page, matches, wantID int }{
		{0, 1, 3, 2}, {0, 2, 3, 3}, {0, 99, 3, 4}, {1, 1, 1, 2}, {2, 1, 1, 3}, {3, 1, 1, 4},
	} {
		got, err := s.For(1).Concepts(ctx, ConceptFilter{Search: "100% oCeAn", State: tc.state, Page: tc.page, Limit: 1})
		if err != nil || got.Topics != 3 || got.Concepts != 4 || got.Cards != 4 || got.Queued != 2 || got.Mastering != 1 || got.Matches != tc.matches || len(got.Rows) != 1 || got.Rows[0].ID != int64(tc.wantID) {
			t.Fatalf("filter %+v: %+v %v", tc, got, err)
		}
	}
	plan := strings.Join(explainStudy(t, s.db, perfQuery{"search", conceptSearchSQL, []any{1, 2, 0, "ocean", 24, 0, false}}), "\n")
	t.Log(plan)
	if strings.Count(plan, "MATERIALIZE matching") != 1 || !strings.Contains(plan, "SEARCH i USING INTEGER PRIMARY KEY") || strings.Contains(plan, "SCAN ideas") {
		t.Errorf("expected one filtered result and direct idea lookups: %s", plan)
	}
}

func TestLearn2CreditChangesTimingWithoutPromotion(t *testing.T) {
	w := topologyFixture(t)
	base := w.idea("Prerequisite")
	target := w.card(base, 20)
	w.edge(base, w.concept, 1)
	w.review(Review{ItemID: w.source, Verdict: srs.Right}, 15)
	if w.number("SELECT count(*) FROM items WHERE id=? AND stability>=21 AND direct_stability=20 AND verification_deadline>0", target) != 1 {
		t.Fatal("fixture did not cross the mastery threshold")
	}
	check := func(level, state int) {
		t.Helper()
		l, st, err := w.ConceptStanding(w.ctx, base)
		if l != level || st != state || err != nil {
			t.Fatalf("concept level/state = %d/%d, want %d/%d, err %v", l, st, level, state, err)
		}
	}
	check(3, 2)
	stability, verdict, err := w.LastGradedEvidence(w.ctx, target)
	if err != nil || stability != 20 || verdict != "right" {
		t.Fatal(stability, verdict, err)
	}
	// Simulate the old aggregate, including a database that already
	// counted this card as Mastering, and verify the upgrade repairs it.
	_, err = w.db.Exec("UPDATE concept_counts SET levels=4,mastered=1 WHERE idea_id=?; PRAGMA user_version=4", base)
	w.check(err)
	w.check(w.s.migrateConceptIndex())
	check(3, 2)
	w.review(Review{ItemID: target, Verdict: srs.Right}, 23)
	check(4, 3)
}
