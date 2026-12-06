package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// A suspended review has no end date. The negative marker keeps it out
// of both the active queue and the finished-session summary.
const studioSuspended = -1

type StudioReview struct{ Session, Review, Card int64 }

// StudioReturn locates a current or suspended review using learner-owned rows.
func (u *UserStore) StudioReturn(ctx context.Context, idea, card, session, review int64) (StudioReview, error) {
	var out StudioReview
	err := u.s.db.QueryRowContext(ctx, `SELECT ss.id, ss.pending_review_id, r.item_id
		FROM study_sessions ss JOIN reviews r ON r.id = ss.pending_review_id AND r.user_id = ss.user_id
		JOIN items t ON t.id = r.item_id AND t.user_id = ss.user_id
		WHERE ss.user_id = ? AND ss.ended_at IN (0, ?) AND t.idea_id = ? AND t.id = ?
		AND (? = 0 OR ss.id = ?) AND (? = 0 OR ss.pending_review_id = ?) AND t.deleted_at = 0
		ORDER BY ss.ended_at DESC, ss.id DESC LIMIT 1`,
		u.uid, studioSuspended, idea, card, session, session, review, review).Scan(&out.Session, &out.Review, &out.Card)
	return out, notFound(err)
}

func (u *UserStore) SuspendedStudioReview(ctx context.Context, session int64) (StudioReview, error) {
	var out StudioReview
	err := u.s.db.QueryRowContext(ctx, `SELECT ss.id, ss.pending_review_id, r.item_id
		FROM study_sessions ss JOIN reviews r ON r.id = ss.pending_review_id AND r.user_id = ss.user_id
		WHERE ss.user_id = ? AND ss.ended_at = ? AND ss.id = ?`,
		u.uid, studioSuspended, session).Scan(&out.Session, &out.Review, &out.Card)
	return out, notFound(err)
}

func (u *UserStore) ResumeStudioReview(ctx context.Context, session, review int64, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		state, err := u.lockedSession(ctx, tx, session)
		if err != nil {
			return err
		}
		if state.pending != review || review == 0 || (state.ended != 0 && state.ended != studioSuspended) {
			return ErrNotFound
		}
		if state.ended == 0 {
			return nil
		}
		if err := u.replaceStudy(ctx, tx, now, true); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE study_sessions SET ended_at = 0 WHERE user_id = ? AND id = ?`, u.uid, session)
		return err
	})
}

func (u *UserStore) replaceStudy(ctx context.Context, tx *sql.Tx, now time.Time, preserveReview bool) error {
	if preserveReview {
		if _, err := tx.ExecContext(ctx, `UPDATE study_sessions SET ended_at = ?
			WHERE user_id = ? AND ended_at = 0 AND pending_review_id != 0`, studioSuspended, u.uid); err != nil {
			return err
		}
	}
	_, err := tx.ExecContext(ctx, `UPDATE study_sessions SET ended_at = ?, pending_review_id = 0, retry_item_id = 0
		WHERE user_id = ? AND ended_at = 0`, ts(now), u.uid)
	return err
}

const studioPracticeFilter = ` AND t.reps > 0 AND t.snoozed_until <= ?4`

func (u *UserStore) StudioPracticeCards(ctx context.Context, scope int64, now time.Time) ([]Item, error) {
	return scanItems(u.s.db.QueryContext(ctx, `SELECT `+itemCols+itemWithMaterialFrom+liveStudy+studioPracticeFilter+
		` ORDER BY t.stability, t.due_at, t.id`, u.uid, nil, scope, ts(now)))
}

func (u *UserStore) practiceItem(ctx context.Context, tx *sql.Tx, id, scope int64, mode StudyMode, now time.Time) (bool, error) {
	if mode == StudyPractice {
		return u.activeItem(ctx, tx, id, scope)
	}
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1`+itemFrom+liveStudy+studioPracticeFilter+` AND t.id = ?2)`,
		u.uid, id, scope, ts(now)).Scan(&ok)
	return ok, err
}

var ErrStudioSessionChanged = errors.New("study session changed before Studio could open")
