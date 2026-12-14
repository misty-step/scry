package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

type planChange struct {
	Proposal
	Original           string
	Snooze, Due, Until int64
	Prior              string
}

func (u *UserStore) loadDecisions(ctx context.Context, tx *sql.Tx, plan *PracticePlan, now time.Time) error {
	rows, err := tx.QueryContext(ctx, `SELECT d.stamp,d.item_id,d.actor,d.at,d.state,d.payload,coalesce(a.verdict,''),
 coalesce((SELECT r.verdict FROM reviews r WHERE r.user_id=d.user_id AND r.item_id=d.item_id AND r.at>=a.at+86400 AND r.judge<>'agent' AND r.practice=0 AND r.revealed=0 AND trim(r.answer)<>'' AND r.graded_prompt=json_extract(d.payload,'$.card.prompt') AND r.graded_expected=json_extract(d.payload,'$.Original') ORDER BY r.at,r.id LIMIT 1),'')
 FROM plan_decisions d JOIN items t ON t.user_id=d.user_id AND t.id=d.item_id
 JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
 LEFT JOIN plan_attempts a ON a.user_id=d.user_id AND a.stamp=d.stamp
 WHERE d.user_id=? AND t.deleted_at=0 AND i.deleted_at=0 AND d.state NOT IN ('undone','replaced')
 ORDER BY d.state='planned' DESC,d.at DESC,d.rowid DESC LIMIT 30`, u.uid)
	if err != nil {
		return err
	}
	var planned *Proposal
	for rows.Next() {
		var d PlanDecision
		var raw string
		if err = rows.Scan(&d.ID, &d.CardID, &d.Actor, &d.At, &d.State, &raw, &d.Result, &d.Later); err != nil {
			rows.Close()
			return err
		}
		var p planChange
		if err = json.Unmarshal([]byte(raw), &p); err != nil {
			rows.Close()
			return err
		}
		d.Title = p.Title
		if d.State == "planned" {
			planned = &p.Proposal
		}
		plan.Recent = append(plan.Recent, d)
	}
	if err = rows.Close(); err != nil {
		return err
	}
	if planned != nil {
		c, err := u.planCard(ctx, tx, planned.Card.ID, now)
		if err == nil && c.Revision == planned.Card.Revision {
			planned.Card = c
			plan.Planned = planned
		} else if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
	}
	return nil
}

func (u *UserStore) CurrentPractice(ctx context.Context, id string, now time.Time) (Proposal, error) {
	var p Proposal
	var raw string
	err := u.s.db.QueryRowContext(ctx, `SELECT payload FROM plan_decisions WHERE user_id=? AND stamp=? AND state='planned'`, u.uid, id).Scan(&raw)
	if err != nil {
		return p, notFound(err)
	}
	if err = json.Unmarshal([]byte(raw), &p); err != nil {
		return p, err
	}
	c, err := u.PlanCard(ctx, p.Card.ID, now)
	if err != nil {
		return p, err
	}
	if c.Revision != p.Card.Revision {
		return p, ErrPlanChanged
	}
	return p, nil
}

