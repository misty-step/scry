package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"scry/internal/srs"
)

// Receipts are learner data and travel with reviews in backups and restores.
const agentReviewReceiptsSchema = `CREATE TABLE IF NOT EXISTS agent_review_receipts (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	retry_key TEXT NOT NULL,
	review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
	fingerprint TEXT NOT NULL,
	schedule TEXT NOT NULL,
	PRIMARY KEY (user_id, retry_key)
)`
const agentReviewReceiptIndex = `CREATE INDEX IF NOT EXISTS agent_review_receipts_review ON agent_review_receipts(review_id)`

var (
	ErrAgentReviewConflict = errors.New("review conflicts with the current schedule or an existing retry key")
	ErrAgentNewCardLimit   = errors.New("new card study limit reached")
)

// AgentStudy specifies the same local-day and new-card admission boundaries as Study.
type AgentStudy struct {
	Now, DueBefore       time.Time
	Day                  string
	Scope                int64
	DailyNew, WorkingCap int
	Limit                int
}

type AgentCard struct {
	Item
	DeckID      int64
	IdeaSummary string
}
type AgentDue struct {
	Cards []AgentCard
	Total int
}

const studyRoom = `MAX(0, MIN(?6 - (
	SELECT COUNT(*) FROM first_presentations WHERE user_id = ?1 AND day = ?5 AND shown = 1
), ?7 - (` + countActiveStudy + `) - (` + countPendingStudy + `)))`

const shownStudy = `EXISTS (SELECT 1 FROM first_presentations fp
	WHERE fp.user_id = t.user_id AND fp.item_id = t.id AND fp.shown = 1)`
const unshownNew = `(t.reps = 0 AND NOT ` + shownStudy + `)`
const scopeExists = `(?3 = 0 OR EXISTS (SELECT 1 FROM ideas WHERE user_id = ?1 AND id = ?3 AND deleted_at = 0))`

const agentDueFilter = liveStudy + ` AND t.due_at < ?2
	AND t.id NOT IN (SELECT value FROM json_each(?8) WHERE value IS NOT NULL)`

// Find the two ordered pages using the due indexes before loading card
// details. Only the bounded final page needs a sort across the two classes.
// The separate counts share its snapshot and preserve the new-card quota.
const agentDueSQL = agentDueStart + agentDueFilter + agentDuePage + `(SELECT COUNT(*) FROM admitted)` + agentDueEnd

const agentVoiceDueSQL = agentDueStart + liveStudy + ` AND t.due_at < ?2` + agentDuePage +
	`(SELECT COUNT(*) FROM admitted WHERE id NOT IN (SELECT value FROM json_each(?8)))` + agentDueEnd

const agentDueStart = `
	WITH review_page AS MATERIALIZED (
		SELECT t.id, t.due_at AS priority` + agentReviewFrom + agentDueFilter + `
		AND t.reps != 0 ORDER BY t.due_at, t.id LIMIT ?4
	), unseen AS MATERIALIZED (
		SELECT t.id` + agentNewFrom

const agentDuePage = `
		AND t.reps = 0 AND NOT ` + shownStudy + ` ORDER BY t.id LIMIT MAX(0, ?6)
	), admitted AS MATERIALIZED (
		SELECT id FROM unseen
		ORDER BY id LIMIT (SELECT CASE WHEN EXISTS (SELECT 1 FROM unseen)
			THEN ` + studyRoom + ` ELSE 0 END)
	), new_page AS MATERIALIZED (
		SELECT t.id` + agentNewFrom + agentDueFilter + `
		AND t.reps = 0 AND (` + shownStudy + ` OR t.id IN admitted)
		ORDER BY t.id LIMIT MAX(0, ?4 - (SELECT COUNT(*) FROM review_page))
	), page AS (
		SELECT id, 0 AS fresh, priority FROM review_page
		UNION ALL SELECT id, 1, id FROM new_page
	)
	SELECT ` + itemCols + `, COALESCE(i.parent_id, i.id), i.summary, 0, 1, page.fresh AS batch_class, page.priority AS batch_priority
	` + itemWithMaterialFrom + ` JOIN page ON page.id = t.id
	UNION ALL
	SELECT 0, 0, '', '', '', 0, '', 0, '', '', 0, 0, 0.0, 0.0, 0, 0, 0, 0, 0, '',
		0, '', (SELECT COUNT(*)` + agentReviewFrom + agentDueFilter + ` AND t.reps != 0)
			+ (SELECT COUNT(*)` + agentNewFrom + agentDueFilter + ` AND t.reps = 0 AND ` + shownStudy + `)
			+ `

