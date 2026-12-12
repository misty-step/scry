package app

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/store"
)

func conceptFixture(t testing.TB) (*App, store.User) {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "concepts.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	now := time.Date(2026, 12, 9, 7, 56, 0, 0, time.UTC)
	u, err := db.CreateUser(t.Context(), "index@example.test", "index", "America/Los_Angeles", now)
	if err != nil {
		t.Fatal(err)
	}
	return &App{Store: db, Now: func() time.Time { return now }}, u
}

// The index must tell the same story as opening each concept individually.
func TestStory_CONCEPTS1_ConceptIndexMatchesMastery(t *testing.T) {
	a, u := conceptFixture(t)
	ctx := t.Context()
	now := a.Now()
	us := a.Store.For(u.ID)
	parent, err := us.CreateIdea(ctx, 0, "The ocean", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	if err := us.SetTopicPaused(ctx, parent, true, now); err != nil {
		t.Fatal(err)
	}
	var ids []int64
	for i, card := range []struct {
		title     string
		level     int
		stability float64
		verdict   string
	}{
		{"Whale", 0, 0, ""}, {"Fish", 1, 0, ""}, {"Seals", 0, 21, "right"}, {"Algae", 0, 21, "missed"},
		{"Light", 0, 20.99, "right"}, {"100% salt", 0, 60, "close"}, {"Mixed", 0, 61, "right"},
	} {
		idea, err := us.CreateIdea(ctx, parent, card.title, fmt.Sprintf("Summary %d", i), "", now)
		if err != nil {
			t.Fatal(err)
		}
		id, err := us.AddItem(ctx, store.NewItem{IdeaID: idea, Prompt: "Which?", Answer: "This."}, now)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, idea)
		if card.level != 0 {
			if err := us.SaveLearnRun(ctx, id, card.level, nil, false, now); err != nil {
				t.Fatal(err)
			}
		}
		if card.verdict != "" {
			if _, err = a.Store.DB().Exec(`UPDATE items SET reps=1, stability=?, last_review=? WHERE id=?`, card.stability, now.Unix(), id); err != nil {
				t.Fatal(err)
			}
			if _, err = a.Store.DB().Exec(`INSERT INTO reviews (user_id,item_id,at,verdict,answer,reason,practice) VALUES (?1,?2,10,?3,'a','b',0), (?1,?2,11,'missed','c','d',1)`, u.ID, id, card.verdict); err != nil {
				t.Fatal(err)
			}
		}
		if card.verdict == "missed" {
			if _, err := a.Store.DB().Exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<55)
			    INSERT INTO reviews(user_id,item_id,at,verdict,answer,reason,practice) SELECT ?,?,11+n,'right','p','q',1 FROM seq`, u.ID, id); err != nil {
				t.Fatal(err)
			}
		}
		if card.title == "Mixed" {
			fresh, err := us.AddItem(ctx, store.NewItem{IdeaID: idea, Prompt: "New?", Answer: "Yes."}, now)
			if err != nil {
				t.Fatal(err)
			}
			if err = us.SnoozeItem(ctx, fresh, EndOfDay(u, now)); err != nil {
				t.Fatal(err)
			}
		}
	}
	page, err := a.Concepts(ctx, u, ConceptQuery{})
	if err != nil {
		t.Fatal(err)
	}
	if page.Topics != 1 || page.Concepts != 7 || page.Cards != 8 || page.Queued != 1 || page.Learning != 4 || page.Mastering != 2 || page.ReviewsDue != 5 || len(page.Rows) != 7 {
		t.Fatalf("bad totals %+v", page)
	}
	seen := map[int64]bool{}
	for _, row := range page.Rows {
		if !row.Paused || row.ParentID != parent || row.Topic != "The ocean" || row.Summary == "" || seen[row.ID] {
			t.Fatalf("bad row %+v", row)
		}
		seen[row.ID] = true
		cards, err := us.Items(ctx, row.ID)
		if err != nil {
			t.Fatal(err)
		}
		ms := make([]Mastery, 0, len(cards))
		for _, c := range cards {
			ms = append(ms, a.Mastery(ctx, u, c))
		}
		single, err := a.ConceptMastery(ctx, u, row.ID)
		if err != nil || single != row.Mastery {
			t.Fatalf("single %+v index %+v %v", single, row.Mastery, err)
		}
		if row.Mastery != ConceptMastery(ms) {
			t.Errorf("%s: index %+v, actual %+v", row.Title, row.Mastery, ConceptMastery(ms))
		}
		if row.Title == "Mixed" && (row.New != 0 || row.Cards != 2 || row.ReviewsDue != 1) {
			t.Fatalf("snooze %+v", row)
		}
	}
	one, err := a.Concepts(ctx, u, ConceptQuery{State: Mastering, Search: "ocean", Limit: 1})
	if err != nil || one.Matches != 2 || one.Pages != 2 || one.Page != 1 || len(one.Rows) != 1 {
		t.Fatalf("page one %+v %v", one, err)
	}
	two, err := a.Concepts(ctx, u, ConceptQuery{State: Mastering, Limit: 1, Page: 2})
	if err != nil || two.Page != 2 || len(two.Rows) != 1 || two.Rows[0].ID == one.Rows[0].ID {
		t.Fatalf("page two %+v %v", two, err)
	}
	salt, err := a.Concepts(ctx, u, ConceptQuery{Search: "%"})
	if err != nil || salt.Matches != 1 || salt.Rows[0].Title != "100% salt" {
		t.Fatalf("literal search %+v %v", salt, err)
	}
	miss, err := a.Concepts(ctx, u, ConceptQuery{Search: "salt", State: Queued})
	if err != nil || miss.Matches != 0 || len(miss.Rows) != 0 || miss.Concepts != 7 {
		t.Fatalf("empty matches %+v %v", miss, err)
	}
	other, err := a.Store.CreateUser(ctx, "other@example.test", "other", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	empty, err := a.Concepts(ctx, other, ConceptQuery{})
	if err != nil || empty.Concepts != 0 || empty.Topics != 0 || len(empty.Rows) != 0 || empty.ReviewsDue != 0 {
		t.Fatalf("leak %+v %v", empty, err)
	}
	if _, err := a.Store.DB().Exec("UPDATE ideas SET deleted_at=1 WHERE id=?", ids[2]); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Store.DB().Exec("UPDATE items SET deleted_at=1 WHERE idea_id=?", ids[3]); err != nil {
		t.Fatal(err)
	}
	after, err := a.Concepts(ctx, u, ConceptQuery{})
	if err != nil || after.Concepts != 5 || after.Cards != 6 || after.Mastering != 1 || after.ReviewsDue != 3 {
		t.Fatalf("deletions %+v %v", after, err)
	}
}

// go test ./internal/app -run '^$' -bench '^BenchmarkConceptIndex$' -benchtime=3x
func BenchmarkConceptIndex(b *testing.B) {
	a, u := conceptFixture(b)
	ctx := context.Background()
	db := a.Store.DB()
	now := a.Now().Unix()
	if _, err := db.Exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<100000)
        INSERT INTO ideas (id,user_id,title,created_at) SELECT i,1,'Title '||i,0 FROM seq;
        WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1000000)
        INSERT INTO items (user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,direct_verdict)
        SELECT 1,1+(i-1)/10,'Q','A',0,?1+(i%10)*86400,((i-1)/10)%3<>0,30*(((i-1)/10)%3=2),CASE WHEN ((i-1)/10)%3=0 THEN '' ELSE 'right' END FROM seq`, now); err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	for b.Loop() {
		page, err := a.Concepts(ctx, u, ConceptQuery{State: Learning})
		if err != nil || page.Cards != 1000000 || page.Concepts != 100000 || page.Learning != 33333 || page.Queued != 33334 || page.Mastering != 33333 || len(page.Rows) != 24 {
			b.Fatalf("bad result %+v %v", page, err)
		}
	}
}
