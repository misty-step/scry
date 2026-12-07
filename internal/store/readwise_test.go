package store

import (
	"errors"
	"reflect"
	"testing"
)

func TestReadwiseTopologyDryRunIdempotencyAndCycleRollback(t *testing.T) {
	w := topologyFixture(t)
	a := ReadwiseArticle{ID: "archive", Title: "Article", URL: "https://example.org/article", Concepts: []ReadwiseConcept{
		{Key: "decision", Title: "Delivery", Definition: "Filter delivery", Prompt: "When should we interrupt?", Answer: "When timely value covers the attention cost.", Evidence: "Filter delivery", BuildsOn: []string{"event"}},
		{Key: "event", Title: "Intake", Definition: "Match events", Prompt: "What starts the work?", Answer: "A subscription matches an event.", Evidence: "Match events"},
	}}
	snapshot := func() Export { e, err := w.Export(w.ctx, w.now); w.check(err); return e }
	importArticle := func(preview bool) error { return w.ImportReadwise(w.ctx, []ReadwiseArticle{a}, w.now, preview) }
	before := snapshot()
	w.check(importArticle(true))
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("preview mutated learner")
	}
	a.Concepts[1].BuildsOn = []string{"decision"}
	if err := importArticle(false); !errors.Is(err, ErrPrerequisiteCycle) {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("cycle left partial nodes or edges")
	}
	a.Concepts[1].BuildsOn = nil
	w.check(importArticle(false))
	after := snapshot()
	for table, count := range map[string]int{"ideas": 2, "items": 2, "learning_resources": 2, "concept_edges": 1} {
		if len(after.Tables[table])-len(before.Tables[table]) != count {
			t.Fatal(table)
		}
	}
	w.check(importArticle(false))
	if !reflect.DeepEqual(after, snapshot()) {
		t.Fatal("reimport changed learner")
	}
}

func TestMergeConceptsAcrossOutlinePreservesChildren(t *testing.T) {
	w := topologyFixture(t)
	dst, source := w.idea("Combined"), w.idea("Fragment")
	child, err := w.CreateIdea(w.ctx, source, "Unmerged child", "", "", w.now)
	w.check(err)
	card := w.card(source, 5)
	w.check(w.MergeConcepts(w.ctx, dst, []int64{source}, w.now))
	if w.number("SELECT parent_id FROM ideas WHERE id=?", child) != dst || w.number("SELECT idea_id FROM items WHERE id=?", card) != dst {
		t.Fatal("lost child or card")
	}
}

func TestCreditFeedbackSurvivesConceptEdits(t *testing.T) {
	w := topologyFixture(t)
	foundation := w.idea("Foundation")
	w.card(foundation, 10)
	w.edge(foundation, w.concept, 1)
	review := w.review(Review{ItemID: w.source, Verdict: "right"}, 5)
	var delta float64
	w.check(w.db.QueryRow("SELECT applied_delta FROM implicit_credits WHERE source_review_id=?", review).Scan(&delta))
	if delta <= 0 {
		t.Fatal("expected a positive credit")
	}
	want := []CreditFeedback{{ConceptID: foundation, Title: "Foundation", Relation: "prerequisite", DeltaDays: delta}}
	_, err := w.db.Exec("UPDATE ideas SET title='Renamed' WHERE id=?", foundation)
	w.check(err)
	got, err := w.CreditFeedback(w.ctx, review)
	w.check(err)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("feedback = %+v, want %+v", got, want)
	}
}

func TestReadwiseCrossArticleCycleIsAtomic(t *testing.T) {
	w := topologyFixture(t)
	a := ReadwiseArticle{ID: "first", Title: "First", URL: "https://first.example", Concepts: []ReadwiseConcept{{Key: "routing", Title: "Routing", Prompt: "When?", Answer: "On an event", BuildsOn: []string{"second/event"}}}}
	b := ReadwiseArticle{ID: "second", Title: "Second", URL: "https://second.example", Concepts: []ReadwiseConcept{{Key: "event", Title: "Event", Prompt: "What?", Answer: "A signal"}}}
	pair := []ReadwiseArticle{a, b}
	w.check(w.ImportReadwise(w.ctx, pair, w.now, false))
	b.Concepts[0].BuildsOn = []string{"first/routing"}
	if err := w.ImportReadwise(w.ctx, []ReadwiseArticle{b}, w.now, false); !errors.Is(err, ErrPrerequisiteCycle) {
		t.Fatal(err)
	}
	if w.number("SELECT count(*) FROM concept_edges") != 1 {
		t.Fatal("cycle changed edges")
	}
}
