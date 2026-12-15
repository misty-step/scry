package store

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"math"

	"scry/internal/srs"
)

//go:embed topology.sql
var topologySchema string

const baselineBackfill = `UPDATE items AS t SET direct_stability=stability, direct_due_at=due_at,
 direct_reviewed_at=last_review, direct_verdict=COALESCE((SELECT verdict FROM reviews
 WHERE item_id=t.id AND user_id=t.user_id AND practice=0 ORDER BY id DESC LIMIT 1),'')
 WHERE reps>0 AND direct_reviewed_at=0`

func (s *Store) migrateCreditMetadata() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version >= 3 {
		return err
	}
	_, err = tx.Exec(`ALTER TABLE implicit_credits ADD COLUMN concept_id INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE implicit_credits ADD COLUMN concept_title TEXT NOT NULL DEFAULT '';
 ALTER TABLE implicit_credits ADD COLUMN relation TEXT NOT NULL DEFAULT '';
 PRAGMA user_version=3`)
	if err != nil {
		return err
	}
	return tx.Commit()
}

type CreditFeedback struct {
	ConceptID int64   `json:"conceptId"`
	Title     string  `json:"title"`
	Relation  string  `json:"relation"`
	DeltaDays float64 `json:"deltaDays"`
}

// CreditFeedback reports the largest applied item gain for each concept.
func (u *UserStore) CreditFeedback(ctx context.Context, review int64) ([]CreditFeedback, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT concept_id,concept_title,relation,max(applied_delta)
 FROM implicit_credits WHERE user_id=? AND source_review_id=? AND applied_delta>0 AND concept_id<>0
 GROUP BY concept_id,concept_title,relation ORDER BY concept_title,concept_id`, u.uid, review)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CreditFeedback{}
	for rows.Next() {
		var c CreditFeedback
		if err := rows.Scan(&c.ConceptID, &c.Title, &c.Relation, &c.DeltaDays); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) migrateTopology() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version >= 2 {
		return err
	}
	if _, err = tx.Exec(topologySchema); err != nil {
		return err
	}
	// Maintain the eligibility indexes on edits, including trash/restore of a bridge's concept.
	refresh := `UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT` + notHeld + `)`
	for _, trigger := range []struct{ name, event, parents string }{
		{"add", "AFTER INSERT ON item_bridges", "NEW.parent_item_id"},
		{"end", "AFTER UPDATE OF ended_at ON item_bridges", "NEW.parent_item_id"},
		{"remove", "AFTER DELETE ON item_bridges", "OLD.parent_item_id"},
		{"card", "AFTER UPDATE OF deleted_at,idea_id ON items", "SELECT parent_item_id FROM item_bridges WHERE bridge_item_id=NEW.id"},
		{"concept", "AFTER UPDATE OF deleted_at ON ideas", "SELECT b.parent_item_id FROM items c JOIN item_bridges b ON b.bridge_item_id=c.id WHERE c.idea_id=NEW.id"},
	} {
		if _, err = tx.Exec("CREATE TRIGGER topology_hold_" + trigger.name + " " + trigger.event + " BEGIN " + refresh + " WHERE id IN (" + trigger.parents + "); END"); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(refresh + " WHERE id IN (SELECT parent_item_id FROM item_bridges)"); err != nil {
		return err
	}
	if _, err = tx.Exec(baselineBackfill + "; PRAGMA user_version=2"); err != nil {
		return err
	}
	return tx.Commit()
}

type Relation string

const (
	Prerequisite   Relation = "prerequisite"
	RelatedSibling Relation = "related_sibling"
)

var ErrPrerequisiteCycle = errors.New("prerequisite cycle")

// SetConceptEdge edits one fact. BEGIN IMMEDIATE serializes reachability and insertion.
func (u *UserStore) SetConceptEdge(ctx context.Context, from, to int64, kind Relation, confidence float64) error {
	return u.tx(ctx, func(tx *sql.Tx) error { return u.setConceptEdge(ctx, tx, from, to, kind, confidence) })
}
func (u *UserStore) setConceptEdge(ctx context.Context, tx *sql.Tx, from, to int64, kind Relation, confidence float64) error {
	if kind == Prerequisite && from == to {
		return ErrPrerequisiteCycle
	}
	if kind == RelatedSibling && from > to {
		from, to = to, from
	}
	if kind == Prerequisite {
		if err := u.checkPrerequisite(ctx, tx, from, to); err != nil {
			return err
		}
	}
	err := one(tx.ExecContext(ctx, `INSERT INTO concept_edges(user_id,from_concept_id,to_concept_id,relation,confidence)
 SELECT ?1,a.id,b.id,?4,?5 FROM ideas a,ideas b WHERE a.user_id=?1 AND b.user_id=?1
 AND a.id=?2 AND b.id=?3 AND a.deleted_at=0 AND b.deleted_at=0
 ON CONFLICT(user_id,relation,from_concept_id,to_concept_id) DO UPDATE SET confidence=excluded.confidence`, u.uid, from, to, kind, confidence))
	if err == nil && kind == RelatedSibling {
		return u.link(ctx, tx, from, to)
	}
	return err
}

func (u *UserStore) checkPrerequisite(ctx context.Context, tx *sql.Tx, from, to int64) error {
	var cycle bool
	err := tx.QueryRowContext(ctx, `WITH RECURSIVE downstream(id) AS (VALUES(?1) UNION
 SELECT to_concept_id FROM concept_edges JOIN downstream ON from_concept_id=id
 WHERE user_id=?2 AND relation='prerequisite') SELECT EXISTS(SELECT 1 FROM downstream WHERE id=?3)`, to, u.uid, from).Scan(&cycle)
	if err != nil {
		return err
	}
	if cycle {
		return ErrPrerequisiteCycle
	}
	return nil
}

// GroupVariants assigns explicit alternate phrasings within a single live concept.
func (u *UserStore) GroupVariants(ctx context.Context, concept int64, items ...int64) (int64, error) {
	var group int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var err error
		group, err = u.groupVariants(ctx, tx, concept, items)
		return err
	})
	return group, err
}

func (u *UserStore) groupVariants(ctx context.Context, tx *sql.Tx, concept int64, items []int64) (int64, error) {
	seen := map[int64]bool{}
	res, err := tx.ExecContext(ctx, `INSERT INTO variant_groups(user_id,idea_id) SELECT user_id,id FROM ideas WHERE user_id=? AND id=? AND deleted_at=0`, u.uid, concept)
	if err = one(res, err); err != nil {
		return 0, err
	}
	group, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	for _, id := range items {
		if err := one(tx.ExecContext(ctx, `UPDATE items SET variant_group_id=? WHERE user_id=? AND idea_id=? AND id=? AND deleted_at=0`, group, u.uid, concept, id)); err != nil {
			return 0, err
		}
		seen[id] = true
	}
	if len(seen) < 2 {
		return 0, errors.New("need two distinct variants")
	}
	return group, nil
}

const unburied = ` NOT EXISTS(SELECT 1 FROM session_variant_burials b WHERE b.user_id=t.user_id
 AND b.session_id=si.session_id AND b.variant_group_id=t.variant_group_id)`

const proven = `direct_verdict='right' AND topology_held=0 AND deleted_at=0`

// Each expansion serializes at most eight indexed neighbors. json_each lets
// SQLite consume that small ordered page inside a recursive term. Materialize
// candidates once so overlapping paths cannot repeat target lookups at apply.
const targetsSQL = `
 WITH RECURSIVE paths(concept, weight, hop) AS (
   VALUES (?2, 1.0, 0)
   UNION ALL
   SELECT json_extract(edge.value, '$[0]'),
          p.weight * json_extract(edge.value, '$[1]'), p.hop + 1
   FROM paths p CROSS JOIN json_each((
     SELECT json_group_array(json_array(from_concept_id, confidence))
     FROM (
       SELECT from_concept_id, confidence
       FROM concept_edges INDEXED BY incoming_prerequisites
       WHERE user_id = ?1 AND to_concept_id = p.concept AND relation = 'prerequisite' AND live = 1
       ORDER BY confidence DESC, from_concept_id LIMIT 8
     )
   )) edge
   WHERE p.hop < 2
 ), candidates(id, weight) AS MATERIALIZED (
   SELECT (SELECT id FROM items INDEXED BY proven_foundations
           WHERE user_id = ?1 AND idea_id = concept AND ` + proven + `
           ORDER BY direct_due_at, id LIMIT 1),
          weight * CASE hop WHEN 1 THEN 0.20 ELSE 0.06 END
   FROM paths WHERE hop > 0
   UNION ALL
   SELECT id, 0.50 FROM (
     SELECT id FROM items INDEXED BY proven_variants
     WHERE user_id = ?1 AND variant_group_id = ?3 AND id <> ?4 AND ` + proven + `
     ORDER BY id LIMIT 8
   )
 ), winners AS (
   SELECT id, max(weight) weight FROM candidates
   WHERE id IS NOT NULL AND id <> ?4 GROUP BY id
 )
 SELECT t.id, w.weight, t.stability, t.direct_stability,
        t.direct_reviewed_at, t.direct_due_at, t.direct_retention, t.idea_id, i.title,
 CASE WHEN t.idea_id=?2 THEN 'same_concept_variant' ELSE 'prerequisite' END
 FROM winners w CROSS JOIN items t ON t.id = w.id JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id WHERE w.weight > 0`

func (u *UserStore) propagate(ctx context.Context, tx *sql.Tx, r Review, concept int64, group sql.NullInt64, gain float64) error {
	if group.Valid && r.SessionID != 0 {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO session_variant_burials VALUES(?,?,?)`, u.uid, r.SessionID, group); err != nil {
			return err
		}
	}
	if gain <= 0 {
		return nil
	}
	rows, err := tx.StmtContext(ctx, u.s.creditTargets).QueryContext(ctx, u.uid, concept, group, r.ItemID)
	if err != nil {
		return err
	}
	var effects []ImplicitCredit
	defer rows.Close()
	for rows.Next() {
		var e ImplicitCredit
		var weight, before, direct, retention float64
		var at, due int64
		if err := rows.Scan(&e.ItemID, &weight, &before, &direct, &at, &due, &retention, &e.ConceptID, &e.Title, &e.Relation); err != nil {
			return err
		}
		e.Stability, e.DueAt, e.Deadline = srs.ImplicitSchedule(before, direct, weight*gain, retention, at, due)
		e.Delta = e.Stability - before
		if e.Delta < 0 {
			return fmt.Errorf("item %d exceeds its direct stability cap", e.ItemID)
		}
		effects = append(effects, e)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}
	return u.applyCredits(ctx, tx, r, effects)
}