const agentDueEnd = `,
		` + scopeExists + `, -1, 0
	ORDER BY batch_class, batch_priority, 1`

const studyIdeaJoin = ` JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id`
const agentReviewFrom = ` FROM items t INDEXED BY items_study_review_due` + studyIdeaJoin
const agentNewFrom = ` FROM items t INDEXED BY items_study_new_id` + studyIdeaJoin

// AgentDue returns the bounded page and eligible count from a single SQLite
// snapshot. It neither enters a browser session nor spends a presentation.
func (u *UserStore) AgentDue(ctx context.Context, p AgentStudy, exclude []int64) (AgentDue, error) {
	return u.agentDue(ctx, u.s.agentDue.QueryContext, p, exclude)
}

// AgentVoiceDue excludes buffered cards without freeing their reserved new-card slots.
func (u *UserStore) AgentVoiceDue(ctx context.Context, p AgentStudy, exclude []int64) (AgentDue, error) {
	if len(exclude) == 0 {
		return u.AgentDue(ctx, p, nil)
	}
	return u.agentDue(ctx, u.s.agentVoiceDue.QueryContext, p, exclude)
}

func (u *UserStore) agentDue(ctx context.Context, query func(context.Context, ...any) (*sql.Rows, error), p AgentStudy, exclude []int64) (AgentDue, error) {
	excluded := "[]"
	if len(exclude) != 0 {
		raw, err := json.Marshal(exclude)
		if err != nil {
			return AgentDue{}, err
		}
		excluded = string(raw)
	}
	rows, err := query(ctx,
		u.uid, ts(p.DueBefore), p.Scope, p.Limit, p.Day, p.DailyNew, p.WorkingCap, excluded)
	if err != nil {
		return AgentDue{}, err
	}
	defer rows.Close()
	out := AgentDue{Cards: make([]AgentCard, 0, p.Limit)}
	for rows.Next() {
		var c AgentCard
		var total int
		var valid bool
		var fresh, priority int64
		c.Item, err = scanItem(itemScan{rows, []any{&c.DeckID, &c.IdeaSummary, &total, &valid, &fresh, &priority}})
		if err != nil {
			return AgentDue{}, err
		}
		if !valid {
			return AgentDue{}, ErrNotFound
		}
		if c.ID == 0 {
			out.Total = total
		} else {
			out.Cards = append(out.Cards, c)
		}
	}
	return out, rows.Err()
}

// itemScan appends a query's extra columns to the ordinary item scan.
type itemScan struct {
	row   interface{ Scan(...any) error }
	extra []any
}

func (s itemScan) Scan(dest ...any) error {
	return s.row.Scan(append(dest, s.extra...)...)
}

type AgentReview struct {
	ItemID     int64
	Verdict    srs.Verdict
	ReviewedAt time.Time
	Response   *string
	Notes      string
	DurationMS *int64
	Keys       []string `json:"-"`
}

type AgentReviewResult struct {
	Review   Review
	Schedule srs.State
	Replayed bool
}

// AgentReviewError identifies the first rejected entry in request order.
type AgentReviewError struct {
	Index int
	Err   error
}

func (e *AgentReviewError) Error() string { return fmt.Sprintf("review %d: %s", e.Index, e.Err) }
func (e *AgentReviewError) Unwrap() error { return e.Err }

// RecordAgentReviews processes the ordered reviews under the write lock.
// grade is local code. A remote model call must run before this transaction.
func (u *UserStore) RecordAgentReviews(ctx context.Context, p AgentStudy, inputs []AgentReview,
	grade func(Item, AgentReview, time.Time) (Review, srs.State, error)) ([]AgentReviewResult, AgentDue, error) {
	results, next, _, err := u.RecordAgentReviewsWithLookahead(ctx, p, inputs, 0, nil, grade)
	return results, next, err
}

