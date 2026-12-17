package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// FeedbackEventType is the one outbound event [FB-1] defines.
const FeedbackEventType = "feedback.created"

// The outbox for [FB-1] feedback.created events. It is server plumbing, not
// learner data: it is not in userTables, so export, per-user recovery and
// /api/v1/feedback never see it, and recovery never deletes a queued event.
// body is the exact JSON that is signed and sent on every attempt. There is
// deliberately no foreign key to feedback: a per-user restore replaces
// feedback rows, and an event must survive that rather than block it.
const feedbackEventsSchema = `CREATE TABLE IF NOT EXISTS feedback_events (
	id TEXT PRIMARY KEY,
	feedback_id INTEGER NOT NULL,
	type TEXT NOT NULL,
	body BLOB NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','delivered','failed')),
	attempts INTEGER NOT NULL DEFAULT 0,
	next_attempt_at INTEGER NOT NULL,
	last_error TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	delivered_at INTEGER NOT NULL DEFAULT 0
)`

const feedbackEventsIndexes = `CREATE INDEX IF NOT EXISTS feedback_events_due ON feedback_events(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS feedback_events_feedback ON feedback_events(feedback_id)`

// FeedbackEventPayload is the whole wire shape. It has no field for the
// screenshot bytes, an email address, a token or the signing secret.
type FeedbackEventPayload struct {
	ID            string    `json:"id"`
	Type          string    `json:"type"`
	FeedbackID    int64     `json:"feedback_id"`
	Path          string    `json:"path"`
	CardRef       string    `json:"card_ref,omitempty"`
	Note          string    `json:"note"`
	HasScreenshot bool      `json:"has_screenshot"`
	CreatedAt     time.Time `json:"created_at"`
}

// FeedbackEvent is one outbox row.
type FeedbackEvent struct {
	ID          string
	FeedbackID  int64
	Type        string
	Body        []byte
	Status      string // pending, delivered or failed
	Attempts    int
	NextAttempt time.Time
	LastError   string
	CreatedAt   time.Time
	DeliveredAt time.Time
}

// FeedbackEventCounts is the outbox at a glance, for /healthz.
type FeedbackEventCounts struct {
	Pending   int `json:"pending"`
	Delivered int `json:"delivered"`
	Failed    int `json:"failed"`
}

func newEventID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// AddFeedback saves one submission. With queueEvent it also writes its
// feedback.created event to the outbox in the same transaction, so a saved
// submission always has its event and an event never exists without it.
func (u *UserStore) AddFeedback(ctx context.Context, f Feedback, now time.Time, queueEvent bool) (Feedback, error) {
	f.CreatedAt = now.UTC().Truncate(time.Second)
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return Feedback{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO feedback(user_id,note,path,card_ref,screenshot_png,created_at)
		VALUES (?,?,?,?,?,?)`, u.uid, f.Note, f.Path, f.CardRef, f.Screenshot, ts(now))
	if err != nil {
		return Feedback{}, err
	}
	if f.ID, err = res.LastInsertId(); err != nil {
		return Feedback{}, err
	}
	if f.Split != nil {
		f.Checking, err = u.queueSplit(ctx, tx, *f.Split, now)
		if err != nil {
			return Feedback{}, err
		}
	}
	if queueEvent {
		ev := FeedbackEventPayload{ID: newEventID(), Type: FeedbackEventType, FeedbackID: f.ID, Path: f.Path,
			CardRef: f.CardRef, Note: f.Note, HasScreenshot: len(f.Screenshot) > 0, CreatedAt: f.CreatedAt}
		body, err := json.Marshal(ev)
		if err != nil {
			return Feedback{}, err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO feedback_events(id,feedback_id,type,body,next_attempt_at,created_at)
			VALUES (?,?,?,?,?,?)`, ev.ID, f.ID, ev.Type, body, ts(now), ts(now)); err != nil {
			return Feedback{}, err
		}
	}
	return f, tx.Commit()
}

// DueFeedbackEvents returns pending events whose next attempt is due,
// oldest first.
func (s *Store) DueFeedbackEvents(ctx context.Context, now time.Time, limit int) ([]FeedbackEvent, error) {
	return s.feedbackEvents(ctx, `WHERE status='pending' AND next_attempt_at<=? ORDER BY next_attempt_at, rowid LIMIT ?`, ts(now), limit)
}

// FeedbackEvents returns every outbox row, oldest first (operator and tests).
func (s *Store) FeedbackEvents(ctx context.Context) ([]FeedbackEvent, error) {
	return s.feedbackEvents(ctx, `ORDER BY created_at, rowid`)
}

func (s *Store) feedbackEvents(ctx context.Context, where string, args ...any) ([]FeedbackEvent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,feedback_id,type,body,status,attempts,next_attempt_at,last_error,created_at,delivered_at
		FROM feedback_events `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FeedbackEvent
	for rows.Next() {
		var e FeedbackEvent
		var next, created, delivered int64
		if err := rows.Scan(&e.ID, &e.FeedbackID, &e.Type, &e.Body, &e.Status, &e.Attempts, &next, &e.LastError, &created, &delivered); err != nil {
			return nil, err
		}
		e.NextAttempt, e.CreatedAt, e.DeliveredAt = tm(next), tm(created), tm(delivered)
		out = append(out, e)
	}
	return out, rows.Err()
}

// ErrEventSettled means the event is no longer pending.
var ErrEventSettled = errors.New("feedback event is not pending")

// MarkFeedbackEventDelivered records a 2xx answer.
func (s *Store) MarkFeedbackEventDelivered(ctx context.Context, id string, now time.Time) error {
	return s.settleEvent(ctx, `UPDATE feedback_events SET status='delivered', attempts=attempts+1, last_error='', delivered_at=?
		WHERE id=? AND status='pending'`, ts(now), id)
}

// RetryFeedbackEvent records a failed attempt. With next zero the event has
// exhausted its attempts and is kept, marked failed, for the operator.
func (s *Store) RetryFeedbackEvent(ctx context.Context, id, reason string, next time.Time) error {
	if next.IsZero() {
		return s.settleEvent(ctx, `UPDATE feedback_events SET status='failed', attempts=attempts+1, last_error=?
			WHERE id=? AND status='pending'`, reason, id)
	}
	return s.settleEvent(ctx, `UPDATE feedback_events SET attempts=attempts+1, last_error=?, next_attempt_at=?
		WHERE id=? AND status='pending'`, reason, ts(next), id)
}

func (s *Store) settleEvent(ctx context.Context, q string, args ...any) error {
	res, err := s.db.ExecContext(ctx, q, args...)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrEventSettled
	}
	return nil
}

// FeedbackEventCounts counts outbox rows by status.
func (s *Store) FeedbackEventCounts(ctx context.Context) (FeedbackEventCounts, error) {
	var c FeedbackEventCounts
	err := s.db.QueryRowContext(ctx, `SELECT
		coalesce(sum(status='pending'),0), coalesce(sum(status='delivered'),0), coalesce(sum(status='failed'),0)
		FROM feedback_events`).Scan(&c.Pending, &c.Delivered, &c.Failed)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return c, err
}