func (u *UserStore) applyCredits(ctx context.Context, tx *sql.Tx, r Review, effects []ImplicitCredit) error {
	if len(effects) == 0 {
		return nil
	}
	insert := tx.StmtContext(ctx, u.s.insertCredit)
	stability := tx.StmtContext(ctx, u.s.stabilityOnly)
	apply := tx.StmtContext(ctx, u.s.applyCredit)
	for _, e := range effects {
		if err := one(insert.ExecContext(ctx, u.uid, r.ID, e.ItemID, e.Delta, e.Stability, e.DueAt, ts(r.At), e.Deadline, e.ConceptID, e.Title, e.Relation)); err != nil {
			return err
		}
		// Fractional credit often leaves both dates unchanged. Avoid
		// rewriting every due-date index in that case, including on replay.
		res, err := stability.ExecContext(ctx, e.Stability, e.DueAt, e.Deadline, e.ItemID, u.uid)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil {
			return err
		} else if n == 0 {
			if err := one(apply.ExecContext(ctx, e.Stability, e.DueAt, e.Deadline, e.ItemID, u.uid)); err != nil {
				return err
			}
		}
	}
	return nil
}

const insertCreditSQL = `INSERT INTO implicit_credits SELECT ?1,?2,id,?4,?5,?6,?7,?8,?9,?10,?11 FROM items WHERE user_id=?1 AND id=?3`
const stabilityOnlySQL = `UPDATE items SET stability=?1 WHERE id=?4 AND user_id=?5 AND due_at=max(?2,snoozed_until) AND verification_deadline=?3`
const applyCreditSQL = `UPDATE items SET stability=?1,due_at=max(?2,snoozed_until),verification_deadline=?3 WHERE id=?4 AND user_id=?5`

