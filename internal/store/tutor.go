package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

const tutorUsageSchema = `CREATE TABLE IF NOT EXISTS tutor_usage (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	month TEXT NOT NULL,
	tokens INTEGER NOT NULL,
	micros INTEGER NOT NULL,
	PRIMARY KEY (user_id, month)
)`

const tutorPauseSchema = `CREATE TABLE IF NOT EXISTS tutor_paused_days (day TEXT PRIMARY KEY)`

func (s *Store) TutorPaused(ctx context.Context, now time.Time) (bool, error) {
	var paused bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM tutor_paused_days WHERE day = ?)`, now.UTC().Format("2006-01-02")).Scan(&paused)
	return paused, err
}

const tutorCacheSchema = `CREATE TABLE IF NOT EXISTS tutor_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	concept_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	content_hash TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (concept_id, content_hash)
)`

// AdmitTutor charges the maximum cost before dispatch, including on an
// ambiguous provider failure. The first write serializes admission before reading usage.
func (u *UserStore) AdmitTutor(ctx context.Context, now time.Time, tokens, regular, cheap, maxTokens, maxMicros int64) (bool, bool, error) {
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, false, err
	}
	defer tx.Rollback()
	utc := now.UTC()
	month := utc.Format("2006-01")
	if _, err := tx.ExecContext(ctx, `INSERT INTO tutor_usage VALUES (?, ?, 0, 0)
		ON CONFLICT DO NOTHING`, u.uid, month); err != nil {
		return false, false, err
	}
	var paused bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM tutor_paused_days WHERE day = ?)`,
		utc.Format("2006-01-02")).Scan(&paused); err != nil || paused {
		return false, false, err
	}
	var usedTokens, usedMicros int64
	if err := tx.QueryRowContext(ctx, `SELECT tokens, micros FROM tutor_usage
		WHERE user_id = ? AND month = ?`, u.uid, month).Scan(&usedTokens, &usedMicros); err != nil {
		return false, false, err
	}
	downgraded := usedTokens >= maxTokens*4/5 || usedMicros >= maxMicros*4/5
	cost := regular
	if downgraded {
		cost = cheap
	}
	if usedTokens >= maxTokens || usedMicros >= maxMicros ||
		tokens > maxTokens-usedTokens || cost > maxMicros-usedMicros {
		return false, false, nil
	}
	if _, err := tx.ExecContext(ctx, `UPDATE tutor_usage SET tokens = tokens + ?, micros = micros + ?
		WHERE user_id = ? AND month = ?`, tokens, cost, u.uid, month); err != nil {
		return false, false, err
	}
	return true, downgraded, tx.Commit()
}

func (u *UserStore) TutorCache(ctx context.Context, concept int64, hash string, now time.Time) ([]byte, error) {
	var body []byte
	err := u.s.db.QueryRowContext(ctx, `SELECT c.body FROM tutor_cache c
		JOIN ideas i ON i.id = c.concept_id WHERE i.user_id = ?1 AND c.user_id = ?1 AND i.deleted_at = 0
		AND c.concept_id = ?2 AND c.content_hash = ?3 AND c.expires_at > ?4`, u.uid, concept, hash, ts(now)).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return body, err
}

func (u *UserStore) SaveTutorCache(ctx context.Context, concept int64, hash string, body []byte, now, expires time.Time) error {
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO tutor_cache (user_id, concept_id, content_hash, body, expires_at)
		SELECT user_id, id, ?, ?, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (concept_id, content_hash) DO UPDATE SET body=excluded.body, expires_at=excluded.expires_at`,
		hash, string(body), ts(expires), u.uid, concept); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM tutor_cache WHERE concept_id = ? AND expires_at <= ? AND user_id = ?`, concept, ts(now), u.uid); err != nil {
		return err
	}
	return tx.Commit()
}

func (u *UserStore) TutorMisses(ctx context.Context, concept int64, since time.Time) ([]Review, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT `+reviewCols+` FROM reviews
		WHERE user_id = ?1 AND at >= ?2 AND (verdict IN ('close', 'missed') OR revealed = 1) AND item_id IN
		(SELECT id FROM items WHERE user_id = ?1 AND idea_id = ?3 AND deleted_at = 0)
		ORDER BY at DESC, id DESC LIMIT 3`, u.uid, ts(since), concept)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Review
	for rows.Next() {
		review, err := scanReview(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, review)
	}
	return out, rows.Err()
}

// TutorMastered uses the same scored review, due day and hold rules as the
// Knowledge Map. Only live topology neighbors contribute to tutoring.
func (u *UserStore) TutorMastered(ctx context.Context, concept int64, dueBefore time.Time) ([]string, error) {
	rows, err := u.s.db.QueryContext(ctx, `WITH neighbors(id) AS (
		SELECT to_concept_id FROM concept_edges WHERE user_id = ?1 AND from_concept_id = ?2 AND live = 1
		UNION
		SELECT from_concept_id FROM concept_edges WHERE user_id = ?1 AND to_concept_id = ?2 AND live = 1
	)
	SELECT i.title FROM neighbors n JOIN ideas i ON i.id = n.id
	WHERE i.user_id = ?1 AND i.deleted_at = 0 AND EXISTS (
		SELECT 1 FROM items t WHERE t.user_id = ?1 AND t.idea_id = i.id AND t.deleted_at = 0
	) AND NOT EXISTS (
		SELECT 1 FROM items t LEFT`+latestScoreJoin+`
		WHERE t.user_id = ?1 AND t.idea_id = i.id AND t.deleted_at = 0
			AND NOT (COALESCE(`+stableScore+`, 0) AND t.due_at >= ?3 AND `+notHeld+`)
	)
	ORDER BY i.title, i.id LIMIT 3`, u.uid, concept, ts(dueBefore))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var titles []string
	for rows.Next() {
		var title string
		if err := rows.Scan(&title); err != nil {
			return nil, err
		}
		titles = append(titles, title)
	}
	return titles, rows.Err()
}
