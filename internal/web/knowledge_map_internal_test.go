package web

import (
	"reflect"
	"strings"
	"testing"

	"scry/internal/store"
)

// The Knowledge Map page is retired (Topics shows each Concept's one-hop
// neighbourhood instead), so nothing lays the graph out any more. The JSON
// of GET /api/v1/ideas/map still carries the same typed graph.
func TestStory_MAP1_ConceptGraphJSONKeepsTypedDependenciesAndNeutralLinks(t *testing.T) {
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
	want := [][3]any{{int64(1), int64(6), "outline"}, {int64(1), int64(2), "outline"},
		{int64(5), int64(7), "related"}, {int64(5), int64(2), "source"}, {int64(6), int64(5), "bridge"}}
	var got [][3]any
	for _, e := range m.Edges {
		got = append(got, [3]any{e.A, e.B, e.Kind})
	}
	if !reflect.DeepEqual(got, want) || len(m.Bridges) != 3 {
		t.Fatalf("typed graph = %v, bridges = %v", got, m.Bridges)
	}
	byID := map[int64]mapNode{}
	for _, node := range m.Nodes {
		byID[node.ID] = node
	}
	if d := byID[5].Description; !strings.Contains(d, "Foundation") || !strings.Contains(d, "Application") || !strings.Contains(d, "Other idea") {
		t.Fatalf("a concept's description names its direct neighbours: %q", d)
	}
	if d := byID[7].Description; strings.Contains(d, "Foundation") {
		t.Fatalf("a description reaches beyond one hop: %q", d)
	}
	if again := makeKnowledgeMap(data); !reflect.DeepEqual(m, again) {
		t.Fatal("identical snapshots produced different graphs")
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
