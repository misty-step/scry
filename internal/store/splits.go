package store

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"scry/internal/repair"
)

//go:embed splits.sql
var splitSchema string

type SplitSettings struct {
	Remaining           int
	Automatic           bool
	Ceiling, Generation int64
}
type SplitRequest struct {
	ItemID     int64
	Revision   string
	Ceiling    int64
	Generation int64
}
type QuestionSplit struct {
	ID                                       int64        `json:"id"`
	ItemID                                   int64        `json:"card_id"`
	Original                                 repair.Card  `json:"original"`
	Proposal                                 repair.Split `json:"proposal"`
	State                                    string       `json:"state"`
	Source                                   string       `json:"source"`
	Actor                                    string       `json:"actor"`
	Child                                    int64        `json:"child_id,omitempty"`
	Created                                  int64        `json:"created"`
	Changed                                  int64        `json:"changed"`
	Owner, Idea, Latest, Ceiling, Generation int64        `json:"-"`
	Automatic                                bool         `json:"-"`
}

var ErrSplitBusy = errors.New("finish studying this card before changing it")

func (u *UserStore) splitSettings(ctx context.Context, q querier) (s SplitSettings, err error) {
	err = q.QueryRowContext(ctx, "SELECT remaining,automatic,ceiling,generation FROM split_settings WHERE user_id=?", u.uid).Scan(&s.Remaining, &s.Automatic, &s.Ceiling, &s.Generation)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return
}
func (u *UserStore) SplitSettings(ctx context.Context) (SplitSettings, error) {
	return u.splitSettings(ctx, u.s.db)
}

// One finite grant, never a recurring charge. A new grant cannot re-enable
// earlier queued work or authorize application of a previous proposal.
func (u *UserStore) ConfigureSplits(ctx context.Context, s SplitSettings, now time.Time) error {
	if (s.Remaining != 0 && s.Remaining != 10) || s.Ceiling <= 0 {
		return ErrPlanChanged
	}
	return u.tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO split_settings VALUES(?,0,0,0,0)`, u.uid)
		if err != nil {
			return err
		}
		if err = one(tx.ExecContext(ctx, `UPDATE split_settings SET remaining=?,automatic=?,ceiling=?,generation=generation+1 WHERE user_id=? AND generation=?`, s.Remaining, s.Automatic, s.Ceiling, u.uid, s.Generation)); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE question_splits SET state=CASE WHEN state='waiting' THEN 'suggested' ELSE 'cancelled' END,changed=? WHERE user_id=? AND generation>0 AND state IN ('queued','checking','waiting')`, ts(now), u.uid)
		return err
	})
}

func (u *UserStore) insertSplit(ctx context.Context, tx *sql.Tx, c PlanCard, p repair.Split, state, source string, settings SplitSettings, now time.Time) (int64, error) {
	original := repair.Card{Question: c.Prompt, Answer: c.Reference}
	raw, _ := json.Marshal(original)
	proposal, _ := json.Marshal(p)
	result, err := tx.ExecContext(ctx, `INSERT INTO question_splits(user_id,item_id,original,revision,idea,proposed,state,source,created,changed,ceiling,automatic,generation)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, u.uid, c.ID, string(raw), original.Revision(), c.Idea, string(proposal), state, source, ts(now), ts(now), settings.Ceiling, settings.Automatic, settings.Generation)
	if err != nil {
		return 0, err
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return 0, ErrPlanChanged
	}
	return result.LastInsertId()
}

// Called only by the signed-in question sheet. Notes and API submissions
// cannot request paid work. Stale or repeated requests remain plain reports.
func (u *UserStore) queueSplit(ctx context.Context, tx *sql.Tx, r SplitRequest, now time.Time) (bool, error) {
	if r.Ceiling <= 0 || r.Revision == "" {
		return false, nil
	}
	c, err := u.planCard(ctx, tx, r.ItemID, now)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	original := repair.Card{Question: c.Prompt, Answer: c.Reference}
	if c.Foundation != 0 || original.Revision() != r.Revision {
		return false, nil
	}
	s := SplitSettings{Ceiling: r.Ceiling}
	if r.Generation != 0 {
		s, err = u.splitSettings(ctx, tx)
		if err != nil {
			return false, err
		}
		if s.Generation != r.Generation || s.Remaining <= 0 || s.Ceiling != r.Ceiling {
			return false, nil
		}
	}
	var seen bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM question_splits WHERE user_id=? AND item_id=? AND revision=? AND source='Scry' AND state NOT IN ('failed','cancelled','superseded'))`, u.uid, c.ID, r.Revision).Scan(&seen)
	if err != nil || seen {
		return false, err
	}
	_, err = u.insertSplit(ctx, tx, c, repair.Split{}, "queued", "Scry", s, now)
	if errors.Is(err, ErrPlanChanged) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if r.Generation != 0 {
		_, err = tx.ExecContext(ctx, "UPDATE split_settings SET remaining=remaining-1 WHERE user_id=?", u.uid)
	}
	return true, err
}

