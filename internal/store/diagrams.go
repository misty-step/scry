package store

import (
	"context"
	"time"
)

// ideaDiagramsSchema keeps at most one step diagram per idea: a
// diagram_steps_v1 spec the learner or their agent attached, validated by
// internal/studio before it is written and again when it is read. It is
// learner data (in userTables), so export and per-user restore carry it.
const ideaDiagramsSchema = `CREATE TABLE IF NOT EXISTS idea_diagrams (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, idea_id)
)`

// IdeaDiagram reads the spec stored on one of the learner's live ideas.
// An idea with none, or another learner's idea, is ErrNotFound.
func (u *UserStore) IdeaDiagram(ctx context.Context, idea int64) ([]byte, error) {
	var body string
	err := u.s.db.QueryRowContext(ctx, `SELECT d.body FROM idea_diagrams d
		JOIN ideas i ON i.id = d.idea_id AND i.user_id = d.user_id
		WHERE d.user_id = ? AND d.idea_id = ? AND i.deleted_at = 0`, u.uid, idea).Scan(&body)
	if err != nil {
		return nil, notFound(err)
	}
	return []byte(body), nil
}

// SetIdeaDiagram stores (or replaces) the spec on one of the learner's live
// ideas. The caller validates body first. Another learner's idea is
// ErrNotFound.
func (u *UserStore) SetIdeaDiagram(ctx context.Context, idea int64, body []byte, now time.Time) error {
	res, err := u.s.db.ExecContext(ctx, `INSERT INTO idea_diagrams (user_id, idea_id, body, updated_at)
		SELECT user_id, id, ?, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (user_id, idea_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
		string(body), ts(now), u.uid, idea)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RemoveIdeaDiagram deletes the spec stored on one of the learner's ideas.
// It reports ErrNotFound when there was none.
func (u *UserStore) RemoveIdeaDiagram(ctx context.Context, idea int64) error {
	res, err := u.s.db.ExecContext(ctx, `DELETE FROM idea_diagrams WHERE user_id = ? AND idea_id = ?`, u.uid, idea)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
