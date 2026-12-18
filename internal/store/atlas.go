package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"scry/internal/atlas"
)

// Keep empty topics in the queue. A root with children is itself a concept
// only if it holds cards directly. Keep all card text out of the grid.
// Scan a learner's ideas once, then seek each root and count by key. Without
// CROSS JOIN SQLite can scan the learner's whole library once per root.
const atlasSQL = `SELECT r.id,r.title,r.topic_focus,p.idea_id IS NOT NULL,
 i.id,i.title,i.created_at,coalesce(c.cards,0),CASE WHEN coalesce(c.cards,0)=0 THEN 1 ELSE ` + conceptStateSQL + ` END
 FROM ideas i CROSS JOIN ideas r ON r.user_id=i.user_id AND r.id=coalesce(i.parent_id,i.id)
 LEFT JOIN paused_topics p ON p.user_id=r.user_id AND p.idea_id=r.id
 LEFT JOIN concept_counts c ON c.user_id=i.user_id AND c.idea_id=i.id
 WHERE i.user_id=?1 AND i.deleted_at=0 AND r.deleted_at=0 AND r.parent_id IS NULL
 AND (i.id<>r.id OR c.cards>0 OR NOT EXISTS(
 SELECT 1 FROM ideas k WHERE k.user_id=i.user_id AND k.parent_id=r.id AND k.deleted_at=0))
 AND (?2=0 OR r.id=?2)
 ORDER BY r.id,i.position,i.id`

func (u *UserStore) Atlas(ctx context.Context, q atlas.Query, created, now time.Time) (atlas.Result, error) {
	var empty atlas.Result
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return empty, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, atlasSQL, u.uid, q.Topic)
	if err != nil {
		return empty, err
	}
	defer rows.Close()
	var topics []atlas.Topic
	start := ts(created)
	for rows.Next() {
		var t atlas.Topic
		var c atlas.Concept
		if err := rows.Scan(&t.ID, &t.Name, &t.Focus, &t.Paused, &c.ID, &c.Name, &c.Added, &c.Cards, &c.Stage); err != nil {
			return empty, err
		}
		// Imported histories and the seeded user may predate account creation.
		if c.Added > 0 {
			start = min(start, c.Added)
		}
		if len(topics) == 0 || topics[len(topics)-1].ID != t.ID {
			topics = append(topics, t)
		}
		last := &topics[len(topics)-1]
		last.Concepts = append(last.Concepts, c)
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}
	out, ids := atlas.Index(topics, q, start, ts(now))
	if out.Selected != nil && !q.Currents && !q.Priority && q.Concept == 0 {
		out.Neighbor, err = u.atlasNeighbor(ctx, tx, out.Selected)
		if err != nil {
			return empty, err
		}
	}
	if len(ids) == 0 {
		return out, nil
	}
	// Seek only selected concepts. The join order lets SQLite walk the
	// existing card and scored-review indexes in chronological order without
	// sorting or materializing the learner's full history.
	selected, err := json.Marshal(ids)
	if err != nil {
		return empty, err
	}
	// Reuse the exact fallback for both the aggregate and its complement.
	const stability = `coalesce(d.stability,CASE WHEN t.direct_reviewed_at=r.at THEN t.direct_stability
 WHEN t.direct_reviewed_at=0 AND t.last_review=r.at AND t.verification_deadline=0 THEN t.stability ELSE 0 END)`
	if q.Without {
		// Only the latest scored review can supply an estimate now.
		rows, err := tx.QueryContext(ctx, `SELECT t.id,t.idea_id,coalesce(i.parent_id,i.id),i.title,r.id IS NULL
 FROM ideas i NOT INDEXED
 CROSS JOIN items t INDEXED BY items_idea ON t.idea_id=i.id AND t.user_id=i.user_id
 LEFT JOIN reviews r ON r.id=(SELECT id FROM reviews INDEXED BY reviews_study_latest
    WHERE item_id=t.id AND user_id=t.user_id AND practice=0 AND at<=?3 ORDER BY at DESC,id DESC LIMIT 1)
 LEFT JOIN direct_transitions d ON d.user_id=r.user_id AND d.review_id=r.id
 WHERE i.user_id=?1 AND i.id IN (SELECT value FROM json_each(?2))
 AND t.deleted_at=0 AND (?4=0 OR t.id=?4) AND `+stability+`<=0
 ORDER BY i.id,t.id`, u.uid, string(selected), ts(now), q.Card)
		if err != nil {
			return empty, err
		}
		defer rows.Close()
		for rows.Next() {
			var t atlas.Trace
			if err := rows.Scan(&t.ID, &t.Concept, &t.Topic, &t.Name, &t.Unreviewed); err != nil {
				return empty, err
			}
			out.History.WithoutEstimate(t)
		}
		if err := rows.Err(); err != nil {
			return empty, err
		}
		return u.atlasPrompts(ctx, tx, out)
	}
	// Stream one card at a time. A missing historical transition stays a
	// gap. Only the matching last direct review can use a stored snapshot.
	rs, err := tx.QueryContext(ctx, `SELECT t.id,t.idea_id,coalesce(i.parent_id,i.id),i.title,r.at,r.verdict,`+stability+`
 FROM ideas i NOT INDEXED
 CROSS JOIN items t INDEXED BY items_idea ON t.idea_id=i.id AND t.user_id=i.user_id
 CROSS JOIN reviews r INDEXED BY reviews_study_latest ON r.user_id=t.user_id AND r.item_id=t.id
 LEFT JOIN direct_transitions d ON d.user_id=r.user_id AND d.review_id=r.id
 WHERE i.user_id=?1 AND i.id IN (SELECT value FROM json_each(?2))
 AND t.deleted_at=0 AND r.practice=0 AND r.at<=?3 AND (?4=0 OR t.id=?4)
 ORDER BY i.id,t.id,r.at,r.id`, u.uid, string(selected), ts(now), q.Card)
	if err != nil {
		return empty, err
	}
	defer rs.Close()
	var trace atlas.Trace
	for rs.Next() {
		var t atlas.Trace
		var v atlas.Review
		if err := rs.Scan(&t.ID, &t.Concept, &t.Topic, &t.Name, &v.At, &v.Verdict, &v.Stability); err != nil {
			return empty, err
		}
		if trace.ID != t.ID {
			out.History.Add(trace, 1)
			trace = t
		}
		trace.Events = append(trace.Events, v)
	}
	if err := rs.Err(); err != nil {
		return empty, err
	}
	out.History.Add(trace, 1)
	if q.Card != 0 && len(out.History.Traces) > 0 {
		out.Cards = 1
	}
	return u.atlasPrompts(ctx, tx, out)
}

