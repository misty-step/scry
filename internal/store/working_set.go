package store

import (
	"context"
	"database/sql"
	"time"
)

// topicPaused is true for an item whose Topic (its top-level idea) the
// learner has paused. It needs the idea joined as i.
const topicPaused = ` EXISTS (SELECT 1 FROM ideas tp WHERE tp.id = COALESCE(i.parent_id, i.id)
	AND tp.user_id = i.user_id AND tp.paused_at != 0)`

// Ideas can nest one level; this is also the StudyCandidates scope. Scope
// 0 is the interleaved session across every Topic the learner has not
// paused; an explicit scope (Focus) studies a Topic or Concept whether or
// not its Topic is paused.
const studyScope = ` AND ((?3 = 0 AND NOT` + topicPaused + `) OR i.id = ?3 OR i.parent_id = ?3)`

const liveStudy = ` WHERE t.user_id = ?1 AND t.deleted_at = 0 AND i.deleted_at = 0 AND` + notHeld + studyScope

// This FSRS-4.5 implementation has only New and Review states (no
// learning/relearning steps). A scored verdict must exist. Use the same
// latest-first order as the scored history, never practice or rounded days.
// The partial index gives one ordered lookup per card. The user-history
// index would scan the learner's full history for every candidate.
const latestScoreJoin = ` JOIN reviews r ON r.id = (
	SELECT id FROM reviews INDEXED BY reviews_scored_item WHERE item_id = t.id AND user_id = t.user_id AND practice = 0
	ORDER BY at DESC, id DESC LIMIT 1
)`

const stableScore = `t.stability >= 7 AND r.verdict = 'right'`
const activeScore = ` AND NOT (` + stableScore + `)`

// Read the latest verdict from the covering index. A card with no scored
// review gives NULL and is excluded, as in latestScoreJoin.
const countActiveStudy = `SELECT COUNT(*) FROM items t
	WHERE t.user_id = ?1 AND t.deleted_at = 0 AND (
		SELECT NOT (` + stableScore + `) FROM reviews r INDEXED BY reviews_study_latest
		WHERE r.item_id = t.id AND r.user_id = t.user_id AND r.practice = 0
		ORDER BY r.at DESC, r.id DESC LIMIT 1
	) AND ` + notHeld + ` AND EXISTS (
		SELECT 1 FROM ideas i WHERE i.id = t.idea_id AND i.user_id = t.user_id AND i.deleted_at = 0
		` + studyScope + `
	)`
const countPendingStudy = `SELECT COUNT(*)` + itemFrom + liveStudy + ` AND t.reps = 0 AND EXISTS (SELECT 1 FROM first_presentations fp
	WHERE fp.user_id = t.user_id AND fp.item_id = t.id AND fp.shown = 1)`

func (u *UserStore) WorkingSet(ctx context.Context, scope int64) (active, pending int, err error) {
	return u.workingSet(ctx, u.s.db, scope)
}

func (u *UserStore) workingSet(ctx context.Context, q querier, scope int64) (active, pending int, err error) {
	err = q.QueryRowContext(ctx, `SELECT (`+countActiveStudy+`), (`+countPendingStudy+`)`,
		u.uid, nil, scope).Scan(&active, &pending)
	return
}

func (u *UserStore) activeItem(ctx context.Context, tx *sql.Tx, id, scope int64) (bool, error) {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1`+itemFrom+latestScoreJoin+liveStudy+activeScore+` AND t.id = ?2)`,
		u.uid, id, scope).Scan(&ok)
	return ok, err
}

// ActivePractice orders by unrounded stability, then most recently missed
// (the last scored Incorrect, not an Again or other practice attempt).
func (u *UserStore) ActivePractice(ctx context.Context, scope int64) ([]Item, error) {
	return scanItems(u.s.db.QueryContext(ctx, `SELECT `+itemCols+itemWithMaterialFrom+latestScoreJoin+liveStudy+activeScore+`
		ORDER BY t.stability, (
			SELECT at FROM reviews WHERE item_id = t.id AND user_id = t.user_id AND practice = 0 AND verdict = 'missed'
			ORDER BY at DESC, id DESC LIMIT 1
		) DESC, t.id`, u.uid, nil, scope))
}

// CheckPractice defers a queued card if it has since left the active set.
func (u *UserStore) CheckPractice(ctx context.Context, sessionID, itemID int64, now time.Time) (bool, error) {
	var eligible bool
	err := u.tx(ctx, func(tx *sql.Tx) error {
		s, err := u.lockedSession(ctx, tx, sessionID)
		if err != nil || s.phase() != PhaseAsking || !s.mode.IsPractice() {
			return err
		}
		eligible, err = u.practiceItem(ctx, tx, itemID, s.scope, s.mode, now)
		if err != nil || eligible {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM session_items WHERE user_id = ? AND session_id = ? AND item_id = ? AND review_id = 0`,
			u.uid, sessionID, itemID)
		return err
	})
	return eligible, err
}