func (u *UserStore) ProposeSplit(ctx context.Context, itemID int64, revision string, p repair.Split, actor string, now time.Time) (id int64, err error) {
	err = u.tx(ctx, func(tx *sql.Tx) error {
		c, err := u.planCard(ctx, tx, itemID, now)
		if err != nil {
			return err
		}
		if c.Foundation != 0 || revision != c.Revision || !p.Valid(repair.Card{Question: c.Prompt, Answer: c.Reference}) {
			return ErrPlanChanged
		}
		id, err = u.insertSplit(ctx, tx, c, p, "suggested", actor, SplitSettings{}, now)
		return err
	})
	return
}

const splitFields = `id,user_id,item_id,idea,original,proposed,state,source,actor,child,created,changed,ceiling,automatic,generation,latest`

func readSplit(row planScanner) (v QuestionSplit, err error) {
	var orig, prop string
	if err = row.Scan(&v.ID, &v.Owner, &v.ItemID, &v.Idea, &orig, &prop, &v.State, &v.Source, &v.Actor, &v.Child, &v.Created, &v.Changed, &v.Ceiling, &v.Automatic, &v.Generation, &v.Latest); err != nil {
		return v, notFound(err)
	}
	if err = json.Unmarshal([]byte(orig), &v.Original); err == nil {
		err = json.Unmarshal([]byte(prop), &v.Proposal)
	}
	return
}
func (u *UserStore) Splits(ctx context.Context, itemID, before int64) ([]QuestionSplit, error) {
	where := "user_id=?1 AND id<?2 AND EXISTS(SELECT 1 FROM items t JOIN ideas i ON i.id=t.idea_id WHERE t.id=question_splits.item_id AND t.user_id=?1 AND t.deleted_at=0 AND i.deleted_at=0)"
	if before == 0 {
		before = 1<<63 - 1
	}
	args := []any{u.uid, before}
	if itemID != 0 {
		where += " AND item_id=?3"
		args = append(args, itemID)
	}
	rows, err := u.s.db.QueryContext(ctx, "SELECT "+splitFields+" FROM question_splits WHERE "+where+" ORDER BY id DESC LIMIT 21", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []QuestionSplit{}
	for rows.Next() {
		v, err := readSplit(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

// Never reissue an uncertain billable call after a crash. The learner may
// request another check explicitly. A waiting job only retries the local write.
func (s *Store) ClaimSplit(ctx context.Context, now time.Time) (QuestionSplit, error) {
	var v QuestionSplit
	err := s.db.QueryRowContext(ctx, `SELECT id FROM question_splits WHERE state IN ('queued','checking','waiting')
 AND (state='queued' OR state='waiting' AND changed<=? OR state='checking' AND changed<=?) ORDER BY changed,id LIMIT 1`, ts(now)-15, ts(now)-180).Scan(&v.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return QuestionSplit{}, nil
	}
	if err != nil {
		return v, err
	}
	v, err = readSplit(s.db.QueryRowContext(ctx, `UPDATE question_splits SET state=CASE state WHEN 'checking' THEN 'failed' WHEN 'queued' THEN 'checking' ELSE state END,changed=? WHERE id=?
 AND (state='queued' OR state='waiting' AND changed<=? OR state='checking' AND changed<=?) RETURNING `+splitFields, ts(now), v.ID, ts(now)-15, ts(now)-180))
	if errors.Is(err, ErrNotFound) || v.State == "failed" {
		return QuestionSplit{}, nil
	}
	return v, err
}
func (u *UserStore) FinishSplit(ctx context.Context, job QuestionSplit, p repair.Split, verdict string, now time.Time) error {
	state := "failed"
	switch verdict {
	case "reject":
		state = "kept"
	case "safe", "review":
		if p.Valid(job.Original) {
			state = "suggested"
			if verdict == "safe" && job.Automatic && p.Extractive(job.Original) {
				state = "waiting"
			}
		}
	}
	if state == "failed" || state == "kept" {
		p = repair.Split{}
	}
	data, _ := json.Marshal(p)
	res, err := u.s.db.ExecContext(ctx, "UPDATE question_splits SET proposed=?,state=?,changed=? WHERE id=? AND user_id=? AND state='checking'", string(data), state, ts(now), job.ID, u.uid)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 && state == "waiting" {
		return u.AutoSplit(ctx, job.ID, now)
	}
	return nil
}

type automaticRepairKey struct{}

func (u *UserStore) AutoSplit(ctx context.Context, id int64, now time.Time) error {
	ctx = context.WithValue(ctx, automaticRepairKey{}, u.uid)
	err := u.DecideSplit(ctx, id, "auto", "Scry", now)
	if errors.Is(err, ErrSplitBusy) {
		return nil
	}
	if errors.Is(err, ErrPlanChanged) || errors.Is(err, ErrNotFound) {
		_, err = u.s.db.ExecContext(ctx, `UPDATE question_splits SET state='suggested' WHERE user_id=? AND id=? AND state='waiting'`, u.uid, id)
	}
	return err
}

func (u *UserStore) DecideSplit(ctx context.Context, id int64, action, actor string, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "UPDATE question_splits SET changed=changed WHERE user_id=? AND id=?", u.uid, id); err != nil {
			return err
		}
		v, err := readSplit(tx.QueryRowContext(ctx, "SELECT "+splitFields+" FROM question_splits WHERE user_id=? AND id=?", u.uid, id))
		if err != nil {
			return err
		}
		next := map[string]string{"auto": "applied", "apply": "applied", "skip": "dismissed", "undo": "undone"}[action]
		if next == "" {
			return ErrPlanChanged
		}
		if v.State == next {
			return nil
		}
		undo := action == "undo"
		if undo && v.State != "applied" || !undo && v.State != "suggested" && v.State != "waiting" {
			return ErrPlanChanged
		}
		if action == "auto" && (!v.Automatic || v.State != "waiting") {
			return ErrPlanChanged
		}
		if action != "skip" {
			if err := u.changeSplit(ctx, tx, &v, undo, action == "auto", actor, now); err != nil {
				return err
			}
		}
		return one(tx.ExecContext(ctx, `UPDATE question_splits SET state=?,actor=?,changed=?,child=?,latest=? WHERE user_id=? AND id=?`, next, actor, ts(now), v.Child, v.Latest, u.uid, id))
	})
}

func (u *UserStore) changeSplit(ctx context.Context, tx *sql.Tx, v *QuestionSplit, undo, auto bool, actor string, now time.Time) error {
	c, err := u.planCard(ctx, tx, v.ItemID, now)
	if err != nil {
		return err
	}
	if c.Idea != v.Idea || c.Foundation != 0 || !v.Proposal.Valid(v.Original) {
		return ErrPlanChanged
	}
	var busy bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM study_sessions ss JOIN session_items si ON si.session_id=ss.id
 WHERE ss.user_id=? AND ss.ended_at=0 AND si.item_id IN (?,?))`, u.uid, v.ItemID, v.Child).Scan(&busy)
	if err != nil {
		return err
	}
	if busy {
		return ErrSplitBusy
	}
	p := v.Proposal
	if undo {
		child, err := u.planCard(ctx, tx, v.Child, now)
		if err != nil {
			return err
		}
		if child.Latest != 0 || child.Idea != v.Idea || child.Prompt != p.Second.Question || child.Reference != p.Second.Answer || child.Foundation != 0 ||
			c.Latest != v.Latest || c.Prompt != p.First.Question || c.Reference != p.First.Answer {
			return ErrPlanChanged
		}
		var learned bool
		if err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM learn_runs WHERE user_id=? AND item_id=?)", u.uid, v.Child).Scan(&learned); err != nil {
			return err
		}
		if learned {
			return ErrPlanChanged
		}
		if err = one(tx.ExecContext(ctx, "UPDATE items SET deleted_at=? WHERE user_id=? AND id=? AND deleted_at=0", ts(now), u.uid, v.Child)); err != nil {
			return err
		}
		p.First = v.Original
	} else {
		if c.Prompt != v.Original.Question || c.Reference != v.Original.Answer || auto && c.Latest != 0 {
			return ErrPlanChanged
		}
		for _, part := range []repair.Card{p.First, p.Second} {
			var duplicate bool
			err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM items WHERE user_id=?1 AND id<>?2 AND deleted_at=0 AND exact=0
    AND substr(prompt,1,96)=substr(?3,1,96) AND prompt=?3)`, u.uid, c.ID, part.Question).Scan(&duplicate)
			if err != nil {
				return err
			}
			if duplicate {
				return ErrPlanChanged
			}
		}
		var material int64
		if err = tx.QueryRowContext(ctx, "SELECT coalesce(source_material_id,0) FROM items WHERE user_id=? AND id=?", u.uid, c.ID).Scan(&material); err != nil {
			return err
		}
		v.Child, err = u.addItem(ctx, tx, NewItem{IdeaID: v.Idea, Prompt: p.Second.Question, Answer: p.Second.Answer, Source: c.Source, sourceMaterialID: material, CreatedBy: fmt.Sprintf("%s (split of scry#%d)", actor, c.ID)}, now)
		if err != nil {
			return err
		}
		v.Latest = c.Latest
	}
	return one(tx.ExecContext(ctx, `UPDATE items SET prompt=?,answer=? WHERE id=? AND user_id=? AND deleted_at=0 AND exact=0`, p.First.Question, p.First.Answer, v.ItemID, u.uid))
}

func (u *UserStore) SplitChecking(ctx context.Context, id int64) (bool, error) {
	var current bool
	err := u.s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM question_splits WHERE user_id=? AND id=? AND state='checking')`, u.uid, id).Scan(&current)
	return current, err
}
