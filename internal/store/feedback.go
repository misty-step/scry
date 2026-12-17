package store

import (
	"context"
	"strconv"
	"strings"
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
	Split      *SplitRequest `json:"-"`
	Checking   bool          `json:"-"`
	ID         int64         `json:"id"`
	Note       string        `json:"note"`
	Path       string        `json:"path"`
	CardRef    string        `json:"card_ref,omitempty"`
	Screenshot []byte        `json:"screenshot_png,omitempty"`
	CreatedAt  time.Time     `json:"created_at"`
}

// Question flags share the feedback log. General feedback can also carry
// a card reference, so the first line distinguishes the two.
const QuestionFlagPrefix = "Flagged question · "

type QuestionFlag struct {
	Issue, Note string
	CreatedAt   time.Time
}

// RecentQuestionFlags reads only the text and date needed by the card editor.
func (u *UserStore) RecentQuestionFlags(ctx context.Context, itemID int64) ([]QuestionFlag, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT note,created_at FROM feedback
		WHERE user_id=? AND card_ref=? AND note GLOB ?
		ORDER BY id DESC LIMIT 5`, u.uid, "scry#"+strconv.FormatInt(itemID, 10), QuestionFlagPrefix+"?*")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var flags []QuestionFlag
	for rows.Next() {
		var text string
		var at int64
		if err := rows.Scan(&text, &at); err != nil {
			return nil, err
		}
		issue, note, _ := strings.Cut(strings.TrimPrefix(text, QuestionFlagPrefix), "\n")
		if issue = strings.TrimSpace(issue); issue != "" {
			flags = append(flags, QuestionFlag{Issue: issue, Note: strings.TrimSpace(note), CreatedAt: tm(at)})
		}
	}
	return flags, rows.Err()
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