func (u *UserStore) directTransition(ctx context.Context, tx *sql.Tx, r Review, next srs.State, archived *ReviewEvent) error {
	var before float64
	var concept int64
	var group sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT stability,idea_id,variant_group_id FROM items WHERE user_id=? AND id=?`, u.uid, r.ItemID).Scan(&before, &concept, &group); err != nil {
		return err
	}
	retention := srs.Retention
	if archived != nil {
		retention = archived.Retention
	}
	proof := r.Verdict
	if r.Reveal {
		proof = ""
	}
	if _, err := tx.StmtContext(ctx, u.s.updateSchedule).ExecContext(ctx, ts(next.Due), next.Stability, next.Difficulty, next.Reps, next.Lapses, ts(next.Last), r.ItemID, u.uid, proof, retention); err != nil {
		return err
	}
	var buried sql.NullInt64
	if archived != nil {
		buried = archived.BuriedGroup
		if buried.Valid {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO session_variant_burials VALUES(?,?,?)`, u.uid, r.SessionID, buried); err != nil {
				return err
			}
		}
		if err := u.applyCredits(ctx, tx, r, archived.Credits); err != nil {
			return err
		}
	} else if r.Verdict == srs.Right && !r.Reveal {
		if r.SessionID != 0 {
			buried = group
		}
		if err := u.propagate(ctx, tx, r, concept, group, math.Max(0, next.Stability-before)); err != nil {
			return err
		}
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO direct_transitions VALUES(?,?,?,?,?,?,?,?,?,?)`, u.uid, r.ID, next.Stability, next.Difficulty, next.Reps, next.Lapses, ts(next.Last), ts(next.Due), retention, buried)
	return err
}
