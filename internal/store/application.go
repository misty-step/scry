package store

import (
	"context"
	"time"
)

// Public cases live outside the learner's card graph. A version identifies
// both tasks and the teaching between them. Never recycle a version.
const applicationsSchema = `CREATE TABLE IF NOT EXISTS application_checks (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version TEXT NOT NULL, comparison INTEGER NOT NULL, predict INTEGER NOT NULL,
 started_at INTEGER NOT NULL, prediction TEXT NOT NULL DEFAULT '',
 taught_at INTEGER NOT NULL DEFAULT 0, finished_at INTEGER NOT NULL DEFAULT 0, opened_at INTEGER NOT NULL DEFAULT 0,
 answered_at INTEGER NOT NULL DEFAULT 0, answer TEXT NOT NULL DEFAULT '',
 verdict TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 assisted INTEGER NOT NULL DEFAULT 0, repeated INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id, version)
)`

const keptSchema = `CREATE TABLE IF NOT EXISTS kept_questions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
 question TEXT NOT NULL, saved_at INTEGER NOT NULL,
 UNIQUE(user_id, review_id, question)
)`

type Application struct {
	Version                             string
	Comparison, Predict                 bool
	Started, Taught, Opened, Answered   time.Time
	Prediction, Answer, Verdict, Reason string
	Assisted, Repeated                  bool
}

const (
	ApplicationDelay     = 72 * time.Hour
	ApplicationWindowEnd = 7 * 24 * time.Hour
)

// A late return is still welcome, but should no longer displace a queued topic.
func (a Application) Invite(now time.Time) bool {
	return a.Ready(now) && !now.After(a.Taught.Add(ApplicationWindowEnd))
}

func (a Application) Ready(now time.Time) bool {
	return !a.Taught.IsZero() && a.Answered.IsZero() && !now.Before(a.Taught.Add(ApplicationDelay))
}

func (u *UserStore) Applications(ctx context.Context) (map[string]Application, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT version,comparison,predict,started_at,prediction,taught_at,opened_at,answered_at,answer,verdict,reason,assisted,repeated FROM application_checks WHERE user_id=?`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Application{}
	for rows.Next() {
		var a Application
		var s, t, o, r int64
		if err = rows.Scan(&a.Version, &a.Comparison, &a.Predict, &s, &a.Prediction, &t, &o, &r, &a.Answer, &a.Verdict, &a.Reason, &a.Assisted, &a.Repeated); err != nil {
			return nil, err
		}
		a.Started, a.Taught, a.Opened, a.Answered = tm(s), tm(t), tm(o), tm(r)
		out[a.Version] = a
	}
	return out, rows.Err()
}

// Balance comparisons within each learner. SQLite serializes the assignment
// and insert. Practice-only learners always get the prediction.
func (u *UserStore) StartApplication(ctx context.Context, version string, compare bool, now time.Time) error {
	_, err := u.s.db.ExecContext(ctx, `INSERT INTO application_checks(user_id,version,comparison,predict,started_at)
 SELECT ?1,?2,?3,CASE WHEN NOT ?3 THEN 1
 WHEN SUM(2*predict-1)>0 THEN 0 WHEN SUM(2*predict-1)<0 THEN 1 ELSE random() & 1 END,?4
 FROM application_checks WHERE user_id=?1 AND comparison=1
 ON CONFLICT(user_id,version) DO NOTHING`, u.uid, version, compare, ts(now))
	return err
}

func (u *UserStore) TeachApplication(ctx context.Context, version, choice string, now time.Time) error {
	return one(u.s.db.ExecContext(ctx, `UPDATE application_checks SET prediction=?,taught_at=?
 WHERE user_id=? AND version=? AND taught_at=0 AND ((predict=1 AND ? IN ('a','b')) OR (predict=0 AND ?='example'))`, choice, ts(now), u.uid, version, choice, choice))
}

// A learner can leave without using Done. Missing end times stay unknown.
func (u *UserStore) LeaveLesson(ctx context.Context, version string, now time.Time) error {
	_, err := u.s.db.ExecContext(ctx, `UPDATE application_checks SET finished_at=? WHERE user_id=? AND version=? AND finished_at=0 AND taught_at>0 AND opened_at=0`, ts(now), u.uid, version)
	return err
}

func (u *UserStore) OpenApplication(ctx context.Context, version string, now time.Time) error {
	return one(u.s.db.ExecContext(ctx, `UPDATE application_checks SET opened_at=CASE WHEN opened_at=0 THEN ? ELSE opened_at END
 WHERE user_id=? AND version=? AND answered_at=0 AND taught_at>0 AND taught_at<=?`, ts(now), u.uid, version, ts(now.Add(-ApplicationDelay))))
}

func (u *UserStore) FinishApplication(ctx context.Context, a Application) error {
	return one(u.s.db.ExecContext(ctx, `UPDATE application_checks SET answered_at=?,answer=?,verdict=?,reason=?,assisted=?,repeated=?
 WHERE user_id=? AND version=? AND opened_at>0 AND answered_at=0`, ts(a.Answered), a.Answer, a.Verdict, a.Reason, a.Assisted, a.Repeated, u.uid, a.Version))
}

type KeptQuestion struct {
	ID, Card         int64
	Question, Source string
}

func (u *UserStore) KeepQuestion(ctx context.Context, review int64, question string, now time.Time) error {
	// The review must still be on screen. A repeated save is idempotent.
	return one(u.s.db.ExecContext(ctx, `INSERT INTO kept_questions(user_id,review_id,question,saved_at)
 SELECT r.user_id,r.id,?,? FROM reviews r JOIN study_sessions s ON s.user_id=r.user_id AND s.pending_review_id=r.id
 WHERE r.user_id=? AND r.id=? AND s.ended_at=0
 ON CONFLICT(user_id,review_id,question) DO UPDATE SET saved_at=excluded.saved_at`, question, ts(now), u.uid, review))
}

func (u *UserStore) KeptQuestions(ctx context.Context, id int64, limit int) ([]KeptQuestion, error) {
	return u.keptPage(ctx, id, limit, 0)
}

func (u *UserStore) OlderQuestions(ctx context.Context, before int64, limit int) ([]KeptQuestion, error) {
	return u.keptPage(ctx, 0, limit, before)
}

func (u *UserStore) keptPage(ctx context.Context, id int64, limit int, before int64) ([]KeptQuestion, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT k.id,i.id,k.question,i.prompt FROM kept_questions k
 JOIN reviews r ON r.id=k.review_id AND r.user_id=k.user_id
 JOIN items i ON i.id=r.item_id AND i.user_id=r.user_id AND i.deleted_at=0
 JOIN ideas d ON d.id=i.idea_id AND d.user_id=i.user_id AND d.deleted_at=0
 WHERE k.user_id=? AND (?=0 OR k.id=?) AND (?=0 OR k.id<?) ORDER BY k.id DESC LIMIT ?`, u.uid, id, id, before, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []KeptQuestion
	for rows.Next() {
		var k KeptQuestion
		if err = rows.Scan(&k.ID, &k.Card, &k.Question, &k.Source); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (u *UserStore) PutAwayQuestion(ctx context.Context, id int64) error {
	return one(u.s.db.ExecContext(ctx, `DELETE FROM kept_questions WHERE user_id=? AND id=?`, u.uid, id))
}
