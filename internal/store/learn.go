package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// learnRunsSchema keeps one Learn-stage run per card: where the Socratic
// tutor loop stands (a JSON document owned by internal/app) and the 0–5
// mastery level it placed the card at. learned_at is set when the learner
// leaves the stage for recall; until then a never-reviewed card is Queued.
const learnRunsSchema = `CREATE TABLE IF NOT EXISTS learn_runs (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	level INTEGER NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 5),
	body TEXT NOT NULL DEFAULT '{}',
	learned_at INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, item_id)
)`

// pausedTopicsSchema lists topics (top-level ideas or any concept) the
// learner paused: their cards leave interleaved Study until resumed. A
// focused session on the topic still studies it.
const pausedTopicsSchema = `CREATE TABLE IF NOT EXISTS paused_topics (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	paused_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, idea_id)
)`

// notPaused keeps cards of paused topics out of interleaved study. It is
// part of studyScope, so ?3 is the focused scope (0 when interleaved).
const notPaused = ` AND (?3 != 0 OR NOT EXISTS (SELECT 1 FROM paused_topics pt WHERE pt.user_id = t.user_id AND (pt.idea_id = i.id OR pt.idea_id = i.parent_id)))`

// sessionUnpaused steers a session that is already open: in an interleaved
// session (scope 0) a waiting card whose topic is paused is no longer an
// entry, so the pause takes effect at once, never on the next session. It
// is a condition on session_items si, items t and ideas i, like unburied.
const sessionUnpaused = ` NOT EXISTS (SELECT 1 FROM study_sessions ss0 JOIN paused_topics pt ON pt.user_id = ss0.user_id
	WHERE ss0.id = si.session_id AND ss0.user_id = si.user_id AND ss0.scope_idea_id = 0
	AND (pt.idea_id = i.id OR pt.idea_id = i.parent_id))`

// LearnRun is a card's stored Learn-stage state.
type LearnRun struct {
	ItemID    int64
	Level     int
	Body      []byte
	LearnedAt time.Time
}

// LearnRun reads the learner's run for one of their live cards. A card
// with no run yet returns a zero LearnRun and no error.
func (u *UserStore) LearnRun(ctx context.Context, item int64) (LearnRun, error) {
	run := LearnRun{ItemID: item}
	var body string
	var learned int64
	err := u.s.db.QueryRowContext(ctx, `SELECT r.level, r.body, r.learned_at FROM learn_runs r
		JOIN items t ON t.id = r.item_id AND t.user_id = r.user_id
		WHERE r.user_id = ? AND r.item_id = ? AND t.deleted_at = 0`, u.uid, item).Scan(&run.Level, &body, &learned)
	if errors.Is(err, sql.ErrNoRows) {
		return run, nil
	}
	if err != nil {
		return run, err
	}
	run.Body = []byte(body)
	if learned != 0 {
		run.LearnedAt = time.Unix(learned, 0).UTC()
	}
	return run, nil
}

const saveLearnRunSQL = `INSERT INTO learn_runs (user_id, item_id, level, body, learned_at, updated_at)
		SELECT user_id, id, ?, ?, ?, ? FROM items WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (user_id, item_id) DO UPDATE SET level = excluded.level, body = excluded.body,
			learned_at = CASE WHEN learn_runs.learned_at = 0 THEN excluded.learned_at ELSE learn_runs.learned_at END,
			updated_at = excluded.updated_at`

// BeginAssistance opens a lesson and retires the independent attempt in
// one transaction. Keep the unpublished text with the waiting session,
// outside the append-only history of submitted learning turns.
func (u *UserStore) BeginAssistance(ctx context.Context, session, item int64, practice bool, draft string, level int, body []byte, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		attempt := Review{SessionID: session, ItemID: item, Practice: practice, At: now}
		if err := u.guardAnswer(ctx, tx, attempt, true); err != nil {
			return err
		}
		if err := one(tx.ExecContext(ctx, `UPDATE session_items SET help_draft=?, answer_draft=''
			WHERE user_id=? AND session_id=? AND item_id=? AND review_id=0 AND help_draft IS NULL`, draft, u.uid, session, item)); err != nil {
			return err
		}
		return one(tx.ExecContext(ctx, saveLearnRunSQL, level, string(body), ts(now), ts(now), u.uid, item))
	})
}

// FinishAssistance leaves the card due. A completed practice turn is
// evidence for teaching, never an answer on the review schedule.
func (u *UserStore) FinishAssistance(ctx context.Context, session, item int64) error {
	return one(u.activityExec(ctx, `DELETE FROM session_items WHERE user_id=?1 AND session_id=?2
		AND item_id=?3 AND review_id=0 AND help_draft IS NOT NULL
		AND EXISTS(SELECT 1 FROM study_sessions WHERE user_id=?1 AND id=?2 AND ended_at=0 AND pending_review_id=0 AND retry_item_id=0)`,
		u.uid, session, item))
}

