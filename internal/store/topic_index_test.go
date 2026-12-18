package store

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestStory_TOPICS1_MixAcrossChildrenAndPrivateRoots(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	s, err := Open(filepath.Join(t.TempDir(), "topics.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`
 INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1),('b@local','b',1);
 INSERT INTO ideas(user_id,title,created_at) VALUES (1,'Ocean',1),(1,'A blank',1),(2,'Ocean secret',1);
 INSERT INTO ideas(user_id,title,parent_id,created_at) VALUES (1,'Waves',1,1),(1,'Currents',1,1);
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,direct_verdict) VALUES
 (1,1,'Q','A',1,1,0,0,''),(1,4,'Q','A',1,1,1,40,'right'),(1,4,'Q','A',1,1,0,0,''),
 (1,5,'Q','A',1,1,1,1,'missed'),(1,5,'Q','A',1,1,0,0,''),(2,3,'Q','A',1,1,1,21,'right');`)
	if err != nil {
		t.Fatal(err)
	}
	u := s.For(1)
	if err := u.SaveLearnRun(ctx, 5, 1, nil, false, now); err != nil {
		t.Fatal(err)
	}
	read := func(search string) TopicPage {
		p, err := u.TopicIndex(ctx, TopicFilter{Search: search, Before: now, Sort: "name"})
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	if p := read(""); p.Total != 2 || len(p.Rows) != 2 || p.Rows[0].ID != 2 || p.Rows[0].Cards != 0 {
		t.Fatalf("roots: %+v", p)
	}
	if p := read("waves"); len(p.Rows) != 1 || p.Rows[0] != (TopicRow{ID: 1, Title: "Ocean", Cards: 5, Queued: 2, Learning: 2, Mastering: 1, Due: 2}) {
		t.Fatalf("child match: %+v", p)
	}
	if err := u.SetTopicPaused(ctx, 4, true, now); err != nil {
		t.Fatal(err)
	}
	if p := read("Ocean"); len(p.Rows) != 1 || p.Rows[0].Due != 1 || p.Rows[0].Cards != 5 {
		t.Fatalf("child pause: %+v", p)
	}
	for _, id := range []int64{3, 4, 55} {
		for _, action := range []string{"focus", "pause", "resume", "unfocus"} {
			if err := u.SetTopicPreference(ctx, id, action, now); !errors.Is(err, ErrNotFound) {
				t.Errorf("%d %s: %v", id, action, err)
			}
		}
	}
	for _, q := range []perfQuery{
		{"page", topicIndexSQL, []any{1, "", "", "priority", 24, 0, now.Unix()}},
		{"focused", studyFocusFreshSQL, []any{1, now.Unix(), 0, 200}},
	} {
		plan := strings.Join(explainStudy(t, s.db, q), "\n")
		if strings.Contains(plan, "SCAN items") || strings.Contains(plan, "SCAN t ") || strings.Contains(plan, "SCAN reviews") {
			t.Fatalf("%s reads the full card or review table: %s", q.name, plan)
		}
	}
}

func TestStory_TOPICS2_FocusSurvivesRestoreAndReachesPastBacklog(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	dir := t.TempDir()
	path := filepath.Join(dir, "source.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`
 INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1);
 INSERT INTO ideas(user_id,title,created_at) VALUES (1,'Backlog',1),(1,'Ocean',2),(1,'Pinned',3);
 WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<210)
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at) SELECT 1,1,'Q'||n,'A',n,1 FROM seq;`)
	if err != nil {
		t.Fatal(err)
	}
	u := s.For(1)
	for range 2 {
		if err := u.SetTopicPreference(ctx, 2, "focus", now); err != nil {
			t.Fatal(err)
		}
	}
	_, err = s.db.Exec(`
 INSERT INTO ideas(user_id,title,parent_id,created_at) VALUES (1,'Tides',2,2);
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at) VALUES
 (1,4,'Child','A',300,1),(1,2,'Root','A',301,1),(1,3,'Pin','A',302,1);
 UPDATE ideas SET pinned=1 WHERE id=3;`)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	dst, err := Open(filepath.Join(dir, "recovered.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	if _, err = dst.RestoreUser(ctx, path, "a@local"); err != nil {
		t.Fatal(err)
	}
	u = dst.For(1)
	check := func(want ...int64) {
		t.Helper()
		_, cards, err := u.StudyCandidates(ctx, now, 0, 1, len(want))
		if err != nil || len(cards) != len(want) {
			t.Fatalf("got %d, %v", len(cards), err)
		}
		for i, id := range want {
			if cards[i].ID != id {
				t.Fatalf("card %d is %d, want %d", i, cards[i].ID, id)
			}
		}
	}
	check(213, 211, 212, 1)
	for _, action := range []string{"pause", "resume", "unfocus"} {
		if err := u.SetTopicPreference(ctx, 2, action, now); err != nil {
			t.Fatal(err)
		}
		if action == "resume" {
			check(213, 211, 212, 1)
		} else {
			check(213, 1, 2, 3)
		}
	}
}
