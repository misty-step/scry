package store

import (
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestOutlinePageQueryPlan(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "plan.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, q := range []perfQuery{
		{"branch", outlinePageSQL, []any{1, 2, 24, 0}},
		{"direct cards", directCardPageSQL, []any{1, 2, 48, 0}},
		{"child cards", childCardPageSQL, []any{1, 2, 48, 0}},
	} {
		plan := strings.Join(explainStudy(t, s.db, q), "\n")
		t.Log(q.name, plan)
		if q.name == "branch" {
			if !strings.Contains(plan, "parent_id=?") || strings.Contains(plan, "SCAN i ") {
				t.Errorf("outline should use the parent index: %s", plan)
			}
		} else if !strings.Contains(plan, "items_idea (idea_id=?)") || strings.Contains(plan, "TEMP B-TREE") {
			t.Errorf("%s should seek cards in display order: %s", q.name, plan)
		}
	}
}

func TestOutlinePageMatchesDirectThenNestedItemOrder(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	s, err := Open(filepath.Join(t.TempDir(), "paged.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	user, err := s.CreateUser(ctx, "me@example.test", "me", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	us := s.For(user.ID)
	parent, err := us.CreateIdea(ctx, 0, "Parent", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	child, err := us.CreateIdea(ctx, parent, "Child", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{child, parent, child, parent, parent, child, child} {
		if _, err := us.AddItem(ctx, NewItem{IdeaID: id, Prompt: "Q", Answer: "A"}, now); err != nil {
			t.Fatal(err)
		}
	}
	whole, err := us.Items(ctx, parent)
	if err != nil {
		t.Fatal(err)
	}
	var paged []Item
	for offset := 0; offset < len(whole); offset += 2 {
		part, err := us.PageItems(ctx, Idea{ID: parent, Items: 3}, offset, 2)
		if err != nil {
			t.Fatal(err)
		}
		paged = append(paged, part...)
	}
	if !reflect.DeepEqual(whole, paged) {
		t.Fatalf("page order differs: %v vs %v", paged, whole)
	}
}