// RecordAgentReviewsWithLookahead computes both requested pages in the review
// transaction. The legacy page and the voice buffer have independent filters.
func (u *UserStore) RecordAgentReviewsWithLookahead(ctx context.Context, p AgentStudy, inputs []AgentReview,
	voiceLimit int, buffered []int64, grade func(Item, AgentReview, time.Time) (Review, srs.State, error)) ([]AgentReviewResult, AgentDue, AgentDue, error) {
	results := make([]AgentReviewResult, 0, len(inputs))
	var next, voice AgentDue
	err := u.tx(ctx, func(tx *sql.Tx) error {
		if p.Scope != 0 {
			var valid bool
			if err := tx.QueryRowContext(ctx, `SELECT `+scopeExists, u.uid, nil, p.Scope).Scan(&valid); err != nil {
				return err
			}
			if !valid {
				return ErrNotFound
			}
		}
		seen := make(map[int64]bool, len(inputs))
		var reviewed []int64
		for i, input := range inputs {
			result, err := u.recordAgentReview(ctx, tx, p, input, seen[input.ItemID], grade)
			if err != nil {
				return &AgentReviewError{i, err}
			}
			results = append(results, result)
			if !result.Replayed {
				reviewed = append(reviewed, input.ItemID)
			}
			seen[input.ItemID] = true
		}
		if len(reviewed) != 0 {
			// Remove only newly scored cards from any browser queue. The
			// transaction keeps an in-flight browser answer from slipping
			// past the existing current-card guard.
			items, err := json.Marshal(reviewed)
			if err != nil {
				return err
			}
			if _, err := tx.StmtContext(ctx, u.s.removeAgentSessionItems).ExecContext(ctx, u.uid, string(items), StudyPractice, StudyStudioPractice, studioSuspended); err != nil {
				return err
			}
		}
		if p.Limit == 0 && voiceLimit == 0 {
			return nil
		}
		exclude := make([]int64, 0, len(inputs))
		for _, input := range inputs {
			exclude = append(exclude, input.ItemID)
		}
		if p.Limit > 0 {
			stmt := tx.StmtContext(ctx, u.s.agentDue)
			defer stmt.Close()
			var err error
			next, err = u.agentDue(ctx, stmt.QueryContext, p, exclude)
			if err != nil {
				return err
			}
		}
		if voiceLimit > 0 {
			stmt := tx.StmtContext(ctx, u.s.agentVoiceDue)
			defer stmt.Close()
			voiceStudy := p
			voiceStudy.Limit = voiceLimit
			var err error
			voice, err = u.agentDue(ctx, stmt.QueryContext, voiceStudy, append(exclude, buffered...))
			return err
		}
		return nil
	})
	if err != nil {
		return nil, AgentDue{}, AgentDue{}, err
	}
	return results, next, voice, nil
}

const insertAgentReceiptSQL = `INSERT INTO agent_review_receipts (user_id, retry_key, review_id, fingerprint, schedule)
				VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, retry_key) DO NOTHING`

const agentReceiptSQL = `SELECT review_id, fingerprint, schedule FROM agent_review_receipts
			WHERE user_id = ? AND retry_key = ?`

func (u *UserStore) recordAgentReview(ctx context.Context, tx *sql.Tx, p AgentStudy, in AgentReview, seen bool,
	grade func(Item, AgentReview, time.Time) (Review, srs.State, error)) (AgentReviewResult, error) {
	var result AgentReviewResult
	if len(in.Keys) != 0 {
		raw, err := json.Marshal(struct {
			Scope int64
			AgentReview
		}{p.Scope, in})
		if err != nil {
			return result, err
		}
		fingerprint := fmt.Sprintf("%x", sha256.Sum256(raw))
		result, err = u.agentReviewReceipt(ctx, tx, in.Keys, fingerprint)
		if err != nil {
			return result, err
		}
		if !result.Replayed {
			result, err = u.applyAgentReview(ctx, tx, p, in, seen, grade)
			if err != nil {
				return result, err
			}
		}
		schedule, err := json.Marshal(result.Schedule)
		if err != nil {
			return result, err
		}
		for _, key := range in.Keys {
			if _, err := tx.StmtContext(ctx, u.s.insertAgentReceipt).ExecContext(ctx, u.uid, key, result.Review.ID, fingerprint, string(schedule)); err != nil {
				return result, err
			}
		}
		return result, nil
	}
	return u.applyAgentReview(ctx, tx, p, in, seen, grade)
}

