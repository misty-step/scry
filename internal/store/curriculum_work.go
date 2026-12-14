package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"time"
)

// A run is a finite grant. A crash may waste one grant but never repeats
// a billed batch. Pass the current run number to start, zero batches to stop.
func (u *UserStore) ScheduleAnalysis(ctx context.Context, run, rev, ceiling int64, batches int, actor string, now time.Time) error {
	if batches < 0 || batches > 100 || ceiling <= 0 {
		return ErrPlanChanged
	}
	return u.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO study_goals(user_id) VALUES(?)`, u.uid); err != nil {
			return err
		}
		g, err := u.goal(ctx, tx)
		if err != nil {
			return err
		}
		if run != g.Run || rev != g.Revision || batches > 0 && (g.Remaining > 0 || g.State == "working") {
			return ErrPlanChanged
		}
		state := "queued"
		if batches == 0 {
			state = "stopped"
		}
		_, err = tx.ExecContext(ctx, `UPDATE study_goals SET requested=?,remaining=?,ceiling=?,state=?,run=run+1,next_at=?,actor=? WHERE user_id=?`, batches, batches, ceiling, state, ts(now), actor, u.uid)
		return err
	})
}

type AnalysisJob struct {
	UID int64
	StudyGoal
	Cards []PlanCard
}

func (s *Store) ClaimAnalysis(ctx context.Context, now time.Time) (job AnalysisJob, err error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return job, err
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, `SELECT user_id FROM study_goals WHERE (remaining>0 OR state='working') AND next_at<=? ORDER BY next_at,user_id LIMIT 1`, ts(now)).Scan(&job.UID)
	if errors.Is(err, sql.ErrNoRows) {
		return AnalysisJob{}, nil
	}
	if err != nil {
		return job, err
	}
	u := s.For(job.UID)
	job.StudyGoal, err = u.goal(ctx, tx)
	if err != nil {
		return job, err
	}
	if job.Remaining > 0 && job.State == "queued" {
		job.Cards, err = u.planCards(ctx, tx, planFields+planEligible+` AND s.analyzed<>?3 ORDER BY s.reviewed DESC,s.item_id LIMIT 48`, job.UID, ts(now), job.Revision)
		if err != nil {
			return job, err
		}
	}
	// Keep the decision path out of Study. Inspect a bounded window in
	// evidence order, then use pins and the goal to rank the batch.
	rank := func(c PlanCard) int {
		p := Proposal{Card: c, Insight: Insight{Question: c.Prompt}}
		switch {
		case c.Foundation != 0:
			p.Kind = "foundation"
		case c.Attempts >= 2 && c.Correct == c.Attempts:
			p.Kind = "extend"
		case c.Correct < c.Attempts:
			p.Kind = "retry"
		}
		return priority(p, job.StudyGoal)
	}
	sort.SliceStable(job.Cards, func(i, j int) bool { return rank(job.Cards[i]) > rank(job.Cards[j]) })
	if len(job.Cards) > 6 {
		job.Cards = job.Cards[:6]
	}
	if len(job.Cards) == 0 {
		state := "complete"
		if job.State == "working" {
			state = "interrupted"
		}
		if _, err = tx.ExecContext(ctx, `UPDATE study_goals SET remaining=0,state=? WHERE user_id=?`, state, job.UID); err != nil {
			return job, err
		}
		return AnalysisJob{}, tx.Commit()
	}
	job.Remaining--
	_, err = tx.ExecContext(ctx, `UPDATE study_goals SET remaining=?,state='working',next_at=? WHERE user_id=?`, job.Remaining, ts(now.Add(3*time.Minute)), job.UID)
	if err != nil {
		return job, err
	}
	return job, tx.Commit()
}

func (u *UserStore) FinishAnalysis(ctx context.Context, j AnalysisJob, target int64, suggestion Insight, failed bool, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		g, err := u.goal(ctx, tx)
		if err != nil {
			return err
		}
		if j.UID != u.uid || g.Run != j.Run || g.Revision != j.Revision || g.State != "working" || g.Remaining != j.Remaining {
			return nil
		}
		next := "queued"
		if g.Remaining == 0 {
			next = "complete"
		}
		if failed {
			next = "failed"
			g.Remaining = 0
		} else {
			for _, c := range j.Cards {
				current, e := u.planCard(ctx, tx, c.ID, now)
				if errors.Is(e, ErrNotFound) || e == nil && current.Revision != c.Revision {
					next = "changed"
					g.Remaining = 0
					break
				}
				if e != nil {
					return e
				}
			}
			if next != "changed" {
				for _, c := range j.Cards {
					if _, err = tx.ExecContext(ctx, `UPDATE plan_scans SET analyzed=? WHERE user_id=? AND item_id=?`, g.Revision, u.uid, c.ID); err != nil {
						return err
					}
					if target == c.ID {
						if err = u.saveProposal(ctx, tx, proposal(c, "Scry", suggestion, 0), now); err != nil {
							return err
						}
					}
				}
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE study_goals SET remaining=?,state=?,next_at=? WHERE user_id=?`, g.Remaining, next, ts(now.Add(3*time.Second)), u.uid)
		return err
	})
}

// CardSignals spans the complete retained event stream for an eligible
// card. A request for help and a practice result are context only.
type CardSignals struct {
	Events, Help, Revisions, Practice, PracticeRight int
}

func (u *UserStore) CardSignals(ctx context.Context, id int64) (v CardSignals, err error) {
	// Keep help in the history. Exclude it from both sides of the practice
	// comparison, so a correct assisted response cannot imply a failure.
	err = u.s.db.QueryRowContext(ctx, `WITH independent AS MATERIALIZED (
 SELECT verdict FROM plan_attempts WHERE user_id=?1 AND item_id=?2 AND json_extract(reason,'$.assisted')=0
 ) SELECT count(*),
 count(*) FILTER (WHERE kind IN ('reveal','tutor','explanation','learn','learn_step','plan_help')),
 count(*) FILTER (WHERE kind='card_edited'),
 (SELECT count(*) FROM independent), (SELECT count(*) FROM independent WHERE verdict='right')
 FROM interactions h WHERE user_id=?1 AND item_id=?2`, u.uid, id).Scan(&v.Events, &v.Help, &v.Revisions, &v.Practice, &v.PracticeRight)
	return
}
