package store

import "testing"

func TestReviewNeighborsPreferDirectedEdgesAndBoundByLearner(t *testing.T) {
	w := topologyFixture(t)
	first, last := w.idea("Foundation"), w.idea("Application")
	w.edge(first, w.concept, .9)
	w.edge(w.concept, last, .8)
	w.check(w.Link(w.ctx, first, w.concept))
	child, err := w.CreateIdea(w.ctx, w.concept, "Outline child", "", "", w.now)
	w.check(err)
	w.check(w.Link(w.ctx, child, w.concept))
	outlineOnly, err := w.CreateIdea(w.ctx, w.concept, "Unlinked outline child", "", "", w.now)
	w.check(err)
	other := w.idea("Another topic")
	w.check(w.Link(w.ctx, w.concept, other))
	removed := w.idea("Removed")
	w.edge(removed, w.concept, 1)
	_, err = w.db.Exec("UPDATE ideas SET deleted_at=1 WHERE id=?", removed)
	w.check(err)

	rows, err := w.ReviewNeighbors(w.ctx, w.concept, 5)
	w.check(err)
	if len(rows) != 5 || rows[0].ID != first || !rows[0].Prerequisite || rows[0].Dependent ||
		rows[1].ID != last || !rows[1].Dependent || rows[1].Prerequisite {
		t.Fatalf("unexpected review relationships: %+v", rows)
	}
	seen := map[int64]bool{}
	for _, n := range rows[2:] {
		if n.Prerequisite || n.Dependent {
			t.Fatalf("undirected connection has a direction: %+v", n)
		}
		seen[n.ID] = true
	}
	if !seen[child] || !seen[outlineOnly] || !seen[other] {
		t.Fatalf("missing lateral link or outline child: %+v", rows)
	}
	rows, err = w.ReviewNeighbors(w.ctx, w.concept, 1)
	w.check(err)
	if len(rows) != 1 || rows[0].ID != first {
		t.Fatalf("expected just the strongest live prerequisite: %+v", rows)
	}
	rows, err = w.s.For(w.uid+1).ReviewNeighbors(w.ctx, w.concept, 5)
	w.check(err)
	if len(rows) != 0 {
		t.Fatal("another learner saw review connections")
	}
}
