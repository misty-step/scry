package web

import (
	"slices"
	"testing"

	"scry/internal/store"
)

func TestStory_MAP1_ConnectedMapKeepsDirectedDependenciesAndNeutralLinks(t *testing.T) {
	data := store.ConceptMap{
		Outline: []store.Idea{
			{ID: 1, Title: "Folder"}, {ID: 6, ParentID: 1, Title: "Foundation"},
			{ID: 2, ParentID: 1, Title: "Application"}, {ID: 5, Title: "Intermediate"},
			{ID: 7, Title: "Other idea"},
		},
		Related: []store.ConceptEdge{{A: 7, B: 5}, {A: 5, B: 7}, {A: 7, B: 9}},
		Sources: []store.ConceptEdge{{A: 5, B: 2}},
		Bridges: []store.ConceptBridge{{From: 6, To: 5, Active: true}, {From: 6, To: 5}, {From: 5, To: 5}, {From: 6, To: 9}},
	}
	m := makeKnowledgeMap(data)
	want := []mapEdge{{A: 1, B: 6, Kind: "outline"}, {A: 1, B: 2, Kind: "outline"},
		{A: 5, B: 7, Kind: "related"}, {A: 5, B: 2, Kind: "source"}, {A: 6, B: 5, Kind: "bridge"}}
	// Keep each live bridge, but only one edge per pair and kind. A bridge
	// within a concept has no edge, and a missing endpoint is excluded.
	bridges := []mapBridge{{From: 6, To: 5, Active: true}, {From: 6, To: 5}, {From: 5, To: 5}}
	if !slices.Equal(m.Edges, want) || !slices.Equal(m.Bridges, bridges) {
		t.Fatalf("typed graph = %v, bridges = %v", m.Edges, m.Bridges)
	}

	// A back edge keeps its direction without duplicating neighbors.
	data.Bridges = append(data.Bridges, store.ConceptBridge{From: 5, To: 6})
	cycle := makeKnowledgeMap(data)
	want = append(want, mapEdge{A: 5, B: 6, Kind: "bridge"})
	if !slices.Equal(cycle.Edges, want) || cycle.Nodes[3].Description != "Connected to Other idea; Application; Foundation." {
		t.Fatalf("cycle changed the graph unexpectedly: %+v", cycle)
	}
}

func TestStory_MAP1_MasteryUsesScoredStabilityAndDueCountsAcrossDescendants(t *testing.T) {
	for _, tc := range []struct {
		name string
		t    conceptTally
		want string
	}{
		{"empty", conceptTally{}, "unseen"},
		{"unseen is distinct from a review", conceptTally{items: 1, due: 1}, "unseen"},
		{"some new cards", conceptTally{items: 2, due: 1, reviewed: 1, stable: 1}, "learning"},
		{"unstable", conceptTally{items: 1, reviewed: 1}, "learning"},
		{"review due", conceptTally{items: 2, due: 2, reviewed: 1, reviewDue: 1}, "needs-review"},
		{"held cannot be mastered", conceptTally{items: 2, reviewed: 2, stable: 1, held: 1}, "learning"},
		{"stable across all cards", conceptTally{items: 2, reviewed: 2, stable: 2}, "mastered"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.t.mastery(); got != tc.want {
				t.Errorf("mastery = %q, want %q", got, tc.want)
			}
		})
	}
	outline := []store.Idea{{ID: 1}, {ID: 2, ParentID: 1, Items: 1}, {ID: 3, ParentID: 2, Items: 1}}
	facts := map[int64]store.ConceptFacts{2: {Reviewed: 1, Stable: 1}, 3: {Reviewed: 1, Due: 1, ReviewDue: 1}}
	m := makeKnowledgeMap(store.ConceptMap{Outline: outline, Facts: facts})
	if root := m.Nodes[0]; root.Mastery != "needs-review" || root.Cards != 2 || root.DueCount != 1 || root.SubCards != 2 {
		t.Fatalf("descendant mastery and due facts = %+v", root)
	}
}