// SaveLearnRun writes a run for one of the learner's own live cards. When
// learned is set the first time, learned_at records the moment; it is
// never moved back. Another learner's card is ErrNotFound.
func (u *UserStore) SaveLearnRun(ctx context.Context, item int64, level int, body []byte, learned bool, now time.Time) error {
	if level < 0 {
		level = 0
	}
	if level > 5 {
		level = 5
	}
	var learnedAt int64
	if learned {
		learnedAt = ts(now)
	}
	res, err := u.activityExec(ctx, saveLearnRunSQL,
		level, string(body), learnedAt, ts(now), u.uid, item)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// LearnLevels returns the stored tutor level and learned moment of every
// card that has a run, keyed by card.
func (u *UserStore) LearnLevels(ctx context.Context) (map[int64]LearnRun, error) {
	return u.learnLevels(ctx, `SELECT item_id, level, learned_at FROM learn_runs WHERE user_id = ?`, u.uid)
}

const candidateLearnSQL = `SELECT r.item_id, r.level, r.learned_at
	FROM json_each(?2) c CROSS JOIN learn_runs r
	WHERE r.user_id=?1 AND r.item_id=c.value`

// CandidateLearnLevels uses one indexed lookup per new candidate, even when
// the learner has years of completed lessons outside this session.
func (u *UserStore) CandidateLearnLevels(ctx context.Context, fresh []StudyCandidate) (map[int64]LearnRun, error) {
	ids := make([]int64, len(fresh))
	for i, c := range fresh {
		ids[i] = c.ID
	}
	raw, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	return u.learnLevels(ctx, candidateLearnSQL, u.uid, string(raw))
}

func (u *UserStore) learnLevels(ctx context.Context, query string, args ...any) (map[int64]LearnRun, error) {
	rows, err := u.s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]LearnRun{}
	for rows.Next() {
		var r LearnRun
		var learned int64
		if err := rows.Scan(&r.ItemID, &r.Level, &learned); err != nil {
			return nil, err
		}
		if learned != 0 {
			r.LearnedAt = time.Unix(learned, 0).UTC()
		}
		out[r.ItemID] = r
	}
	return out, rows.Err()
}

const pauseTopicSQL = `INSERT OR IGNORE INTO paused_topics (user_id, idea_id, paused_at)
		SELECT user_id, id, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0`

// SetTopicPaused pauses or resumes one of the learner's live ideas.
func (u *UserStore) SetTopicPaused(ctx context.Context, idea int64, paused bool, now time.Time) error {
	if !paused {
		_, err := u.activityExec(ctx, `DELETE FROM paused_topics WHERE user_id = ? AND idea_id = ?`, u.uid, idea)
		return err
	}
	res, err := u.activityExec(ctx, pauseTopicSQL, ts(now), u.uid, idea)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		var one int
		if err := u.s.db.QueryRowContext(ctx, `SELECT 1 FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0`, u.uid, idea).Scan(&one); err != nil {
			return ErrNotFound
		}
	}
	return nil
}

// PausedTopics lists the learner's paused idea IDs.
func (u *UserStore) PausedTopics(ctx context.Context) (map[int64]bool, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT idea_id FROM paused_topics WHERE user_id = ?`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// CardStanding is what the mastery ladder needs for one live card.
type CardStanding struct {
	ItemID, IdeaID int64
	Reps           int
	Stability      float64
	LastReview     time.Time
	LastVerdict    string // latest scored verdict, "" when none
}

// A long sequence of ungraded practice attempts must never hide a scored
// miss. This indexed lookup is shared by Study, Topics and the concept index.
const latestGraded = `COALESCE((SELECT r.verdict FROM reviews r INDEXED BY reviews_study_latest
	WHERE r.item_id=t.id AND r.user_id=t.user_id AND r.practice=0 AND r.verdict IN ('right','close','missed')
	ORDER BY r.at DESC,r.id DESC LIMIT 1),'')`

// A positive verification deadline marks an active indirect credit. Keep
// evidence for the ladder separate from the scheduler's current prediction.
const earnedStability = `CASE WHEN t.verification_deadline>0 THEN t.direct_stability ELSE t.stability END`

func (u *UserStore) LastGradedEvidence(ctx context.Context, itemID int64) (float64, string, error) {
	var stability float64
	var verdict string
	err := u.s.db.QueryRowContext(ctx, `SELECT `+earnedStability+`,`+latestGraded+` FROM items t WHERE t.user_id=? AND t.id=? AND t.deleted_at=0`, u.uid, itemID).Scan(&stability, &verdict)
	return stability, verdict, err
}

// CardStandings lists every live card of the learner with its FSRS
// standing and latest scored verdict, for concept mastery and totals.
func (u *UserStore) CardStandings(ctx context.Context) ([]CardStanding, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT t.id, t.idea_id, t.reps, `+earnedStability+`, t.last_review,
		`+latestGraded+`
		FROM items t JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id
		WHERE t.user_id = ? AND t.deleted_at = 0 AND i.deleted_at = 0`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CardStanding
	for rows.Next() {
		var c CardStanding
		var last int64
		if err := rows.Scan(&c.ItemID, &c.IdeaID, &c.Reps, &c.Stability, &last, &c.LastVerdict); err != nil {
			return nil, err
		}
		c.LastReview = tm(last)
		out = append(out, c)
	}
	return out, rows.Err()
}
