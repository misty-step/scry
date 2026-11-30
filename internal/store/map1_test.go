package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func TestStory_MAP1_AdditiveMigrationPreservesExistingLibraryAndProvenance(t *testing.T) {
	ctx, now := context.Background(), time.Now().UTC().Truncate(time.Second)
	filename := filepath.Join(t.TempDir(), "scry.db")
	open := func() *Store {
		t.Helper()
		s, err := Open(filename)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	s := open()
	user, err := s.CreateUser(ctx, "map@example.com", "map-migration", "UTC", now)
	check(err)
	legacy := Suggestion{
		IdeaTitle: "Legacy card", Prompt: "Existing question", Answer: "Existing answer",
		IdeaResources: []Resource{{Title: "Original reading", Kind: "article", Body: "Kept on upgrade"}},
		RelatedIdeas:  []string{"Existing neighbor"},
	}
	us := s.For(user.ID)
	old, err := us.AddFromAgent(ctx, []Suggestion{legacy, {IdeaTitle: "Existing neighbor", Prompt: "Q", Answer: "A"}}, now)
	check(err)

	// Recreate the exact pre-MAP-1 schema shape in this disposable database.
	_, err = s.db.Exec(`DROP INDEX items_source_material;
		ALTER TABLE items DROP COLUMN source_material_id`)
	check(err)
	check(s.Close())

	s = open()
	us = s.For(user.ID)
	card, err := us.Item(ctx, old[0])
	check(err)
	if card.Prompt != legacy.Prompt || card.Answer != legacy.Answer || card.Material.ID != 0 || !card.Sched.Due.Equal(now) {
		t.Fatalf("changed old card: %+v", card)
	}
	mats, err := us.IdeaResources(ctx, card.IdeaID)
	check(err)
	links, err := us.Related(ctx, card.IdeaID)
	check(err)
	if len(mats) != 1 || mats[0].Title != "Original reading" || len(links) != 1 || links[0].Title != "Existing neighbor" {
		t.Fatalf("previous material or link lost: %+v %+v", mats, links)
	}
	cited, err := us.AddFromAgent(ctx, []Suggestion{{
		IdeaTitle: "Legacy card", Prompt: "Derived question", Answer: "Atomic answer", SourceMaterialID: mats[0].ID,
	}}, now)
	check(err)
	check(s.Close())

	s = open()
	defer s.Close()
	assertSource := func(lib *UserStore) {
		t.Helper()
		it, err := lib.Item(ctx, cited[0])
		check(err)
		if it.Material.ID != mats[0].ID || it.Material.IdeaID != card.IdeaID || it.Material.Title != "Original reading" {
			t.Fatalf("lost source after reopening or restoring: %+v", it.Material)
		}
	}
	assertSource(s.For(user.ID))
	snapshot, err := s.Snapshot(ctx, t.TempDir(), now)
	check(err)
	dest, err := Open(filepath.Join(t.TempDir(), "recovered.db"))
	check(err)
	defer dest.Close()
	_, err = dest.RestoreUser(ctx, snapshot, user.Email)
	check(err)
	assertSource(dest.For(user.ID))
}
