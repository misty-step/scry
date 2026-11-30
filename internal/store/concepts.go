package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// ErrDuplicateMaterial means an edit would duplicate another material on
// the same idea. Keep both IDs intact instead of silently merging them.
var ErrDuplicateMaterial = errors.New("that study material is already on this idea")

var ErrConceptExists = errors.New("an idea with that title already exists; attach materials to it instead")

type IdeaConnections struct {
	Materials []Resource // zero ID attaches; nonzero ID replaces that material in place
	Link      []int64
	Unlink    []int64
}

// CreateConcept starts an idea with study material, without a placeholder card.
func (u *UserStore) CreateConcept(ctx context.Context, title, summary string, changes IdeaConnections, now time.Time) (int64, error) {
	var id int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var made bool
		var err error
		id, made, err = u.ensureIdea(ctx, tx, 0, title, summary, "agent", now)
		if err != nil {
			return err
		}
		if !made {
			return ErrConceptExists
		}
		return u.changeIdeaConnections(ctx, tx, id, changes, now)
	})
	return id, err
}

func (u *UserStore) ChangeIdeaConnections(ctx context.Context, id int64, changes IdeaConnections, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		if _, err := u.idea(ctx, tx, id); err != nil {
			return err
		}
		return u.changeIdeaConnections(ctx, tx, id, changes, now)
	})
}

func (u *UserStore) changeIdeaConnections(ctx context.Context, tx *sql.Tx, id int64, changes IdeaConnections, now time.Time) error {
	for _, r := range changes.Materials {
		if r.ID == 0 {
			if err := u.attachMaterial(ctx, tx, id, r, now); err != nil {
				return err
			}
			continue
		}
		var existing int64
		if err := tx.QueryRowContext(ctx, `SELECT id FROM learning_resources
			WHERE user_id = ? AND idea_id = ? AND id = ?`, u.uid, id, r.ID).Scan(&existing); err != nil {
			return notFound(err)
		}
		var duplicate bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM learning_resources
			WHERE user_id = ? AND idea_id = ? AND id != ? AND kind = ? AND title = ? AND url = ? AND body = ?)`,
			u.uid, id, r.ID, r.Kind, r.Title, r.URL, r.Body).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrDuplicateMaterial
		}
		if _, err := tx.ExecContext(ctx, `UPDATE learning_resources SET kind = ?, title = ?, url = ?, body = ?
			WHERE user_id = ? AND idea_id = ? AND id = ?`, r.Kind, r.Title, r.URL, r.Body, u.uid, id, r.ID); err != nil {
			return err
		}
	}
	for _, target := range changes.Link {
		if _, err := u.idea(ctx, tx, target); err != nil {
			return err
		}
		if err := u.link(ctx, tx, id, target); err != nil {
			return err
		}
	}
	for _, target := range changes.Unlink {
		if _, err := u.idea(ctx, tx, target); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM idea_links WHERE user_id = ? AND a_id = ? AND b_id = ?`, u.uid, min(id, target), max(id, target)); err != nil {
			return err
		}
	}
	return nil
}

func (u *UserStore) attachMaterial(ctx context.Context, tx *sql.Tx, id int64, r Resource, now time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO learning_resources (user_id, idea_id, kind, title, url, body, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, idea_id, kind, title, url, body) WHERE idea_id IS NOT NULL DO NOTHING`,
		u.uid, id, r.Kind, r.Title, r.URL, r.Body, ts(now))
	return err
}

// ConceptFacts are deliberately schedule facts, not a mastery score.
type ConceptFacts struct {
	Reviewed, Due, Held int
}

func (u *UserStore) ConceptSchedule(ctx context.Context, dueBefore time.Time) (map[int64]ConceptFacts, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT t.idea_id, SUM(t.reps > 0),
		SUM(t.due_at < ? AND `+notHeld+`), SUM(NOT (`+notHeld+`)) FROM items t JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id
		WHERE t.user_id = ? AND t.deleted_at = 0 AND i.deleted_at = 0 GROUP BY t.idea_id`, ts(dueBefore), u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]ConceptFacts{}
	for rows.Next() {
		var id int64
		var f ConceptFacts
		if err := rows.Scan(&id, &f.Reviewed, &f.Due, &f.Held); err != nil {
			return nil, err
		}
		out[id] = f
	}
	return out, rows.Err()
}

// ConceptEdge is an explicit related-idea link. Parent/child relationships
// are already available from the outline; neither implies a prerequisite direction.
type ConceptEdge struct{ A, B int64 }

func (u *UserStore) ConceptEdges(ctx context.Context) ([]ConceptEdge, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT l.a_id, l.b_id FROM idea_links l
		JOIN ideas a ON a.id = l.a_id AND a.user_id = l.user_id
		JOIN ideas b ON b.id = l.b_id AND b.user_id = l.user_id
		WHERE l.user_id = ? AND a.deleted_at = 0 AND b.deleted_at = 0 ORDER BY l.a_id, l.b_id`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var edges []ConceptEdge
	for rows.Next() {
		var e ConceptEdge
		if err := rows.Scan(&e.A, &e.B); err != nil {
			return nil, err
		}
		edges = append(edges, e)
	}
	return edges, rows.Err()
}

func (u *UserStore) sourceIdea(ctx context.Context, tx *sql.Tx, materialID int64) (int64, string, error) {
	var id int64
	var title string
	err := tx.QueryRowContext(ctx, `SELECT i.id, i.title FROM learning_resources r
		JOIN ideas i ON i.id = r.idea_id AND i.user_id = r.user_id
		WHERE r.id = ? AND r.user_id = ? AND i.deleted_at = 0`, materialID, u.uid).Scan(&id, &title)
	return id, title, notFound(err)
}
