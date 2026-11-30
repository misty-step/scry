package store

import (
	"context"
	"errors"
	"time"
)

const pushSchema = `CREATE TABLE IF NOT EXISTS push_subscriptions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	endpoint TEXT NOT NULL UNIQUE,
	p256dh TEXT NOT NULL,
	auth_secret TEXT NOT NULL,
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
)`

const pushOwnerIndex = `CREATE INDEX IF NOT EXISTS push_owner ON push_subscriptions(user_id)`

var ErrPushOwned = errors.New("push endpoint already in use")

type PushSubscription struct {
	ID          int64
	UserID      int64
	Endpoint    string
	P256DH      string
	Auth        string
	AttemptedAt time.Time
	SentAt      time.Time
}

// An active device row represents a positive opt-in. No row means off.
// In particular, a second account cannot take over another account's
// endpoint by signing in on the same browser.
func (u *UserStore) EnablePush(ctx context.Context, sub PushSubscription) error {
	res, err := u.s.db.ExecContext(ctx, `INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret)
		VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth_secret=excluded.auth_secret
		WHERE push_subscriptions.user_id=excluded.user_id`, u.uid, sub.Endpoint, sub.P256DH, sub.Auth)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrPushOwned
	}
	return err
}

func (u *UserStore) PushEnabled(ctx context.Context) (on bool, err error) {
	err = u.s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=?)`, u.uid).Scan(&on)
	return
}

func (u *UserStore) DisablePush(ctx context.Context) error {
	_, err := u.s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE user_id=?`, u.uid)
	return err
}

// RevokePush accepts only a device capability (endpoint AND its random
// authentication secret). A service worker may run after sign-out.
func (s *Store) RevokePush(ctx context.Context, endpoint, secret string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint=? AND auth_secret=?`, endpoint, secret)
	return err
}

func (s *Store) PushCandidates(ctx context.Context, now time.Time) ([]PushSubscription, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,user_id,endpoint,p256dh,auth_secret,attempted_at,sent_at
		FROM push_subscriptions WHERE attempted_at<=? AND sent_at<=? ORDER BY attempted_at, id`,
		ts(now.Add(-15*time.Minute)), ts(now.Add(-24*time.Hour)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PushSubscription
	for rows.Next() {
		var p PushSubscription
		var attempted, sent int64
		if err := rows.Scan(&p.ID, &p.UserID, &p.Endpoint, &p.P256DH, &p.Auth, &attempted, &sent); err != nil {
			return nil, err
		}
		p.AttemptedAt, p.SentAt = tm(attempted), tm(sent)
		out = append(out, p)
	}
	return out, rows.Err()
}

// ClaimPush rechecks that the candidate is still opted in and unchanged
// after enumeration, and makes concurrent passes skip the same attempt.
func (u *UserStore) ClaimPush(ctx context.Context, sub PushSubscription, now time.Time) (bool, error) {
	res, err := u.s.db.ExecContext(ctx, `UPDATE push_subscriptions SET attempted_at=?
		WHERE user_id=? AND id=? AND p256dh=? AND auth_secret=? AND attempted_at=? AND sent_at=?`,
		ts(now), u.uid, sub.ID, sub.P256DH, sub.Auth, ts(sub.AttemptedAt), ts(sub.SentAt))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (u *UserStore) MarkPushSent(ctx context.Context, sub PushSubscription, now time.Time) error {
	_, err := u.s.db.ExecContext(ctx, `UPDATE push_subscriptions SET sent_at=? WHERE user_id=? AND id=?`, ts(now), u.uid, sub.ID)
	return err
}

func (u *UserStore) RemovePush(ctx context.Context, sub PushSubscription) error {
	_, err := u.s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE user_id=? AND id=?`, u.uid, sub.ID)
	return err
}

// DueReviewWindow uses the same candidates as Study: scheduled reviews,
// not introductions, excluding deleted cards/decks and held parents.
func (u *UserStore) DueReviewWindow(ctx context.Context, now time.Time) (count int, latest time.Time, err error) {
	var due int64
	err = u.s.db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(MAX(t.due_at),0)`+itemFrom+`
		WHERE t.user_id=? AND t.deleted_at=0 AND i.deleted_at=0 AND t.reps>0 AND t.due_at<=? AND`+
		notHeld, u.uid, ts(now)).Scan(&count, &due)
	return count, tm(due), err
}
