package store

import (
	"context"
	"database/sql"
	"time"

	"scry/internal/atlas"
)

// Keep empty topics in the queue. A root with children is itself a concept
// only if it holds cards directly. Never transfer prompts, answers or notes.
const atlasSQL = `SELECT r.id,r.title,r.topic_focus,p.idea_id IS NOT NULL,
 i.id,i.title,i.created_at,coalesce(c.cards,0),coalesce(c.state,1)
 FROM ideas i JOIN ideas r ON r.user_id=i.user_id AND r.id=coalesce(i.parent_id,i.id)
 LEFT JOIN paused_topics p ON p.user_id=r.user_id AND p.idea_id=r.id
 LEFT JOIN concept_standing c ON c.user_id=i.user_id AND c.idea_id=i.id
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
	if len(ids) == 0 {
		return out, nil
	}
	// Stream one card at a time. A missing historical transition stays a
	// gap. Only the matching last direct review can use a stored snapshot.
	rs, err := tx.QueryContext(ctx, `SELECT t.id,t.idea_id,coalesce(i.parent_id,i.id),i.title,r.at,r.verdict,
 coalesce(d.stability,CASE WHEN t.direct_reviewed_at=r.at THEN t.direct_stability
 WHEN t.direct_reviewed_at=0 AND t.last_review=r.at AND t.verification_deadline=0 THEN t.stability ELSE 0 END)
 FROM items t JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
 JOIN reviews r ON r.user_id=t.user_id AND r.item_id=t.id
 LEFT JOIN direct_transitions d ON d.user_id=r.user_id AND d.review_id=r.id
 WHERE t.user_id=?1 AND t.deleted_at=0 AND r.practice=0 AND r.at<=?2
 AND (?3=0 OR coalesce(i.parent_id,i.id)=?3) AND (?4=0 OR t.idea_id=?4) AND (?5=0 OR t.id=?5)
 ORDER BY t.id,r.at,r.id`, u.uid, ts(now), q.Topic, q.Concept, q.Card)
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
		if !ids[t.Concept] {
			continue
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
	return out, nil
}
