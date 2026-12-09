package store

import (
	"context"
	"database/sql"
	"time"
)

// Topics: a Topic is a top-level idea (a starter set, a book, an imported
// deck); a Concept is an idea nested under it, or the Topic itself when it
// holds cards directly. The nouns are the learner's; the tables keep their
// names.

// SetTopicPaused pauses or resumes a Topic. A paused Topic and the
// Concepts inside it are left out of the interleaved Study session, its
// due counts and the reminders' due counts until resumed (see studyScope,
// Counts, NextDue and DueReviewWindow); an explicit Focus on it still
// studies it. Pausing also takes the Topic's unanswered cards out of an
// open interleaved session, so the next card is never from a Topic that
// was just paused. Only a learner's own live top-level idea can be paused:
// anything else is ErrNotFound. Pausing twice keeps the first moment.
func (u *UserStore) SetTopicPaused(ctx context.Context, id int64, paused bool, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		at := int64(0)
		if paused {
			at = ts(now)
		}
		if err := one(tx.ExecContext(ctx, `UPDATE ideas
			SET paused_at = CASE WHEN ?1 = 0 THEN 0 WHEN paused_at != 0 THEN paused_at ELSE ?1 END
			WHERE id = ?2 AND user_id = ?3 AND parent_id IS NULL AND deleted_at = 0`, at, id, u.uid)); err != nil {
			return err
		}
		if !paused {
			return nil
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM session_items WHERE user_id = ?1 AND review_id = 0
			AND session_id IN (SELECT id FROM study_sessions WHERE user_id = ?1 AND ended_at = 0 AND scope_idea_id = 0)
			AND item_id IN (SELECT t.id FROM items t JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id
				WHERE t.user_id = ?1 AND (i.id = ?2 OR i.parent_id = ?2))`, u.uid, id)
		return err
	})
}

// DueReviews counts, per Concept (idea), the scheduled reviews due before
// the given moment: cards answered at least once whose time has come. A
// never-studied card is Queued, not due, and a card held by bridges is
// not due until its hold ends. Paused Topics are counted here (the page
// says they are paused); the caller leaves them out of a total.
func (u *UserStore) DueReviews(ctx context.Context, before time.Time) (map[int64]int, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT t.idea_id, COUNT(*)`+itemFrom+`
		WHERE t.user_id = ? AND t.deleted_at = 0 AND i.deleted_at = 0 AND t.reps > 0 AND t.due_at < ? AND`+notHeld+`
		GROUP BY t.idea_id`, u.uid, ts(before))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]int{}
	for rows.Next() {
		var id int64
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

// Neighbour is one Concept directly linked to another, with the Topic it
// sits in ("" when it is itself top-level).
type Neighbour struct {
	Idea
	Topic string
}

// Neighbourhood is a Concept's one-hop neighbourhood, grouped by how each
// neighbour relates to it.
type Neighbourhood struct {
	BuildsOn []Neighbour // what this Concept depends on
	LeadsTo  []Neighbour // what depends on this Concept
	Related  []Neighbour // linked without a direction
}

// Empty reports that the Concept has no links at all.
func (n Neighbourhood) Empty() bool { return len(n.BuildsOn)+len(n.LeadsTo)+len(n.Related) == 0 }

// All lists every neighbour once.
func (n Neighbourhood) All() []Neighbour {
	out := append([]Neighbour(nil), n.BuildsOn...)
	out = append(out, n.LeadsTo...)
	return append(out, n.Related...)
}

// neighbourhoodSQL reads only direct edges of ?2, in either direction:
// prerequisite facts, bridge cards (a bridge's Concept leads to the card
// it scaffolds), source material (the material's Concept leads to a card
// derived from it), and undirected related links. A neighbour reached two
// ways is listed once, under the most specific heading. Outline nesting is
// not a link: the page already shows a Concept's Topic.
const neighbourhoodSQL = `WITH n(kind, id) AS (
	SELECT 0, from_concept_id FROM concept_edges
		WHERE user_id = ?1 AND to_concept_id = ?2 AND relation = 'prerequisite' AND live = 1
	UNION SELECT 0, b.idea_id FROM item_bridges h
		JOIN items p ON p.id = h.parent_item_id AND p.user_id = h.user_id
		JOIN items b ON b.id = h.bridge_item_id AND b.user_id = h.user_id
		WHERE h.user_id = ?1 AND p.idea_id = ?2 AND p.deleted_at = 0 AND b.deleted_at = 0
		AND (h.ended_at = 0 OR h.end_reason = 'mastered')
	UNION SELECT 0, m.idea_id FROM items t
		JOIN learning_resources m ON m.id = t.source_material_id AND m.user_id = t.user_id
		WHERE t.user_id = ?1 AND t.idea_id = ?2 AND t.deleted_at = 0 AND m.idea_id IS NOT NULL
	UNION SELECT 1, to_concept_id FROM concept_edges
		WHERE user_id = ?1 AND from_concept_id = ?2 AND relation = 'prerequisite' AND live = 1
	UNION SELECT 1, p.idea_id FROM item_bridges h
		JOIN items p ON p.id = h.parent_item_id AND p.user_id = h.user_id
		JOIN items b ON b.id = h.bridge_item_id AND b.user_id = h.user_id
		WHERE h.user_id = ?1 AND b.idea_id = ?2 AND p.deleted_at = 0 AND b.deleted_at = 0
		AND (h.ended_at = 0 OR h.end_reason = 'mastered')
	UNION SELECT 1, t.idea_id FROM items t
		JOIN learning_resources m ON m.id = t.source_material_id AND m.user_id = t.user_id
		WHERE t.user_id = ?1 AND m.idea_id = ?2 AND t.deleted_at = 0
	UNION SELECT 2, b_id FROM idea_links WHERE user_id = ?1 AND a_id = ?2
	UNION SELECT 2, a_id FROM idea_links WHERE user_id = ?1 AND b_id = ?2
	UNION SELECT 2, to_concept_id FROM concept_edges
		WHERE user_id = ?1 AND from_concept_id = ?2 AND relation = 'related_sibling' AND live = 1
	UNION SELECT 2, from_concept_id FROM concept_edges
		WHERE user_id = ?1 AND to_concept_id = ?2 AND relation = 'related_sibling' AND live = 1
)
SELECT MIN(n.kind), i.id, COALESCE(i.parent_id, 0), i.title, i.summary, i.origin,
	(SELECT COUNT(*) FROM items t WHERE t.idea_id = i.id AND t.user_id = i.user_id AND t.deleted_at = 0),
	COALESCE(p.title, '')
FROM n JOIN ideas i ON i.id = n.id AND i.user_id = ?1
LEFT JOIN ideas p ON p.id = i.parent_id AND p.user_id = i.user_id
WHERE i.deleted_at = 0 AND i.id != ?2
GROUP BY i.id ORDER BY MIN(n.kind), i.position, i.id`

// Neighbourhood reads a Concept's direct neighbours, and nothing beyond
// one hop. Another learner's Concept has none.
func (u *UserStore) Neighbourhood(ctx context.Context, id int64) (Neighbourhood, error) {
	var out Neighbourhood
	rows, err := u.s.db.QueryContext(ctx, neighbourhoodSQL, u.uid, id)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind int
		var n Neighbour
		if err := rows.Scan(&kind, &n.ID, &n.ParentID, &n.Title, &n.Summary, &n.Origin, &n.Items, &n.Topic); err != nil {
			return out, err
		}
		switch kind {
		case 0:
			out.BuildsOn = append(out.BuildsOn, n)
		case 1:
			out.LeadsTo = append(out.LeadsTo, n)
		default:
			out.Related = append(out.Related, n)
		}
	}
	return out, rows.Err()
}
