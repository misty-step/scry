package web

import (
	"reflect"
	"strings"
	"testing"

	"scry/internal/store"
)

func TestStory_MAP1_ConnectedMapLayersActualDependenciesAndKeepsNeutralLinks(t *testing.T) {
	data := store.ConceptMap{
		Outline: []store.Idea{
			{ID: 1, Title: "Folder"}, {ID: 6, ParentID: 1, Title: "Foundation"},
			{ID: 2, ParentID: 1, Title: "Application"}, {ID: 5, Title: "Intermediate"},
			{ID: 7, Title: "Other idea"},
		},
		Related: []store.ConceptEdge{{A: 7, B: 5}, {A: 5, B: 7}, {A: 7, B: 9}},
		Sources: []store.ConceptEdge{{A: 5, B: 2}},
		Bridges: []store.ConceptBridge{{From: 6, To: 5, Active: true}, {From: 6, To: 5}, {From: 5, To: 5}},
	}
	m := makeKnowledgeMap(data)
	m.layout()
	want := [][3]any{{int64(1), int64(6), "outline"}, {int64(1), int64(2), "outline"},
		{int64(5), int64(7), "related"}, {int64(5), int64(2), "source"}, {int64(6), int64(5), "bridge"}}
	var got [][3]any
	for _, e := range m.Edges {
		got = append(got, [3]any{e.A, e.B, e.Kind})
		for _, path := range []string{e.Path, e.Mobile} {
			if !strings.HasPrefix(path, "M") || !strings.Contains(path, " C") {
				t.Fatalf("missing Bézier path for %+v", e)
			}
		}
	}
	if !reflect.DeepEqual(got, want) || len(m.Bridges) != 3 {
		t.Fatalf("typed graph = %v, bridges = %v", got, m.Bridges)
	}

	byID := map[int64]mapNode{}
	for _, node := range m.Nodes {
		byID[node.ID] = node
	}
	first, next, last := byID[6], byID[5], byID[2]
	if first.Desktop.X >= next.Desktop.X || next.Desktop.X >= last.Desktop.X ||
		first.Phone.Y >= next.Phone.Y || next.Phone.Y >= last.Phone.Y {
		t.Fatalf("dependency direction did not determine the layer: %v → %v → %v", first, next, last)
	}
	if len(next.Prereqs) != 1 || next.Prereqs[0].ID != 6 || len(next.Unlocks) != 1 || next.Unlocks[0].ID != 2 ||
		len(next.Context) != 1 || next.Context[0].ID != 7 {
		t.Fatalf("inspector confused dependency and related links: %+v", next)
	}

	// A back edge keeps its direction. Its strongly connected group shares
	// a layer, and the next dependency still advances from that layer.
	data.Bridges = append(data.Bridges, store.ConceptBridge{From: 5, To: 6})
	cycle := makeKnowledgeMap(data)
	cycle.layout()
	for _, node := range cycle.Nodes {
		byID[node.ID] = node
	}
	if byID[5].Desktop.X != byID[6].Desktop.X || byID[2].Desktop.X <= byID[5].Desktop.X {
		t.Fatalf("cycle did not retain the downstream layer: %+v", byID)
	}
	for _, view := range []knowledgeMap{m, cycle} {
		for i, a := range view.Nodes {
			for _, b := range view.Nodes[i+1:] {
				overlap := func(x, y mapBox) bool {
					return x.X < y.X+y.W && y.X < x.X+x.W && x.Y < y.Y+y.H && y.Y < x.Y+x.H
				}
				if overlap(a.Desktop, b.Desktop) || overlap(a.Phone, b.Phone) {
					t.Fatalf("overlapping nodes %q and %q", a.Title, b.Title)
				}
			}
		}
	}
	again := makeKnowledgeMap(data)
	again.layout()
	if !reflect.DeepEqual(cycle, again) {
		t.Fatal("identical snapshots produced different layouts")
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
