package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"
)

// ConsolidateSections moves selected outline sections into their parent concept.
// Explicit membership is preserved: consolidating sections never creates variants.
func (u *UserStore) ConsolidateSections(ctx context.Context, destination int64, sections []int64, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error { return u.consolidateSections(ctx, tx, destination, sections, now) })
}
func (u *UserStore) consolidateSections(ctx context.Context, tx *sql.Tx, destination int64, sections []int64, now time.Time) error {
	if len(sections) == 0 {
		return errors.New("select sections to consolidate")
	}
	encoded, err := json.Marshal(sections)
	if err != nil {
		return err
	}
	ids := string(encoded)
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM ideas child JOIN ideas parent ON parent.id=child.parent_id
 WHERE child.user_id=?1 AND parent.user_id=?1 AND parent.id=?2 AND child.id IN(SELECT value FROM json_each(?3))
 AND parent.deleted_at=0 AND child.deleted_at=0`, u.uid, destination, ids).Scan(&count); err != nil {
		return err
	}
	if count != len(sections) {
		return ErrNotFound
	}
	return u.mergeValidated(ctx, tx, destination, sections, ids, now)
}

// MergeConcepts also accepts fragments that live outside the destination's outline.
func (u *UserStore) MergeConcepts(ctx context.Context, destination int64, sources []int64, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		dest, err := u.idea(ctx, tx, destination)
		if err != nil {
			return err
		}
		encoded, err := json.Marshal(sources)
		if err != nil {
			return err
		}
		ids := string(encoded)
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM ideas WHERE user_id=? AND deleted_at=0 AND id<>? AND id IN(SELECT value FROM json_each(?))`, u.uid, destination, ids).Scan(&count); err != nil {
			return err
		}
		if count == 0 || count != len(sources) {
			return ErrNotFound
		}
		// Keep the remaining outline at its supported two levels. If the destination
		// absorbs its own parent it takes the parent's place at the root.
		parent := dest.ParentID
		if slices.Contains(sources, parent) {
			if _, err := tx.ExecContext(ctx, "UPDATE ideas SET parent_id=NULL WHERE user_id=? AND id=?", u.uid, destination); err != nil {
				return err
			}
			parent = 0
		}
		if parent == 0 {
			parent = destination
		}
		if _, err := tx.ExecContext(ctx, `UPDATE ideas SET parent_id=? WHERE user_id=? AND parent_id IN(SELECT value FROM json_each(?)) AND id NOT IN(SELECT value FROM json_each(?))`, parent, u.uid, ids, ids); err != nil {
			return err
		}
		return u.mergeValidated(ctx, tx, destination, sources, ids, now)
	})
}

func (u *UserStore) mergeValidated(ctx context.Context, tx *sql.Tx, destination int64, sections []int64, ids string, now time.Time) error {
	// Removing internal edges before testing the redirected ones avoids transient cycles.
	const changed = `user_id=?1 AND (from_concept_id IN(SELECT value FROM json_each(?2)) OR to_concept_id IN(SELECT value FROM json_each(?2)))`
	rows, err := tx.QueryContext(ctx, `SELECT from_concept_id,to_concept_id,relation,confidence FROM concept_edges WHERE `+changed, u.uid, ids)
	if err != nil {
		return err
	}
	type edge struct {
		from, to   int64
		kind       Relation
		confidence float64
	}
	var edges []edge
	for rows.Next() {
		var e edge
		if err := rows.Scan(&e.from, &e.to, &e.kind, &e.confidence); err != nil {
			rows.Close()
			return err
		}
		edges = append(edges, e)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM concept_edges WHERE "+changed, u.uid, ids); err != nil {
		return err
	}
	redirect := map[int64]bool{}
	for _, id := range sections {
		redirect[id] = true
	}
	for _, e := range edges {
		if redirect[e.from] {
			e.from = destination
		}
		if redirect[e.to] {
			e.to = destination
		}
		if e.from == e.to {
			continue
		}
		if e.kind == RelatedSibling && e.from > e.to {
			e.from, e.to = e.to, e.from
		}
		if e.kind == Prerequisite {
			if err := u.checkPrerequisite(ctx, tx, e.from, e.to); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO concept_edges(user_id,from_concept_id,to_concept_id,relation,confidence,live)
 SELECT ?1,a.id,b.id,?4,?5,a.deleted_at=0 AND b.deleted_at=0 FROM ideas a,ideas b WHERE a.user_id=?1 AND b.user_id=?1 AND a.id=?2 AND b.id=?3
 ON CONFLICT(user_id,relation,from_concept_id,to_concept_id) DO UPDATE SET confidence=max(confidence,excluded.confidence)`, u.uid, e.from, e.to, e.kind, e.confidence)
		if err != nil {
			return err
		}
	}
	// Preserve lateral links from older libraries as well as typed edges.
	for _, q := range []string{
		`WITH mapped(a,b) AS (SELECT CASE WHEN a_id IN(SELECT value FROM json_each(?3)) THEN ?2 ELSE a_id END,
 CASE WHEN b_id IN(SELECT value FROM json_each(?3)) THEN ?2 ELSE b_id END FROM idea_links WHERE user_id=?1 AND
 (a_id IN(SELECT value FROM json_each(?3)) OR b_id IN(SELECT value FROM json_each(?3))))
 INSERT OR IGNORE INTO idea_links SELECT ?1,min(a,b),max(a,b) FROM mapped WHERE a<>b`,
		`DELETE FROM idea_links WHERE user_id=?1 AND (a_id IN(SELECT value FROM json_each(?3)) OR b_id IN(SELECT value FROM json_each(?3)))`,
		`UPDATE variant_groups SET idea_id=?2 WHERE user_id=?1 AND idea_id IN(SELECT value FROM json_each(?3))`,
		`UPDATE items SET idea_id=?2 WHERE user_id=?1 AND idea_id IN(SELECT value FROM json_each(?3))`,
	} {
		if _, err := tx.ExecContext(ctx, q, u.uid, destination, ids); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE ideas SET deleted_at=?2 WHERE user_id=?1 AND id IN(SELECT value FROM json_each(?3))`, u.uid, ts(now), ids)
	if err != nil {
		return err
	}
	var violated bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&violated); err != nil {
		return err
	}
	if violated {
		return errors.New("foreign key violation during consolidation")
	}
	return nil
}
