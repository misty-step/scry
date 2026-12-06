package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

const studioCacheSchema = `CREATE TABLE IF NOT EXISTS studio_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	fingerprint TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, idea_id, kind)
)`

func (u *UserStore) StudioCache(ctx context.Context, ideaID int64, kind, fingerprint string) ([]byte, time.Time, error) {
	var body []byte
	var expires int64
	err := u.s.db.QueryRowContext(ctx, `SELECT body, expires_at FROM studio_cache
		WHERE user_id = ? AND idea_id = ? AND kind = ? AND fingerprint = ?`, u.uid, ideaID, kind, fingerprint).Scan(&body, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, time.Time{}, nil
	}
	return body, tm(expires), err
}

func (u *UserStore) SaveStudioCache(ctx context.Context, ideaID int64, kind, fingerprint string, body []byte, expires time.Time) error {
	_, err := u.s.db.ExecContext(ctx, `INSERT INTO studio_cache (user_id, idea_id, kind, fingerprint, body, expires_at)
		SELECT user_id, id, ?, ?, ?, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (user_id, idea_id, kind) DO UPDATE SET
		fingerprint = excluded.fingerprint, body = excluded.body, expires_at = excluded.expires_at`,
		kind, fingerprint, string(body), ts(expires), u.uid, ideaID)
	return err
}

func (u *UserStore) StudioExamples(ctx context.Context, scope int64) ([]Item, error) {
	return scanItems(u.s.db.QueryContext(ctx, `SELECT `+itemCols+itemWithMaterialFrom+`
		WHERE t.user_id = ?1 AND t.deleted_at = 0 AND i.deleted_at = 0`+studyScope+`
		ORDER BY (i.id = ?3) DESC, t.exact, t.id LIMIT 3`, u.uid, nil, scope))
}
