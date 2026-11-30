package store

import (
	"context"
	"time"
)

const MaxFeedbackImage = 512 << 10

const feedbackSchema = `CREATE TABLE IF NOT EXISTS feedback (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	note TEXT NOT NULL,
	path TEXT NOT NULL,
	card_ref TEXT NOT NULL,
	screenshot_png BLOB CHECK(length(screenshot_png) <= 524288),
	created_at INTEGER NOT NULL
)`

const feedbackIndex = `CREATE INDEX IF NOT EXISTS feedback_owner ON feedback(user_id,id DESC)`

type Feedback struct {
	ID         int64     `json:"id"`
	Note       string    `json:"note"`
	Path       string    `json:"path"`
	CardRef    string    `json:"card_ref,omitempty"`
	Screenshot []byte    `json:"screenshot_png,omitempty"`
	CreatedAt  time.Time `json:"created_at"`
}

func (u *UserStore) AddFeedback(ctx context.Context, f Feedback, now time.Time) (Feedback, error) {
	f.CreatedAt = now.UTC()
	res, err := u.s.db.ExecContext(ctx, `INSERT INTO feedback(user_id,note,path,card_ref,screenshot_png,created_at)
		VALUES (?,?,?,?,?,?)`, u.uid, f.Note, f.Path, f.CardRef, f.Screenshot, ts(now))
	if err != nil {
		return Feedback{}, err
	}
	f.ID, err = res.LastInsertId()
	return f, err
}

// Feedback returns the newest submissions first. before=0 starts at the newest.
func (u *UserStore) Feedback(ctx context.Context, before int64, limit int) ([]Feedback, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT id,note,path,card_ref,screenshot_png,created_at FROM feedback
		WHERE user_id=? AND (?=0 OR id<?) ORDER BY id DESC LIMIT ?`, u.uid, before, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Feedback{}
	for rows.Next() {
		var f Feedback
		var at int64
		if err := rows.Scan(&f.ID, &f.Note, &f.Path, &f.CardRef, &f.Screenshot, &at); err != nil {
			return nil, err
		}
		f.CreatedAt = tm(at)
		out = append(out, f)
	}
	return out, rows.Err()
}
