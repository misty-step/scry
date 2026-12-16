package store

import (
	"context"
	"database/sql"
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

const reminderSettingsSchema = `CREATE TABLE IF NOT EXISTS reminder_settings (
	user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439),
	timezone TEXT NOT NULL,
	threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 9999),
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
)`

var ErrPushOwned = errors.New("push endpoint already in use")

type ReminderSettings struct {
	WhenDue     bool
	Minute      int
	Timezone    string
	Threshold   int
	AttemptedAt time.Time
	SentAt      time.Time
}

func (u *UserStore) ReminderSettings(ctx context.Context) (ReminderSettings, error) {
	var settings ReminderSettings
	var attempted, sent int64
	err := u.s.db.QueryRowContext(ctx, `SELECT COALESCE(r.when_due,0), COALESCE(r.minute,540), COALESCE(r.timezone,users.tz),
		COALESCE(r.threshold,1), COALESCE(r.attempted_at,0), MAX(COALESCE(r.sent_at,0),
		COALESCE((SELECT MAX(p.sent_at) FROM push_subscriptions p WHERE p.user_id=users.id),0))
		FROM users LEFT JOIN reminder_settings r ON r.user_id=users.id WHERE users.id=?`, u.uid).
		Scan(&settings.WhenDue, &settings.Minute, &settings.Timezone, &settings.Threshold, &attempted, &sent)
	settings.AttemptedAt, settings.SentAt = tm(attempted), tm(sent)
	return settings, err
}

func (u *UserStore) SetReminderSettings(ctx context.Context, settings ReminderSettings) error {
	_, err := u.s.db.ExecContext(ctx, `INSERT INTO reminder_settings(user_id,when_due,minute,timezone,threshold)
		VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
		when_due=excluded.when_due, minute=excluded.minute, timezone=excluded.timezone, threshold=excluded.threshold`,
		u.uid, settings.WhenDue, settings.Minute, settings.Timezone, settings.Threshold)
	return err
}

// ClaimReminder persists the daily batch before any network I/O. It survives
// subscription teardown and ambiguous delivery failures, including a restart.
func (u *UserStore) ClaimReminder(ctx context.Context, settings ReminderSettings, now time.Time) (bool, error) {
	res, err := u.s.db.ExecContext(ctx, `INSERT INTO reminder_settings(user_id,when_due,minute,timezone,threshold,attempted_at,sent_at)
		VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET attempted_at=excluded.attempted_at,
		sent_at=MAX(reminder_settings.sent_at,excluded.sent_at)
		WHERE reminder_settings.attempted_at=? AND reminder_settings.minute=excluded.minute
		AND reminder_settings.when_due=excluded.when_due
		AND reminder_settings.timezone=excluded.timezone AND reminder_settings.threshold=excluded.threshold`,
		u.uid, settings.WhenDue, settings.Minute, settings.Timezone, settings.Threshold, ts(now), ts(settings.SentAt), ts(settings.AttemptedAt))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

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

func (u *UserStore) PushDeviceStatus(ctx context.Context, endpoint, auth string) (enabled, active bool, err error) {
	err = u.s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=?),
		EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=? AND endpoint=? AND auth_secret=?)`,
		u.uid, u.uid, endpoint, auth).Scan(&enabled, &active)
	return
}

func (u *UserStore) DisablePush(ctx context.Context) error {
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Retain the delivery history of subscriptions from before daily claims.
	if _, err := tx.ExecContext(ctx, `INSERT INTO reminder_settings(user_id,minute,timezone,threshold,sent_at)
		SELECT users.id,540,users.tz,1,MAX(p.sent_at) FROM users JOIN push_subscriptions p ON p.user_id=users.id
		WHERE users.id=? GROUP BY users.id HAVING MAX(p.sent_at)>0
		ON CONFLICT(user_id) DO UPDATE SET sent_at=MAX(reminder_settings.sent_at,excluded.sent_at)`, u.uid); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE user_id=?`, u.uid); err != nil {
		return err
	}
	return tx.Commit()
}

