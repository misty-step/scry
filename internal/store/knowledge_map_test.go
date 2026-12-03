package store

import (
	"context"
	"fmt"
	"reflect"
	"testing"
	"time"

	"scry/internal/srs"
)

func TestStory_MAP1_ConnectedMapReadsLiveBridgesProvenanceAndPrivatePreviews(t *testing.T) {
	st, library, now, target, parent := slice75World(t)
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	foundation, err := library.CreateIdea(ctx, 0, "Foundation", "", "", now)
	check(err)
	check(library.ChangeIdeaConnections(ctx, foundation, IdeaConnections{
		Materials: []Resource{{Title: "Source", Kind: "explainer", Body: "A private reading note."}},
		Link:      []int64{target},
	}, now))
	materials, err := library.IdeaResources(ctx, foundation)
	check(err)
	ids, err := library.AddFromAgent(ctx, []Suggestion{{
		IdeaTitle: "Foundation", Prompt: "Derived question", Answer: "Answer", SourceMaterialID: materials[0].ID,
	}}, now)
	check(err)
	_, err = library.EditItemIdea(ctx, ids[0], "Derived question", "Answer", "Idea", now)
	check(err)

	cards := []BridgeCard{{"Foundational question", "Answer"}, {"Same-concept question", "Answer"}}
	bridge, err := library.AcceptBridges(ctx, parent, "map-bridges", cards, now)
	check(err)
	_, err = library.EditItemIdea(ctx, bridge.Bridges[0], cards[0].Prompt, cards[0].Answer, "Foundation", now)
	check(err)

	read := func(us *UserStore) ConceptMap {
		t.Helper()
		m, err := us.Map(ctx, now.Add(12*time.Hour))
		check(err)
		return m
	}
	m := read(library)
	if !reflect.DeepEqual(m.Related, []ConceptEdge{{target, foundation}}) ||
		!reflect.DeepEqual(m.Sources, []ConceptEdge{{foundation, target}}) {
		t.Fatalf("related and derived connections = %+v / %+v", m.Related, m.Sources)
	}
	if len(m.Bridges) != 2 || m.Bridges[0].From != target || m.Bridges[0].To != target ||
		m.Bridges[1].From != foundation || m.Bridges[1].To != target || !m.Bridges[1].Active ||
		m.Bridges[1].Bridge.ID != bridge.Bridges[0] || m.Bridges[1].Lead.ID != parent {
		t.Fatalf("bridge topology = %+v", m.Bridges)
	}
	if got := m.Facts[target]; got.Due != 2 || got.Held != 1 || got.ReviewDue != 0 {
		t.Errorf("held reviewed parent should be absent from due counts: %+v", got)
	}
	if previews := m.Cards[foundation]; len(previews) != 1 || previews[0].Prompt != cards[0].Prompt {
		t.Fatalf("card preview did not follow its card: %+v", previews)
	}
	extra, err := library.AddItem(ctx, NewItem{IdeaID: target, Prompt: "Fourth question", Answer: "Answer"}, now)
	check(err)
	if preview := read(library).Cards[target]; len(preview) != 3 || preview[2].ID == extra {
		t.Fatalf("limit or deterministic order of preview: %+v", preview)
	}
	check(library.RemoveIdea(ctx, foundation, now))
	m = read(library)
	if len(m.Related) != 0 || len(m.Sources) != 0 || len(m.Bridges) != 1 || m.Bridges[0].From != target {
		t.Fatalf("a removed concept supplied live connections: %+v", m)
	}
	check(library.RestoreIdea(ctx, foundation))
	_, err = library.RecordReview(ctx, Review{ItemID: bridge.Bridges[0], At: now, Verdict: srs.Right},
		srs.Next(srs.State{}, srs.Right, now), false)
	check(err)
	_, err = library.ReleaseHold(ctx, parent, now)
	check(err)
	m = read(library)
	if len(m.Bridges) != 1 || m.Bridges[0].Active || m.Bridges[0].From != foundation || m.Facts[target].ReviewDue != 1 {
		t.Fatalf("the cleared bridge should remain and the released hold should end: %+v", m)
	}
	bob, err := st.CreateUser(ctx, "map-bob@example.test", "map-bob", "UTC", now)
	check(err)
	other := read(st.For(bob.ID))
	if len(other.Outline)+len(other.Cards)+len(other.Facts)+len(other.Bridges)+len(other.Sources)+len(other.Related) != 0 {
		t.Fatalf("other learner's map leaked data: %+v", other)
	}
}

func TestStory_MAP1_MasteryFactsUseFSRSScoredHistoryAndLocalDueBoundary(t *testing.T) {
	_, library, now, _, _ := slice75World(t)
	ctx := context.Background()
	boundary := now.Add(15 * time.Hour)
	cases := []struct {
		name      string
		stability float64
		verdict   srs.Verdict
		due       time.Time
		want      ConceptFacts
	}{
		{"unseen card is due as an introduction", 0, "", now, ConceptFacts{Due: 1}},
		{"due review takes precedence over stable history", 22, srs.Right, boundary.Add(-time.Second), ConceptFacts{Reviewed: 1, Due: 1, ReviewDue: 1}},
		{"next day is outside today's window", 7, srs.Right, boundary, ConceptFacts{Reviewed: 1, Stable: 1}},
		{"correct on a short interval", 6.99, srs.Right, boundary, ConceptFacts{Reviewed: 1}},
		{"almost with high stability", 20, srs.Close, boundary, ConceptFacts{Reviewed: 1}},
		{"missing scored history", 20, "", boundary, ConceptFacts{Reviewed: 1}},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			id, err := library.CreateIdea(ctx, 0, fmt.Sprintf("Example %d", i), "", "", now)
			if err != nil {
				t.Fatal(err)
			}
			card, err := library.AddItem(ctx, NewItem{IdeaID: id, Prompt: "Question", Answer: "Answer"}, tc.due)
			if err != nil {
				t.Fatal(err)
			}
			if tc.stability > 0 {
				state := srs.State{Stability: tc.stability, Difficulty: 5, Reps: 2, Last: now.Add(-time.Hour), Due: tc.due}
				if tc.verdict != "" {
					if _, err := library.RecordReview(ctx, Review{ItemID: card, At: state.Last, Verdict: tc.verdict}, state, false); err != nil {
						t.Fatal(err)
					}
				} else if _, err := library.s.db.Exec(`UPDATE items SET reps = 2, stability = ?, difficulty = ?, last_review = ? WHERE id = ?`, state.Stability, state.Difficulty, ts(state.Last), card); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := library.RecordReview(ctx, Review{ItemID: card, At: now, Verdict: srs.Missed, Practice: true}, srs.State{}, false); err != nil {
				t.Fatal(err)
			}
			m, err := library.Map(ctx, boundary)
			if err != nil {
				t.Fatal(err)
			}
			if got := m.Facts[id]; got != tc.want {
				t.Errorf("facts = %+v, want %+v", got, tc.want)
			}
		})
	}
}