// Read only the visible page of questions in the same learner snapshot.
// Unreviewed prompts require a separate, explicit request. Never send answers.
func (u *UserStore) atlasPrompts(ctx context.Context, tx *sql.Tx, out atlas.Result) (atlas.Result, error) {
	var empty atlas.Result
	traces := out.History.Traces
	if len(traces) == 0 {
		return out, nil
	}
	page := make([]int64, len(traces))
	for i, t := range traces {
		page[i] = t.ID
	}
	encoded, err := json.Marshal(page)
	if err != nil {
		return empty, err
	}
	labels, err := tx.QueryContext(ctx, `SELECT j.key, t.prompt FROM json_each(?1) j
 CROSS JOIN items t ON t.id=j.value WHERE t.user_id=?2 AND t.deleted_at=0`, string(encoded), u.uid)
	if err != nil {
		return empty, err
	}
	defer labels.Close()
	for labels.Next() {
		var i int
		var prompt string
		if err := labels.Scan(&i, &prompt); err != nil {
			return empty, err
		}
		traces[i].Prompt = prompt
	}
	if err := labels.Err(); err != nil {
		return empty, err
	}
	return out, nil
}

// Bound the search to the concepts on the visible page. Seek both ends of
// symmetric links, skipping prerequisites, deleted ideas and paused topics.
func (u *UserStore) atlasNeighbor(ctx context.Context, tx *sql.Tx, t *atlas.Topic) (*atlas.Neighbor, error) {
	source := make([]int64, 0, len(t.Concepts))
	for _, c := range t.Concepts {
		source = append(source, c.ID)
	}
	ids, err := json.Marshal(source)
	if err != nil {
		return nil, err
	}
	var n atlas.Neighbor
	err = tx.QueryRowContext(ctx, `WITH links(src,dst) AS (
 SELECT j.value,e.to_concept_id FROM json_each(?2) j CROSS JOIN concept_edges e
 WHERE e.user_id=?1 AND e.relation='related_sibling' AND e.live=1 AND e.from_concept_id=j.value
 UNION ALL
 SELECT j.value,e.from_concept_id FROM json_each(?2) j CROSS JOIN concept_edges e INDEXED BY edges_to
 WHERE e.user_id=?1 AND e.relation='related_sibling' AND e.live=1 AND e.to_concept_id=j.value)
 SELECT r.id,a.title,b.title,r.title FROM links l
 CROSS JOIN ideas a ON a.id=l.src AND a.user_id=?1 AND a.deleted_at=0
 CROSS JOIN ideas b ON b.id=l.dst AND b.user_id=?1 AND b.deleted_at=0
 CROSS JOIN ideas r ON r.id=coalesce(b.parent_id,b.id) AND r.user_id=?1 AND r.parent_id IS NULL AND r.deleted_at=0
 WHERE r.id<>?3 AND NOT EXISTS(SELECT 1 FROM paused_topics p WHERE p.user_id=?1 AND p.idea_id=r.id)
 LIMIT 1`, u.uid, string(ids), t.ID).Scan(&n.Topic, &n.From, &n.To, &n.Name)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &n, nil
}