// RevokePush accepts only a device capability (endpoint AND its random
// authentication secret). A service worker may run after sign-out.
func (s *Store) RevokePush(ctx context.Context, endpoint, secret string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint=? AND auth_secret=?`, endpoint, secret)
	return err
}

func (s *Store) PushCandidates(ctx context.Context, now time.Time) ([]PushSubscription, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,user_id,endpoint,p256dh,auth_secret,attempted_at,sent_at
		FROM push_subscriptions WHERE attempted_at<=? AND sent_at<=? ORDER BY user_id, id`,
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
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE push_subscriptions SET sent_at=? WHERE user_id=? AND id=?`, ts(now), u.uid, sub.ID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE reminder_settings SET sent_at=MAX(sent_at,?) WHERE user_id=?`, ts(now), u.uid); err != nil {
		return err
	}
	return tx.Commit()
}

func (u *UserStore) RemovePush(ctx context.Context, sub PushSubscription) error {
	_, err := u.s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE user_id=? AND id=? AND p256dh=? AND auth_secret=?`,
		u.uid, sub.ID, sub.P256DH, sub.Auth)
	return err
}

// ClaimTestPush authorizes and rate limits a manual send to this device only.
// A manual test never consumes or moves a scheduled batch.
func (u *UserStore) ClaimTestPush(ctx context.Context, endpoint, auth string, now time.Time) (PushSubscription, bool, error) {
	var sub PushSubscription
	err := u.s.db.QueryRowContext(ctx, `UPDATE push_subscriptions SET test_at=?
		WHERE user_id=? AND endpoint=? AND auth_secret=? AND test_at<=?
		RETURNING id,user_id,endpoint,p256dh,auth_secret`, ts(now), u.uid, endpoint, auth, ts(now.Add(-time.Minute))).
		Scan(&sub.ID, &sub.UserID, &sub.Endpoint, &sub.P256DH, &sub.Auth)
	if !errors.Is(err, sql.ErrNoRows) {
		return sub, err == nil, err
	}
	var exists bool
	err = u.s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=? AND endpoint=? AND auth_secret=?)`,
		u.uid, endpoint, auth).Scan(&exists)
	if err == nil && !exists {
		err = ErrNotFound
	}
	return sub, false, err
}

// Use the normal mixed Study scope (0) so a focused session in a paused
// topic never makes that topic eligible for a reminder. The explicit
// reps != 0 predicate matches SQLite's partial review index.
const reminderReviews = agentReviewFrom + liveStudy + `
	AND t.reps != 0 AND t.reps > 0 AND t.due_at <= ?2 AND t.snoozed_until <= ?2
	AND NOT EXISTS (SELECT 1 FROM ideas parent WHERE parent.user_id=t.user_id
		AND parent.id=i.parent_id AND parent.deleted_at != 0)`

// ReminderReady walks the review index backwards only as far as the
// threshold. Avoid recounting the entire backlog every minute.
func (u *UserStore) ReminderReady(ctx context.Context, now time.Time, settings ReminderSettings) (bool, error) {
	var ready bool
	err := u.s.db.QueryRowContext(ctx, `SELECT COUNT(*) >= ?4 AND COALESCE(MAX(due_at),0) > ?5
		FROM (SELECT t.due_at`+reminderReviews+` ORDER BY t.due_at DESC LIMIT ?4)`,
		u.uid, ts(now), 0, settings.Threshold, ts(settings.SentAt)).Scan(&ready)
	return ready, err
}

func (u *UserStore) DueReviewWindow(ctx context.Context, now time.Time) (count int, latest time.Time, err error) {
	var due int64
	err = u.s.db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(MAX(t.due_at),0)`+reminderReviews,
		u.uid, ts(now), 0).Scan(&count, &due)
	return count, tm(due), err
}
