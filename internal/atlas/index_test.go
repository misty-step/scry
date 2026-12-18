package atlas

import (
	"testing"
)

func TestStory_ATLAS1_ATLAS2_OneToAMillion(t *testing.T) {
	for _, size := range []int{1, 120, 10000, 1000000} {
		a := Example(Query{Currents: true, Days: 30, Size: size}, 1800000000)
		if a.Cards != size || len(a.Rows) > PageSize || len(a.History.Traces) > maxTraces || a.History.Count[120] == 0 || a.History.End-a.History.Start != 30*day {
			t.Fatal(size, a.Cards, a.History.Count[120])
		}
		if size == 1 && (a.Count != 1 || len(a.History.Traces) != 1) {
			t.Fatal(a)
		}
	}
	a := Example(Query{Page: 84, Size: 1000000}, 1800000000)
	if len(a.Rows) != 8 || a.Pages != 84 {
		t.Fatal(a)
	}
}
func BenchmarkAtlasMillion(b *testing.B) {
	line := Trace{Events: []Review{{At: day, Stability: 5, Verdict: "right"}}}
	for b.Loop() {
		h := newHistory(30, 0, 31*day)
		for i := range 1000000 {
			line.ID = int64(i + 1)
			h.Add(line, 1)
		}
		if h.Count[120] != 1000000 {
			b.Fatal(h.Count[120])
		}
	}
}

// The group a topic happens to sit in is weak evidence of a search match.
func TestStory_ATLAS1_SubjectNeighborsAndSpecificSearch(t *testing.T) {
	var topics []Topic
	for i, names := range [][2]string{
		{"Kitchen numbers", "Safe temperatures"},
		{"How systems agree", "TCP three-way handshake"},
		{"The Creeds", "Nicaea"},
		{"Faction", "Majority rule"},
		{"Separation of powers", "Executive"},
		{"Mental models", "Base rates"},
	} {
		id := int64(i + 1)
		topics = append(topics, Topic{ID: id, Name: names[0], Concepts: []Concept{{ID: id + 10, Name: names[1], Stage: 1}}})
	}
	for query, id := range map[string]int64{"cooking": 1, "network": 2, "religion": 3, "psychology": 6} {
		got, _ := Index(topics, Query{Search: query}, 0, 0)
		if got.Count != 1 || got.Rows[0].ID != id {
			t.Errorf("%s got %+v", query, got)
		}
		exact, _ := Index(topics, Query{Search: query, Literal: true}, 0, 0)
		if exact.Count != 0 {
			t.Errorf("exact %s got %+v", query, exact)
		}
	}
}

func TestStory_ATLAS3_DistinctStableSubjectPlates(t *testing.T) {
	var topics []Topic
	add := func(name string) {
		id := int64(len(topics) + 1)
		topics = append(topics, Topic{ID: id, Name: name, Concepts: []Concept{{ID: id, Stage: 1}}})
	}
	for _, name := range []string{"brain", "moon", "biology", "poetry", "history", "physics", "rust", "bread", "Miscellany"} {
		add(name)
	}
	for _, name := range []string{"agent", "intent", "decision", "harness", "core", "proof", "distinct", "cluster", "étéx", "gamma", "delta", "epsilon", "theta", "iota", "sigma"} {
		add(name + " α")
		add(name + " β")
	}
	all, _ := Index(topics, Query{}, 0, 0)
	seen := map[string]bool{}
	plates := map[string]string{}
	for _, g := range all.Groups {
		if g.Plate == "" || seen[g.Plate] {
			t.Fatalf("missing or reused plate for %s", g.Name)
		}
		seen[g.Plate] = true
		plates[g.Name] = g.Plate
	}
	if len(seen) != 24 || plates["Science & math"] != "microscope" || plates["Earth & life"] != "kingfisher" || plates["Computing"] != "computer" {
		t.Fatal(plates)
	}
	for _, name := range []string{"Agent", "Intent", "Decision", "Harness", "Core", "Proof", "Étéx", "Theta"} {
		selection, _ := Index(topics, Query{Search: name}, 0, 0)
		if plates[name] == "" || len(selection.Groups) != 1 || selection.Groups[0].Plate != plates[name] {
			t.Errorf("%s changed after search %+v", name, selection.Groups)
		}
	}
	if topics[9].Name != "agent α" {
		t.Fatal("rewrote a learner's title")
	}
}
