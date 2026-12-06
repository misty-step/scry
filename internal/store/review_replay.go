package store

import (
	"context"
	"database/sql"
	"errors"

	"scry/internal/srs"
)

// ImplicitCredit is a resolved effect. Dates use the SQLite schedule's Unix seconds.
type ImplicitCredit struct {
	ItemID           int64
	Delta, Stability float64
	DueAt, Deadline  int64
}

// ReviewEvent contains the review and scheduling decisions of one committed event.
type ReviewEvent struct {
	Sequence, Learner int64
	Review            Review
	Direct            srs.State
	BuriedGroup       sql.NullInt64
	Credits           []ImplicitCredit
}

// NextReviewEvent reads the next event after a backup cursor in original commit order.
// A pre-topology database is the initial snapshot and has no inferred events.
func (u *UserStore) NextReviewEvent(ctx context.Context, after int64) (ReviewEvent, error) {
	var e ReviewEvent
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return e, err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(ctx, `SELECT sequence,review_id FROM review_commits WHERE user_id=? AND sequence>? ORDER BY sequence LIMIT 1`, u.uid, after).Scan(&e.Sequence, &id)
	if err != nil {
		return e, notFound(err)
	}
	e.Learner = u.uid
	e.Review, err = scanReview(tx.QueryRowContext(ctx, "SELECT "+reviewCols+" FROM reviews WHERE user_id=? AND id=?", u.uid, id))
	if err != nil {
		return e, err
	}
	if e.Review.Practice {
		return e, nil
	}
	var at, due int64
	d := &e.Direct
	err = tx.QueryRowContext(ctx, `SELECT stability,difficulty,reps,lapses,reviewed_at,due_at,buried_group FROM direct_transitions WHERE user_id=? AND review_id=?`, u.uid, id).Scan(&d.Stability, &d.Difficulty, &d.Reps, &d.Lapses, &at, &due, &e.BuriedGroup)
	if err != nil {
		return e, err
	}
	d.Last, d.Due = tm(at), tm(due)
	rows, err := tx.QueryContext(ctx, `SELECT target_item_id,applied_delta,stability,due_at,verification_deadline FROM implicit_credits WHERE user_id=? AND source_review_id=? ORDER BY target_item_id`, u.uid, id)
	if err != nil {
		return e, err
	}
	defer rows.Close()
	for rows.Next() {
		var c ImplicitCredit
		if err := rows.Scan(&c.ItemID, &c.Delta, &c.Stability, &c.DueAt, &c.Deadline); err != nil {
			return e, err
		}
		e.Credits = append(e.Credits, c)
	}
	return e, rows.Err()
}

// ReplayReview replays a durable event against the same initial learner state.
// The caller restores intervening session actions in their original order.
func (u *UserStore) ReplayReview(ctx context.Context, e ReviewEvent) (int64, error) {
	if e.Learner != u.uid || e.Review.ID <= 0 {
		return 0, errors.New("invalid archived review identity")
	}
	return u.recordReview(ctx, e.Review, e.Direct, e.Review.SessionID != 0, &e, nil)
}
