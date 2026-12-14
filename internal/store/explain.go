package store

import (
	"context"
	"database/sql"
	"errors"
)

// A review identifies one immutable grading snapshot, not the current item
// text. A different graded attempt (including one after an edit) gets its
// own key. Review deletion also removes its explanation.
const explanationsSchema = `CREATE TABLE IF NOT EXISTS review_explanations (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	PRIMARY KEY (user_id, review_id)
)`

// Explanation returns "" when the review has no saved explanation.
func (u *UserStore) Explanation(ctx context.Context, reviewID int64) (string, error) {
	var text string
	err := u.s.db.QueryRowContext(ctx, `SELECT
		CASE WHEN e.prompt_version = 0 AND r.answer = '' THEN r.graded_expected
			ELSE e.body END FROM review_explanations e
		JOIN reviews r ON r.id = e.review_id AND r.user_id = e.user_id
		WHERE e.user_id = ? AND e.review_id = ?`, u.uid, reviewID).Scan(&text)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return text, err
}

func (u *UserStore) SaveExplanation(ctx context.Context, reviewID int64, text string) error {
	_, err := u.activityExec(ctx, `INSERT INTO review_explanations (user_id, review_id, body, prompt_version)
		SELECT user_id, id, ?3, 2 FROM reviews WHERE user_id = ?1 AND id = ?2
		ON CONFLICT(user_id, review_id) DO NOTHING`, u.uid, reviewID, text)
	return err
}
