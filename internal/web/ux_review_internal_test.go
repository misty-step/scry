package web

import (
	"strings"
	"testing"

	"scry/internal/store"
)

// UX review 2026-12-03, F8: after an Almost (or any) verdict the review's
// Correct answer cell carries the canonical text itself, not only a
// "Full correct answer" link, for answers of about 110 characters and up.
func TestUX_F8_ReviewShowsTheCanonicalAnswerInline(t *testing.T) {
	medium := "Opportunity cost is the value of the best alternative you give up when you choose one option over another one."
	if n := len(medium); n < 110 || n > 120 {
		t.Fatalf("fixture is %d chars, want about 110", n)
	}
	core, extended := reviewCanonical(medium)
	if core != medium || extended {
		t.Errorf("~110 chars: got %q (extended %v), want the whole answer inline", core, extended)
	}

	// Up to the cap the whole text shows, its own line breaks kept.
	lines := "Line one of the answer\nLine two of the answer"
	if core, extended := reviewCanonical("  " + lines + "\n"); core != lines || extended {
		t.Errorf("line breaks: got %q (extended %v)", core, extended)
	}
	full := strings.Repeat("a", reviewCanonicalChars)
	if core, extended := reviewCanonical(full); core != full || extended {
		t.Errorf("at the cap: extended %v, %d chars inline", extended, len(core))
	}

	// Longer: as many complete opening sentences as fit, and the intact
	// text below the fold. Never a clipped sentence.
	s1 := "Dr. Rivera compared the results across 3.5 years of data."
	s2 := strings.Repeat("The second sentence keeps going for a while. ", 4)
	long := s1 + " " + s2 + strings.Repeat("The rest is far too long to fit inline at all ", 8) + "."
	core, extended = reviewCanonical(long)
	if !extended || !strings.HasPrefix(core, s1+" The second sentence") || !strings.HasSuffix(core, ".") || len(core) > reviewCanonicalChars {
		t.Errorf("long: got %q (extended %v)", core, extended)
	}
	if strings.Contains(core, "The rest") {
		t.Errorf("long: a sentence that does not fit was clipped in: %q", core)
	}

	// No sentence fits: nothing inline, the full-text link carries it.
	if core, extended := reviewCanonical(strings.Repeat("word ", 100)); core != "" || !extended {
		t.Errorf("no sentence: got %q (extended %v)", core, extended)
	}
}

// UX review 2026-12-03, F10: Knowledge Map folders roll up their
// descendants' cards and due counts, so a parent whose 15+ cards sit in
// sub-concepts never says "No cards yet".
func TestUX_F10_KnowledgeMapRollsUpDescendantCounts(t *testing.T) {
	outline := []store.Idea{
		{ID: 1, Title: "Physics", Number: "1"},
		{ID: 2, ParentID: 1, Title: "Mechanics", Number: "1.1", Depth: 1},
		{ID: 3, ParentID: 2, Title: "Kinematics", Number: "1.1.1", Depth: 2, Items: 9},
		{ID: 4, ParentID: 1, Title: "Optics", Number: "1.2", Depth: 1, Items: 7},
		{ID: 5, Title: "Empty", Number: "2"},
		{ID: 6, Title: "Held folder", Number: "3"},
		{ID: 7, ParentID: 6, Title: "Held leaf", Number: "3.1", Depth: 1, Items: 2},
		{ID: 8, Title: "Reviewed folder", Number: "4"},
		{ID: 9, ParentID: 8, Title: "Reviewed leaf", Number: "4.1", Depth: 1, Items: 3},
	}
	facts := map[int64]store.ConceptFacts{
		3: {Reviewed: 9, Due: 4},
		4: {Reviewed: 1, Due: 2},
		7: {Held: 2},
		9: {Reviewed: 3},
	}
	totals := rollUp(outline, facts)
	if got := totals[1]; got.items != 16 || got.due != 6 || got.reviewed != 10 {
		t.Errorf("root rollup = %+v, want 16 cards, 6 due, 10 reviewed", got)
	}
	if got := totals[2]; got.items != 9 || got.due != 4 {
		t.Errorf("middle folder rollup = %+v, want 9 cards, 4 due", got)
	}

	view := makeKnowledgeMap(store.ConceptMap{Outline: outline, Facts: facts})
	byID := map[int64]mapNode{}
	for _, n := range view.Nodes {
		byID[n.ID] = n
	}
	for id, want := range map[int64]struct {
		status string
		due    bool
		cards  int
	}{
		1: {"6 due today", true, 16},
		2: {"4 due today", true, 9},
		3: {"4 due today", true, 9},
		4: {"2 due today", true, 7},
		5: {"No cards yet", false, 0},
		6: {"2 held", false, 2},
		8: {"Up to date", false, 3},
	} {
		n := byID[id]
		if n.Status != want.status || n.Due != want.due || n.Cards != want.cards {
			t.Errorf("%s: status %q due %v cards %d, want %q %v %d", n.Title, n.Status, n.Due, n.Cards, want.status, want.due, want.cards)
		}
	}
	for _, n := range view.Nodes {
		if n.Status == "No cards yet" && n.Cards > 0 {
			t.Errorf("%s has %d cards below it but says No cards yet", n.Title, n.Cards)
		}
	}
	if d := byID[1].Description; !strings.HasPrefix(d, "16 cards, 16 in sub-concepts. Connected to ") {
		t.Errorf("root description for screen readers = %q", d)
	}
	if d := byID[3].Description; strings.Contains(d, "sub-concepts") {
		t.Errorf("a leaf claims sub-concept cards: %q", d)
	}

	// A malformed parent cycle is counted once and never loops.
	cyclic := []store.Idea{{ID: 1, ParentID: 2, Items: 1}, {ID: 2, ParentID: 1, Items: 1}}
	if got := rollUp(cyclic, nil); got[1].items != 2 || got[2].items != 2 {
		t.Errorf("cycle rollup = %+v", got)
	}
}
