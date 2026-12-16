package store

import (
	"context"
	"database/sql"
	"time"
)

// The append-only topic_pause event identifies a single pause, even if a
// learner resumes and pauses again within the same second. An old Undo
// cannot override that later decision.
const latestPause = `(SELECT MAX(sequence) FROM interactions h
	WHERE h.user_id=?1 AND h.idea_id=?2 AND h.item_id IS NULL AND h.kind='topic_pause')`

// PauseStudyTopic pauses the top-level subject of the *visible* card.
// Observe and change the session under the same write lock as Answer. A
// mixed queue skips the subject in place. A focused queue ends so that
// switching subjects never presents other cards under a focused heading.
func (u *UserStore) PauseStudyTopic(ctx context.Context, from SessionObserved, card, topic int64, now time.Time) (int64, error) {
	var event int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		row, err := u.lockedSession(ctx, tx, from.SessionID)
		if err != nil {
			return err
		}
		if row.ended != 0 || row.pending != from.PendingReviewID || row.retry != from.RetryItemID {
			return ErrIllegalTransition
		}
		var current int64
		switch row.phase() {
		case PhasePendingReview:
			err = tx.QueryRowContext(ctx, `SELECT item_id FROM reviews WHERE id=? AND user_id=? AND session_id=?`,
				row.pending, u.uid, from.SessionID).Scan(&current)
		case PhaseRetryingExact:
			current = row.retry
		case PhaseAsking:
			var assisted bool
			err = tx.QueryRowContext(ctx, currentSessionItemSQL, from.SessionID, u.uid).Scan(&current, &assisted)
		}
		if err != nil {
			return notFound(err)
		}
		if current != card {
			return ErrIllegalTransition
		}
		var actual int64
		if err = tx.QueryRowContext(ctx, `SELECT COALESCE(i.parent_id,i.id)
			FROM items t JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
			WHERE t.user_id=? AND t.id=? AND t.deleted_at=0 AND i.deleted_at=0`, u.uid, card).Scan(&actual); err != nil {
			return notFound(err)
		}
		if actual != topic {
			return ErrIllegalTransition
		}
		res, err := tx.ExecContext(ctx, pauseTopicSQL, ts(now), u.uid, topic)
		if err != nil {
			return err
		}
		// A learner can deliberately focus on an already paused topic. In
		// that case leave focus, but never offer to undo an earlier pause.
		if n, _ := res.RowsAffected(); n != 0 {
			if err = tx.QueryRowContext(ctx, `SELECT `+latestPause, u.uid, topic).Scan(&event); err != nil {
				return err
			}
		}
		var end int64
		if row.scope != 0 {
			end = ts(now)
		}
		_, err = tx.ExecContext(ctx, `UPDATE study_sessions SET ended_at=?,pending_review_id=0,retry_item_id=0
			WHERE user_id=? AND id=? AND ended_at=0`, end, u.uid, from.SessionID)
		return err
	})
	return event, err
}

func (u *UserStore) CurrentPause(ctx context.Context, topic, event int64) (bool, error) {
	var ok bool
	err := u.s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM paused_topics p
		JOIN ideas i ON i.id=p.idea_id AND i.user_id=p.user_id
		WHERE p.user_id=?1 AND p.idea_id=?2 AND i.deleted_at=0 AND ?3=`+latestPause+`)`, u.uid, topic, event).Scan(&ok)
	return ok, err
}

func (u *UserStore) UndoStudyPause(ctx context.Context, topic, event int64) error {
	_, err := u.activityExec(ctx, `DELETE FROM paused_topics WHERE user_id=?1 AND idea_id=?2 AND ?3=`+latestPause, u.uid, topic, event)
	return err
}

// PausedPage includes a paused parent even if all its cards sit under
// child concepts. Only the current page of titles leaves SQLite.
func (u *UserStore) PausedPage(ctx context.Context, page, limit int) ([]Idea, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT i.id,i.title FROM paused_topics p
		JOIN ideas i ON i.id=p.idea_id AND i.user_id=p.user_id
		WHERE p.user_id=? AND i.deleted_at=0
		ORDER BY p.paused_at DESC, p.idea_id DESC LIMIT ? OFFSET ?`, u.uid, limit+1, (page-1)*limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Idea
	for rows.Next() {
		var idea Idea
		if err := rows.Scan(&idea.ID, &idea.Title); err != nil {
			return nil, err
		}
		out = append(out, idea)
	}
	return out, rows.Err()
}

// QueuedReading returns one unstarted question or source. Prefer questions
// the learner saved, oldest first. A paused parent also excludes its children.
func (u *UserStore) QueuedReading(ctx context.Context) (*Idea, error) {
	var idea Idea
	err := u.s.db.QueryRowContext(ctx, `SELECT i.id,i.title FROM learning_resources r
		JOIN ideas i ON i.id=r.idea_id AND i.user_id=r.user_id
		WHERE r.user_id=? AND r.idea_id IS NOT NULL AND i.deleted_at=0
		AND NOT EXISTS (SELECT 1 FROM concept_counts c WHERE c.user_id=i.user_id AND c.idea_id=i.id AND c.cards>0)
		AND NOT EXISTS (SELECT 1 FROM paused_topics p WHERE p.user_id=i.user_id AND p.idea_id IN (i.id,i.parent_id))
		ORDER BY (r.kind='explainer' AND r.title='Saved question' AND r.url='') DESC,r.created_at,r.id LIMIT 1`, u.uid).Scan(&idea.ID, &idea.Title)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return &idea, err
}