func (u *UserStore) Decide(ctx context.Context, id, action, replace, actor string, revision int64, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		// Acquire the SQLite write lock before validating the preview.
		if _, err := tx.ExecContext(ctx, `UPDATE study_goals SET focus=focus WHERE user_id=?`, u.uid); err != nil {
			return err
		}
		var raw, state string
		err := tx.QueryRowContext(ctx, `SELECT state,payload FROM plan_decisions WHERE user_id=? AND stamp=?`, u.uid, id).Scan(&state, &raw)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if action == "undo" {
			if state == "undone" {
				return nil
			}
			if state == "" {
				return ErrNotFound
			}
			return u.undoChange(ctx, tx, state, raw, actor, now)
		}
		if action != "apply" && action != "skip" {
			return ErrPlanChanged
		}
		if state != "" && state != "undone" {
			if action == "skip" && state == "skipped" || action == "apply" && (state == "applied" || state == "planned" || state == "practiced") {
				return nil
			}
			return ErrPlanChanged
		}
		g, err := u.goal(ctx, tx)
		if err != nil {
			return err
		}
		if g.Revision != revision {
			return ErrPlanChanged
		}
		candidates, err := u.suggestions(ctx, tx, now, g)
		if err != nil {
			return err
		}
		var change planChange
		for _, p := range candidates {
			if p.ID == id {
				change.Proposal = p
				break
			}
		}
		if change.ID == "" {
			return ErrPlanChanged
		}
		c := change.Card
		change.Original = c.Reference
		change.Snooze = c.Snooze
		change.Due = c.Due
		next := "skipped"
		if action == "apply" {
			switch change.Kind {
			case "edit", "duplicate":
				var busy bool
				err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM session_items si JOIN study_sessions ss ON ss.id=si.session_id AND ss.user_id=si.user_id WHERE si.item_id=? AND si.user_id=? AND ss.ended_at=0 AND si.review_id=0)`, c.ID, u.uid).Scan(&busy)
				if err != nil {
					return err
				}
				if busy {
					return ErrPlanChanged
				}
				if change.Kind == "edit" {
					if change.Question == "" || change.Answer == "" || len(change.Question) > 1000 || len(change.Answer) > 2000 {
						return ErrPlanChanged
					}
					_, err = tx.ExecContext(ctx, `UPDATE items SET prompt=?,answer=? WHERE user_id=? AND id=?`, change.Question, change.Answer, u.uid, c.ID)
				} else {
					change.Until = ts(now.Add(30 * 24 * time.Hour))
					_, err = tx.ExecContext(ctx, `UPDATE items SET snoozed_until=? WHERE user_id=? AND id=?`, change.Until, u.uid, c.ID)
				}
				if err != nil {
					return err
				}
				next = "applied"
			default:
				next = "planned"
				err = tx.QueryRowContext(ctx, `SELECT stamp FROM plan_decisions WHERE user_id=? AND state='planned'`, u.uid).Scan(&change.Prior)
				if err != nil && !errors.Is(err, sql.ErrNoRows) {
					return err
				}
				if change.Prior != "" && replace == "" {
					var prev Proposal
					var body string
					if err = tx.QueryRowContext(ctx, `SELECT payload FROM plan_decisions WHERE user_id=? AND stamp=?`, u.uid, change.Prior).Scan(&body); err != nil {
						return err
					}
					if err = json.Unmarshal([]byte(body), &prev); err != nil {
						return err
					}
					current, e := u.planCard(ctx, tx, prev.Card.ID, now)
					if e != nil && !errors.Is(e, ErrNotFound) {
						return e
					}
					if e != nil || current.Revision != prev.Card.Revision {
						if _, err = tx.ExecContext(ctx, `UPDATE plan_decisions SET state='expired' WHERE user_id=? AND stamp=?`, u.uid, change.Prior); err != nil {
							return err
						}
						change.Prior = ""
					}
				}
				if change.Prior != replace {
					return ErrPlanChanged
				}
				if change.Prior != "" {
					if _, err = tx.ExecContext(ctx, `UPDATE plan_decisions SET state='replaced' WHERE user_id=? AND stamp=?`, u.uid, replace); err != nil {
						return err
					}
				}
			}
		}
		data, err := json.Marshal(change)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO plan_decisions(user_id,item_id,stamp,state,payload,actor,at) VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(user_id,stamp) DO UPDATE SET state=excluded.state,payload=excluded.payload,at=excluded.at,actor=excluded.actor,undo_at=0,undo_by='' WHERE state='undone'`, u.uid, c.ID, id, next, string(data), actor, ts(now))
		return err
	})
}

