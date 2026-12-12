package web_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"scry/internal/store"
)

// [S106-5] Moving a reviewed card remains available even when the target
// predates the editor's compact list of recent concepts.
func TestS106_5_StudyIdeaSuggestionsAreBoundedAndPrivate(t *testing.T) {
	w, b, token := agentWorld(t, "bounded@example.com")
	id := w.addCards(token, "100% first", "Five plus one?", "Six")[0]
	lib := w.lib("bounded@example.com")
	add := func(title string) int64 {
		t.Helper()
		n, err := lib.CreateIdea(ctx, 0, title, "", "", w.now())
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	add("100X decoy")
	gone := add("100% deleted")
	if err := lib.RemoveIdea(ctx, gone, w.now()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 60; i++ {
		add(fmt.Sprintf("Example %02d", i))
	}
	other := w.browser()
	other.signUp("hidden@example.com")
	if _, err := w.lib("hidden@example.com").CreateIdea(ctx, 0, "100% private", "", "", w.now()); err != nil {
		t.Fatal(err)
	}
	it, ok := b.current(b.mustGet("/study"))
	if !ok || it.ID != id {
		t.Fatal("expected single card")
	}
	form := between(t, b.answer(it, "Six"), "data-edit-ideas", "</datalist>")
	if n := strings.Count(form, "<option"); n != 50 {
		t.Fatalf("got %d initial choices, want 50", n)
	}
	has(t, form, "Example 59")
	hasNot(t, form, "100% first", "100% private")
	choices := func(q string) []string {
		t.Helper()
		body := b.mustGet("/study/ideas?q=" + q)
		var titles []string
		if err := json.Unmarshal([]byte(body), &titles); err != nil {
			t.Fatalf("suggestion error %v", err)
		}
		return titles
	}
	if got := choices("100%25"); len(got) != 1 || got[0] != "100% first" {
		t.Fatalf("literal search: %q", got)
	}
	if got := choices("exam"); len(got) != 50 {
		t.Fatalf("prefix returned %d results", len(got))
	}
	if got := choices("missing"); len(got) != 0 {
		t.Fatalf("unexpected results: %q", got)
	}
}

// [S111-1] A large focused scope must fall back to a neutral name rather
// than assume a partial scan established that its title is spoiler-safe.
func TestS111_1_FocusedLineFallsBackForLargeScopes(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("big@example.com")
	lib := w.lib("big@example.com")
	parent, err := lib.CreateIdea(ctx, 0, "Quiet library", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	child, err := lib.CreateIdea(ctx, parent, "First shelf", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 129; i++ {
		if _, err := lib.AddItem(ctx, store.NewItem{IdeaID: child, Prompt: fmt.Sprintf("Question %d?", i), Answer: "Sample"}, w.now()); err != nil {
			t.Fatal(err)
		}
	}
	body := b.mustGet(fmt.Sprintf("/study/idea/%d", parent))
	line := between(t, body, "data-focused", "</p>")
	has(t, line, ">Focused</span>")
	hasNot(t, line, "Quiet library")
}
