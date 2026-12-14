package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"scry/internal/srs"
)

const tutorCacheSchema = `CREATE TABLE IF NOT EXISTS tutor_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	concept_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	content_hash TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (concept_id, content_hash)
)`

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
	return u.tx(ctx, func(tx *sql.Tx) error { return u.saveTutorCache(ctx, tx, concept, hash, body, now, expires) })
}

// LessonAttempt is assisted practice. It is never a review and does not
// advance a schedule. The reply belongs in the private export only.
type LessonAttempt struct {
	ItemID           int64
	Question, Answer string
	Verdict          srs.Verdict
}

// SaveLessonCheck commits the answer together with its idempotent cache
// entry. A repeated request can return the feedback without another event.
func (u *UserStore) SaveLessonCheck(ctx context.Context, concept int64, hash string, body []byte, now, expires time.Time, a LessonAttempt) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		if err := u.saveTutorCache(ctx, tx, concept, hash, body, now, expires); err != nil {
			return err
		}
		return one(tx.ExecContext(ctx, `INSERT INTO interactions(user_id,at,actor,kind,idea_id,item_id,effect,attempt)
 SELECT i.user_id,?,COALESCE(c.actor,'learner'),'lesson_check',i.idea_id,i.id,?,
 json_object('question',?,'answer',?,'feedback',json(?))
 FROM items i LEFT JOIN interaction_context c ON c.owner=i.user_id
 WHERE i.id=? AND i.user_id=? AND i.idea_id=? AND i.deleted_at=0`, ts(now), a.Verdict, a.Question, a.Answer, string(body), a.ItemID, u.uid, concept))
	})
}

func (u *UserStore) saveTutorCache(ctx context.Context, tx *sql.Tx, concept int64, hash string, body []byte, now, expires time.Time) error {
	if _, err := tx.ExecContext(ctx, `INSERT INTO tutor_cache (user_id, concept_id, content_hash, body, expires_at)
		SELECT user_id, id, ?, ?, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (concept_id, content_hash) DO UPDATE SET body=excluded.body, expires_at=excluded.expires_at`,
		hash, string(body), ts(expires), u.uid, concept); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM tutor_cache WHERE concept_id = ? AND expires_at <= ? AND user_id = ?`, concept, ts(now), u.uid); err != nil {
		return err
	}
	return nil
}

type TutorAttempt struct {
	ItemID           int64
	At               time.Time
	Question, Answer string
	Verdict          srs.Verdict
	EarlierVersion   bool
}

// TutorAttempts bounds both index walks before reading text. A busy learner's
// other topics cannot crowd out the current card. Keep the historical question
// even after an edit, and never attribute an answer to an unknown question.
func (u *UserStore) TutorAttempts(ctx context.Context, concept, card, exclude int64, since time.Time) ([]TutorAttempt, error) {
	rows, err := u.s.db.QueryContext(ctx, `WITH recent AS (
		SELECT id FROM reviews INDEXED BY reviews_user
		WHERE user_id=?1 AND at>=?2 ORDER BY at DESC, id DESC LIMIT 256
	), current_card AS (
		SELECT id FROM reviews INDEXED BY reviews_study_latest
		WHERE user_id=?1 AND item_id=?4 AND practice=0 AND at>=?2 ORDER BY at DESC, id DESC LIMIT 16
	), sample AS (SELECT id FROM recent UNION SELECT id FROM current_card)
	SELECT r.item_id, r.at, r.graded_prompt, r.answer, r.verdict,
		r.graded_prompt<>t.prompt OR r.graded_expected<>t.answer
	FROM sample s CROSS JOIN reviews r ON r.id=s.id CROSS JOIN items t ON t.id=r.item_id
	JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
	WHERE r.user_id=?1 AND t.user_id=?1 AND t.idea_id=?3 AND t.deleted_at=0 AND i.deleted_at=0
		AND r.id<>?5 AND r.practice=0 AND r.revealed=0 AND r.answer<>''
		AND r.graded_prompt<>'' AND r.graded_expected<>''
	ORDER BY r.at DESC, r.id DESC`, u.uid, ts(since), concept, card, exclude)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []TutorAttempt
	for rows.Next() {
		var review TutorAttempt
		var at int64
		if err := rows.Scan(&review.ItemID, &at, &review.Question, &review.Answer, &review.Verdict, &review.EarlierVersion); err != nil {
			return nil, err
		}
		review.At = tm(at)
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

// RequestTutor marks a request for help even on cache hits. Keep the event
// separate from evidence of recall and never join a foreign card or review.
func (u *UserStore) RequestTutor(ctx context.Context, idea, card, review int64, now time.Time) error {
	return one(u.activityExec(ctx, `INSERT INTO interactions(user_id,at,actor,kind,idea_id,item_id,review_id)
 SELECT i.user_id,?5,COALESCE(c.actor,'learner'),'tutor',i.id,NULLIF(?3,0),NULLIF(?4,0)
 FROM ideas i LEFT JOIN interaction_context c ON c.owner=i.user_id
 WHERE i.user_id=?1 AND i.id=?2 AND i.deleted_at=0
 AND (?3=0 OR EXISTS(SELECT 1 FROM items WHERE id=?3 AND user_id=?1 AND idea_id=?2 AND deleted_at=0))
 AND (?4=0 OR EXISTS(SELECT 1 FROM reviews WHERE id=?4 AND item_id=?3 AND user_id=?1))`,
		u.uid, idea, card, review, ts(now)))
}