func (u *UserStore) undoChange(ctx context.Context, tx *sql.Tx, state, raw, actor string, now time.Time) error {
	var d planChange
	if err := json.Unmarshal([]byte(raw), &d); err != nil {
		return err
	}
	c := d.Card
	if state == "applied" {
		var res sql.Result
		var err error
		switch d.Kind {
		case "edit":
			res, err = tx.ExecContext(ctx, `UPDATE items SET prompt=?,answer=? WHERE user_id=? AND id=? AND idea_id=? AND prompt=? AND answer=? AND deleted_at=0 AND exact=0`, c.Prompt, d.Original, u.uid, c.ID, c.Idea, d.Question, d.Answer)
		case "duplicate":
			res, err = tx.ExecContext(ctx, `UPDATE items SET snoozed_until=? WHERE user_id=? AND id=? AND snoozed_until=? AND deleted_at=0`, d.Snooze, u.uid, c.ID, d.Until)
		default:
			return ErrPlanChanged
		}
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrPlanChanged
		}
	} else if state != "skipped" && state != "planned" && state != "expired" {
		return ErrPlanChanged
	}
	if _, err := tx.ExecContext(ctx, `UPDATE plan_decisions SET state='undone',undo_at=?,undo_by=? WHERE user_id=? AND stamp=?`, ts(now), actor, u.uid, d.ID); err != nil {
		return err
	}
	if state == "planned" && d.Prior != "" {
		var prior Proposal
		var body string
		err := tx.QueryRowContext(ctx, `SELECT payload FROM plan_decisions WHERE user_id=? AND stamp=? AND state='replaced'`, u.uid, d.Prior).Scan(&body)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if err = json.Unmarshal([]byte(body), &prior); err != nil {
			return err
		}
		card, err := u.planCard(ctx, tx, prior.Card.ID, now)
		if errors.Is(err, ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if card.Revision == prior.Card.Revision {
			_, err = tx.ExecContext(ctx, `UPDATE plan_decisions SET state='planned' WHERE user_id=? AND stamp=?`, u.uid, d.Prior)
		}
		return err
	}
	return nil
}

type PracticeResult struct {
	Question  string `json:"question"`
	Claim     string `json:"claim,omitempty"`
	CheckID   string `json:"check_id"`
	Verdict   string `json:"verdict"`
	Reason    string `json:"reason"`
	Reference string `json:"reference"`
	Lesson    string `json:"lesson,omitempty"`
	Followup  string `json:"followup,omitempty"`
	Reply     string `json:"-"`
}

func (u *UserStore) PracticeResult(ctx context.Context, id string) (PracticeResult, error) {
	var out PracticeResult
	var data string
	err := u.s.db.QueryRowContext(ctx, `SELECT a.reply,a.verdict,a.reason FROM plan_attempts a JOIN items t ON t.user_id=a.user_id AND t.id=a.item_id JOIN ideas i ON i.id=t.idea_id AND i.user_id=a.user_id WHERE a.user_id=? AND a.stamp=? AND t.deleted_at=0 AND i.deleted_at=0`, u.uid, id).Scan(&out.Reply, &out.Verdict, &data)
	if err != nil {
		return out, notFound(err)
	}
	err = json.Unmarshal([]byte(data), &out)
	return out, err
}
func (u *UserStore) FinishPractice(ctx context.Context, p Proposal, r PracticeResult, actor string, now time.Time) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return u.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE plan_decisions SET state='practiced' WHERE user_id=? AND stamp=? AND state='planned' AND item_id=?`, u.uid, p.ID, p.Card.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrPlanChanged
		}
		c, err := u.planCard(ctx, tx, p.Card.ID, now)
		if err != nil {
			return err
		}
		if c.Revision != p.Card.Revision {
			return ErrPlanChanged
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO plan_attempts(user_id,item_id,stamp,at,verdict,reason,reply,actor) VALUES(?,?,?,?,?,?,?,?)`, u.uid, c.ID, p.ID, ts(now), r.Verdict, string(data), r.Reply, actor)
		return err
	})
}

// NextPractice is the single elective at a session break. It never runs a
// library analysis or changes the due queue.
func (u *UserStore) NextPractice(ctx context.Context, now time.Time) (*Proposal, error) {
	var id string
	err := u.s.db.QueryRowContext(ctx, `SELECT stamp FROM plan_decisions WHERE user_id=? AND state='planned'`, u.uid).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p, err := u.CurrentPractice(ctx, id, now)
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrPlanChanged) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}