func (u *UserStore) agentReviewReceipt(ctx context.Context, tx *sql.Tx, keys []string, fingerprint string) (AgentReviewResult, error) {
	var result AgentReviewResult
	var reviewID int64
	var schedule string
	for _, key := range keys {
		var id int64
		var hash, saved string
		err := tx.StmtContext(ctx, u.s.agentReceipt).QueryRowContext(ctx, u.uid, key).Scan(&id, &hash, &saved)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return result, err
		}
		if hash != fingerprint || (reviewID != 0 && reviewID != id) {
			return result, ErrAgentReviewConflict
		}
		reviewID, schedule = id, saved
	}
	if reviewID == 0 {
		return result, nil
	}
	r, err := scanReview(tx.QueryRowContext(ctx, `SELECT `+reviewCols+` FROM reviews WHERE user_id = ? AND id = ?`, u.uid, reviewID))
	if err != nil {
		return result, err
	}
	result.Review, result.Replayed = r, true
	err = json.Unmarshal([]byte(schedule), &result.Schedule)
	return result, err
}

const agentReviewItemSQL = `SELECT ` + itemCols + `, ` + unshownNew + itemWithMaterialFrom +
	liveStudy + ` AND t.id = ?2`

const removeAgentSessionItemsSQL = `DELETE FROM session_items WHERE user_id = ?1 AND review_id = 0
		AND item_id IN (SELECT value FROM json_each(?2))
		AND session_id IN (SELECT id FROM study_sessions WHERE user_id = ?1 AND ended_at IN (0, ?5) AND study_mode NOT IN (?3, ?4))`

func (u *UserStore) applyAgentReview(ctx context.Context, tx *sql.Tx, p AgentStudy, in AgentReview, seen bool,
	grade func(Item, AgentReview, time.Time) (Review, srs.State, error)) (AgentReviewResult, error) {
	var result AgentReviewResult
	var unseen bool
	it, err := scanItem(itemScan{tx.StmtContext(ctx, u.s.agentReviewItem).QueryRowContext(ctx, u.uid, in.ItemID, p.Scope), []any{&unseen}})
	if err != nil {
		return result, err
	}
	at := in.ReviewedAt
	if at.IsZero() {
		at = p.Now
	}
	at = at.UTC().Truncate(time.Second)
	if seen || at.Before(it.Created) || !it.Sched.Due.Before(p.DueBefore) || (!it.Sched.Last.IsZero() && !at.After(it.Sched.Last)) {
		return result, ErrAgentReviewConflict
	}
	if unseen {
		var room int
		if err := tx.QueryRowContext(ctx, `SELECT `+studyRoom, u.uid, nil, p.Scope, nil, p.Day, p.DailyNew, p.WorkingCap).Scan(&room); err != nil {
			return result, err
		}
		if room == 0 {
			return result, ErrAgentNewCardLimit
		}
		if _, err := tx.ExecContext(ctx, agentPresentationSQL, u.uid, it.ID, p.Day, ts(p.Now)); err != nil {
			return result, err
		}
	}
	r, next, err := grade(it, in, at)
	if err != nil {
		return result, err
	}
	r.ID, err = u.writeReview(ctx, tx, r, next, nil)
	if err != nil {
		return result, err
	}
	day := ""
	var presented int64
	if unseen {
		day, presented = p.Day, ts(p.Now)
	}
	if err := u.recordAgentCommit(ctx, tx, r.ID, day, presented); err != nil {
		return result, err
	}
	return AgentReviewResult{Review: r, Schedule: next}, nil
}

const agentPresentationSQL = `INSERT INTO first_presentations (user_id, item_id, day, at, shown) VALUES (?, ?, ?, ?, 1)
			ON CONFLICT (user_id, day, item_id) DO UPDATE SET at = excluded.at, shown = 1`
