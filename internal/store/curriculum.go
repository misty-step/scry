package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

//go:embed curriculum.sql
var curriculumSchema string

var ErrPlanChanged = errors.New("practice plan changed")

type StudyGoal struct {
	Focus     string `json:"focus"`
	Goal      string `json:"goal"`
	Revision  int64  `json:"revision"`
	Remaining int    `json:"remaining"`
	Requested int    `json:"requested"`
	Run       int64  `json:"run"`
	State     string `json:"state"`
	Ceiling   int64  `json:"ceiling_micros"`
}
type PlanCard struct {
	ID         int64  `json:"card_id"`
	Idea       int64  `json:"idea_id"`
	Topic      string `json:"topic"`
	Prompt     string `json:"prompt"`
	Reference  string `json:"-"`
	Source     string `json:"-"`
	Pinned     bool   `json:"pinned"`
	Attempts   int    `json:"attempts"`
	Correct    int    `json:"correct"`
	Latest     int64  `json:"latest_review_id"`
	Revision   string `json:"revision"`
	Snooze     int64  `json:"-"`
	Due        int64  `json:"-"`
	Foundation int64  `json:"foundation_for,omitempty"`
}
type Insight struct {
	Kind         string `json:"kind"`
	Title        string `json:"title"`
	Reason       string `json:"reason"`
	Counterpoint string `json:"counterpoint"`
	Question     string `json:"question"`
	Answer       string `json:"answer,omitempty"`
	Lesson       string `json:"lesson,omitempty"`
	Followup     string `json:"followup,omitempty"`
}
type Proposal struct {
	ID   string   `json:"id"`
	From string   `json:"from"`
	Card PlanCard `json:"card"`
	Insight
	Peer int64 `json:"other_card_id,omitempty"`
}

// Exercise excludes library changes, even if an edit has a question and key.
func (p Proposal) Exercise() bool {
	switch p.Kind {
	case "check", "bridge", "prerequisite", "advance", "foundation", "retry", "extend":
		return true
	}
	return false
}

type PlanDecision struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	CardID   int64  `json:"card_id"`
	State    string `json:"state"`
	Actor    string `json:"actor"`
	At       int64  `json:"at"`
	Later    string `json:"later_recall,omitempty"`
	Result   string `json:"practice_result,omitempty"`
	Assisted bool   `json:"assisted,omitempty"`
}
type PracticePlan struct {
	Goal        StudyGoal      `json:"goal"`
	Cards       int            `json:"cards"`
	Reviewed    int            `json:"reviewed"`
	Reviews     int            `json:"reviews"`
	Analyzed    int            `json:"analyzed"`
	Suggestions []Proposal     `json:"suggestions"`
	Planned     *Proposal      `json:"planned,omitempty"`
	Recent      []PlanDecision `json:"recent"`
}

func planKey(values ...any) string {
	b, _ := json.Marshal(values)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:16])
}
func (u *UserStore) goal(ctx context.Context, q querier) (StudyGoal, error) {
	g := StudyGoal{Focus: "balanced"}
	err := q.QueryRowContext(ctx, `SELECT focus,goal,revision,remaining,requested,run,state,ceiling FROM study_goals WHERE user_id=?`, u.uid).Scan(&g.Focus, &g.Goal, &g.Revision, &g.Remaining, &g.Requested, &g.Run, &g.State, &g.Ceiling)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return g, err
}
func (u *UserStore) SetStudyGoal(ctx context.Context, g StudyGoal, actor string) error {
	if len(g.Goal) > 920 || g.Revision < 0 {
		return ErrPlanChanged
	}
	switch g.Focus {
	case "balanced", "foundations", "apply", "advance", "quality":
	default:
		return ErrPlanChanged
	}
	return u.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO study_goals(user_id) VALUES(?)`, u.uid); err != nil {
			return err
		}
		cur, err := u.goal(ctx, tx)
		if err != nil {
			return err
		}
		if cur.Focus == g.Focus && cur.Goal == g.Goal {
			return nil
		}
		if cur.Revision != g.Revision {
			return ErrPlanChanged
		}
		_, err = tx.ExecContext(ctx, `UPDATE study_goals SET goal=?,focus=?,revision=revision+1,remaining=0,state='',actor=? WHERE user_id=?`, g.Goal, g.Focus, actor, u.uid)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM plan_candidates WHERE user_id=? AND source='Scry'`, u.uid)
		return err
	})
}

const planJoin = ` CROSS JOIN items t ON t.id=s.item_id AND t.user_id=s.user_id
 CROSS JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
 WHERE s.user_id=?1 AND t.deleted_at=0 AND i.deleted_at=0`
const planFrom = ` FROM plan_scans s`
const planLive = planFrom + planJoin
const planEligible = planLive + planFilters
const planFilters = ` AND t.exact=0 AND t.topology_held=0 AND t.snoozed_until<=?2
 AND instr(t.prompt,'[…]')=0 AND length(cast(t.prompt as blob))<=1000 AND length(cast(t.answer as blob))<=2000
 AND NOT EXISTS(SELECT 1 FROM paused_topics pt WHERE pt.user_id=t.user_id AND (pt.idea_id=i.id OR pt.idea_id=i.parent_id))
 AND NOT EXISTS(SELECT 1 FROM card_visual_aids v WHERE v.user_id=t.user_id AND v.card_id=t.id AND v.active=1 AND v.role='quiz_front')
 AND ` + notHeld
const planFields = `SELECT t.id,t.idea_id,i.title,t.prompt,t.answer,t.source,i.pinned,s.attempts,s.successes,s.latest,t.snoozed_until,t.due_at,
 COALESCE((SELECT b.parent_item_id FROM item_bridges b JOIN items parent ON parent.id=b.parent_item_id AND parent.user_id=b.user_id JOIN ideas pi ON pi.id=parent.idea_id AND pi.user_id=parent.user_id WHERE b.user_id=t.user_id AND b.bridge_item_id=t.id AND b.ended_at=0 AND parent.deleted_at=0 AND pi.deleted_at=0 LIMIT 1),0)`

type planScanner interface{ Scan(...any) error }

func (u *UserStore) scanPlanCard(row planScanner) (c PlanCard, err error) {
	err = row.Scan(&c.ID, &c.Idea, &c.Topic, &c.Prompt, &c.Reference, &c.Source, &c.Pinned, &c.Attempts, &c.Correct, &c.Latest, &c.Snooze, &c.Due, &c.Foundation)
	c.Revision = planKey(u.uid, c, c.Reference, c.Source, c.Snooze, c.Due)
	return
}
func (u *UserStore) planCard(ctx context.Context, q querier, id int64, now time.Time) (PlanCard, error) {
	c, err := u.scanPlanCard(q.QueryRowContext(ctx, planFields+planEligible+` AND t.id=?3`, u.uid, ts(now), id))
	return c, notFound(err)
}
func (u *UserStore) PlanCard(ctx context.Context, id int64, now time.Time) (PlanCard, error) {
	return u.planCard(ctx, u.s.db, id, now)
}
func (u *UserStore) planCards(ctx context.Context, q querier, sqlText string, args ...any) ([]PlanCard, error) {
	rows, err := q.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var cards []PlanCard
	for rows.Next() {
		c, err := u.scanPlanCard(rows)
		if err != nil {
			return nil, err
		}
		cards = append(cards, c)
	}
	return cards, rows.Err()
}
func proposal(c PlanCard, source string, p Insight, peer int64) Proposal {
	return Proposal{ID: planKey(c.Revision, source, p, peer), From: source, Card: c, Insight: p, Peer: peer}
}
func (u *UserStore) Propose(ctx context.Context, id int64, revision string, p Insight, actor string, now time.Time) (Proposal, error) {
	var out Proposal
	err := u.tx(ctx, func(tx *sql.Tx) error {
		c, err := u.planCard(ctx, tx, id, now)
		if err != nil {
			return err
		}
		if revision != c.Revision {
			return ErrPlanChanged
		}
		out = proposal(c, actor, p, 0)
		return u.saveProposal(ctx, tx, out, now)
	})
	return out, err
}
func (u *UserStore) saveProposal(ctx context.Context, q querier, p Proposal, now time.Time) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = q.ExecContext(ctx, `INSERT OR IGNORE INTO plan_candidates(user_id,item_id,stamp,source,body,created) VALUES(?,?,?,?,?,?)`, u.uid, p.Card.ID, p.ID, p.From, string(raw), ts(now))
	return err
}

// A stored grade is evidence about this prompt version. It is never used
// to label a misconception. Include successes alongside failed attempts.
type PlanEvidence struct {
	Day      string `json:"day"`
	Verdict  string `json:"verdict"`
	Answer   string `json:"-"`
	Assisted bool   `json:"assisted"`
	Previous bool   `json:"previous"`
}

func (u *UserStore) PlanEvidence(ctx context.Context, id int64, loc *time.Location) ([]PlanEvidence, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT r.at,r.verdict,r.answer,(r.judge='agent' OR r.practice OR r.revealed OR trim(r.answer)=''),r.graded_prompt<>t.prompt OR r.graded_expected<>t.answer FROM reviews r JOIN items t ON t.id=r.item_id AND t.user_id=r.user_id JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id WHERE r.user_id=? AND t.id=? AND t.deleted_at=0 AND i.deleted_at=0 ORDER BY r.at DESC,r.id DESC LIMIT 6`, u.uid, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PlanEvidence
	for rows.Next() {
		var e PlanEvidence
		var at int64
		if err = rows.Scan(&at, &e.Verdict, &e.Answer, &e.Assisted, &e.Previous); err != nil {
			return nil, err
		}
		e.Day = tm(at).In(loc).Format("2006-01-02")
		out = append(out, e)
	}
	return out, rows.Err()
}

func (u *UserStore) PracticePlan(ctx context.Context, now time.Time) (plan PracticePlan, err error) {
	err = u.tx(ctx, func(tx *sql.Tx) error {
		if e := u.loadChoices(ctx, tx, &plan, now); e != nil {
			return e
		}
		if e := u.loadDecisions(ctx, tx, &plan); e != nil {
			return e
		}
		return tx.QueryRowContext(ctx, `SELECT (SELECT coalesce(sum(cards),0)`+liveConceptsSQL+`),count(*),coalesce(sum(s.events),0),
 (SELECT count(*)`+planLive+` AND s.analyzed>=0 AND s.analyzed=?2)`+planLive+` AND s.events>0`, u.uid, plan.Goal.Revision).Scan(&plan.Cards, &plan.Reviewed, &plan.Reviews, &plan.Analyzed)
	})
	return
}

// PracticeChoices returns just the goal, saved exercise and current offers.
// Study doesn't need the full coverage counts or decision history.
func (u *UserStore) PracticeChoices(ctx context.Context, now time.Time) (plan PracticePlan, err error) {
	err = u.tx(ctx, func(tx *sql.Tx) error {
		return u.loadChoices(ctx, tx, &plan, now)
	})
	return
}

// loadChoices is shared by display and submission. Avoid scanning whole-library
// coverage while revalidating an exercise under the SQLite write lock.
func (u *UserStore) loadChoices(ctx context.Context, tx *sql.Tx, plan *PracticePlan, now time.Time) error {
	var err error
	plan.Goal, err = u.goal(ctx, tx)
	if err != nil {
		return err
	}
	p, err := u.plannedPractice(ctx, tx, "", now)
	if err == nil {
		plan.Planned = &p
	} else if !errors.Is(err, ErrPlanChanged) && !errors.Is(err, ErrNotFound) {
		return err
	}
	plan.Suggestions = []Proposal{}
	candidates, err := u.suggestions(ctx, tx, now, plan.Goal)
	if err != nil {
		return err
	}
	for _, p := range candidates {
		if plan.Planned != nil && plan.Planned.Card.ID == p.Card.ID {
			continue
		}
		var hide bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM plan_decisions WHERE user_id=? AND stamp=? AND state<>'undone')`, u.uid, p.ID).Scan(&hide); err != nil {
			return err
		}
		if !hide {
			plan.Suggestions = append(plan.Suggestions, p)
		}
		if len(plan.Suggestions) == 12 {
			break
		}
	}
	return nil
}

func (u *UserStore) suggestions(ctx context.Context, tx *sql.Tx, now time.Time, g StudyGoal) ([]Proposal, error) {
	var all []Proposal
	rows, err := tx.QueryContext(ctx, `SELECT body FROM plan_candidates c WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM plan_decisions d WHERE d.user_id=c.user_id AND d.stamp=c.stamp AND d.state<>'undone') ORDER BY created DESC,rowid DESC LIMIT 32`, u.uid)
	if err != nil {
		return nil, err
	}
	var drafts []Proposal
	for rows.Next() {
		var p Proposal
		var raw string
		if err = rows.Scan(&raw); err != nil {
			rows.Close()
			return nil, err
		}
		if json.Unmarshal([]byte(raw), &p) == nil {
			drafts = append(drafts, p)
		}
	}
	if err = rows.Close(); err != nil {
		return nil, err
	}
	for _, p := range drafts {
		c, e := u.planCard(ctx, tx, p.Card.ID, now)
		if errors.Is(e, ErrNotFound) {
			continue
		}
		if e != nil {
			return nil, e
		}
		if c.Revision == p.Card.Revision {
			p.Card = c
			all = append(all, p)
		}
	}
	// Restrict expensive evidence reads to people’s actual attempts.
	sets := []string{
		` FROM item_bridges live INDEXED BY item_bridges_active CROSS JOIN plan_scans s ON s.item_id=live.bridge_item_id AND s.user_id=live.user_id` + planJoin + planFilters + ` AND live.user_id=?1 AND live.ended_at=0 ORDER BY i.pinned DESC,t.id LIMIT 6`,
		planEligible + ` AND s.attempts>=2 AND s.reviewed>=?3 AND s.attempts>s.successes ORDER BY s.reviewed DESC,s.item_id LIMIT 24`,
		planFrom + ` INDEXED BY plan_strong` + planJoin + planFilters + ` AND s.successes>=2 ORDER BY s.reviewed DESC,s.item_id LIMIT 12`,
	}
	for n, where := range sets {
		args := []any{u.uid, ts(now)}
		if n == 1 {
			args = append(args, ts(now.AddDate(0, 0, -30)))
		}
		cards, e := u.planCards(ctx, tx, planFields+where, args...)
		if e != nil {
			return nil, e
		}
		seen := map[int64]bool{}
		for _, c := range cards {
			var p Insight
			switch n {
			case 0:
				if c.Foundation == 0 {
					continue
				}
				p = Insight{Kind: "foundation", Title: "Start with this step", Question: c.Prompt, Reason: "This lesson supports a question on hold.", Counterpoint: "You may already know it. An optional check won’t change the hold."}
			case 1:
				step, e := u.currentDifficulty(ctx, tx, c.ID, now)
				if e != nil {
					return nil, e
				}
				if !step {
					continue
				}
				p = Insight{Kind: "retry", Title: "Try this question again", Question: c.Prompt, Reason: "Your last two answers missed part of this question.", Counterpoint: "The wording may be getting in the way."}
			case 2:
				if c.Correct != c.Attempts || seen[c.Idea] {
					continue
				}
				seen[c.Idea] = true
				p = Insight{Kind: "extend", Title: "Recall it again", Question: c.Prompt, Reason: fmt.Sprintf("You’ve answered this question correctly %d times.", c.Correct), Counterpoint: "A familiar question can feel easier."}
			}
			all = append(all, proposal(c, "Library", p, 0))
		}
	}
	copies, e := u.planCards(ctx, tx, planFields+planFrom+` INDEXED BY plan_copies`+planJoin+planFilters+` AND s.repeated=1 AND s.events=0 AND t.variant_group_id IS NULL AND EXISTS (SELECT 1 FROM items j INDEXED BY plan_repeats JOIN ideas ji ON ji.id=j.idea_id AND ji.user_id=j.user_id WHERE j.user_id=t.user_id AND j.deleted_at=0 AND j.exact=0 AND ji.deleted_at=0 AND substr(j.prompt,1,96)=substr(t.prompt,1,96) AND j.id<t.id AND j.prompt=t.prompt AND j.answer=t.answer) LIMIT 5`, u.uid, ts(now))
	if e != nil {
		return nil, e
	}
	for _, c := range copies {
		if c.Foundation != 0 {
			continue
		}
		var first int64
		e = tx.QueryRowContext(ctx, `SELECT t.id FROM items t INDEXED BY plan_repeats CROSS JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
  WHERE t.user_id=?1 AND t.deleted_at=0 AND i.deleted_at=0`+planFilters+` AND substr(t.prompt,1,96)=substr(?3,1,96) AND t.prompt=?3 AND t.answer=?4 AND t.id<?5 ORDER BY t.id LIMIT 1`, u.uid, ts(now), c.Prompt, c.Reference, c.ID).Scan(&first)
		if errors.Is(e, sql.ErrNoRows) {
			continue
		}
		if e != nil {
			return nil, e
		}
		all = append(all, proposal(c, "Library", Insight{Kind: "duplicate", Title: "Give one copy a break", Question: c.Prompt, Reason: "Two cards have the same question and answer. This copy has no reviews.", Counterpoint: "Both cards stay in their topics. Leave them separate if the contexts matter."}, first))
	}
	sort.SliceStable(all, func(i, j int) bool { return priority(all[i], g) > priority(all[j], g) })
	if len(drafts) > 0 {
		if err := u.preferFollowup(ctx, tx, all, g, now); err != nil {
			return nil, err
		}
	}
	return all, nil
}

// A new review expires a saved exercise. After a direct miss, keep the
// learner's intent only when there's a different exercise authored against
// the new evidence. Never revive the old prompt or silently accept a plan.
func (u *UserStore) preferFollowup(ctx context.Context, tx *sql.Tx, all []Proposal, goal StudyGoal, now time.Time) error {
	var id int64
	var previous string
	err := tx.QueryRowContext(ctx, `WITH last AS (
 SELECT item_id,payload,state,at FROM plan_decisions WHERE user_id=?1 ORDER BY at DESC,rowid DESC LIMIT 1
 ) SELECT t.id,json_extract(d.payload,'$.question') FROM last d
 JOIN items t ON t.user_id=?1 AND t.id=d.item_id
 JOIN plan_scans s ON s.user_id=?1 AND s.item_id=t.id
 JOIN reviews r ON r.user_id=?1 AND r.id=s.latest AND r.item_id=t.id
 WHERE d.state='expired' AND json_extract(d.payload,'$.goal_revision')=?2
 AND t.idea_id=json_extract(d.payload,'$.card.idea_id') AND t.prompt=json_extract(d.payload,'$.card.prompt')
 AND t.answer=json_extract(d.payload,'$.Original') AND r.id>json_extract(d.payload,'$.card.latest_review_id')
 AND r.at>=d.at AND r.at>=?3 AND r.practice=0 AND r.revealed=0 AND r.judge<>'agent'
 AND trim(r.answer)<>'' AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer
 AND r.verdict IN ('missed','close')`, u.uid, goal.Revision, ts(now.AddDate(0, 0, -30))).Scan(&id, &previous)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	for i, p := range all {
		if p.Card.ID != id || !p.Exercise() || p.From == "Library" || strings.EqualFold(strings.TrimSpace(p.Question), strings.TrimSpace(previous)) || strings.EqualFold(strings.TrimSpace(p.Question), strings.TrimSpace(p.Card.Prompt)) {
			continue
		}
		// Pinned material still has first claim.
		at := 0
		if !p.Card.Pinned {
			for j := 0; j < i; j++ {
				if all[j].Card.Pinned {
					at = j + 1
				}
			}
		}
		copy(all[at+1:i+1], all[at:i])
		all[at] = p
		break
	}
	return nil
}

func priority(p Proposal, g StudyGoal) int {
	score := 0
	if p.Card.Pinned {
		score += 20
	}
	if p.From != "Library" {
		score += 10
	}
	if p.Kind == "foundation" {
		score += 3
	}
	group := map[string]string{"foundation": "foundations", "prerequisite": "foundations", "bridge": "foundations", "advance": "advance", "extend": "advance", "check": "apply", "retry": "apply", "edit": "quality", "duplicate": "quality"}[p.Kind]
	if g.Focus == group {
		score += 50
	}
	for _, w := range strings.Fields(strings.ToLower(g.Goal)) {
		if len(w) > 3 && strings.Contains(strings.ToLower(p.Card.Topic+" "+p.Question+" "+p.Title), w) {
			score += 5
		}
	}
	return score
}
func (u *UserStore) currentDifficulty(ctx context.Context, q querier, id int64, now time.Time) (bool, error) {
	var matches int
	err := q.QueryRowContext(ctx, `SELECT count(*) FROM (SELECT r.verdict,r.graded_prompt,r.graded_expected,t.prompt,t.answer FROM reviews r JOIN items t ON t.id=r.item_id AND t.user_id=r.user_id WHERE r.user_id=? AND r.item_id=? AND r.judge<>'agent' AND r.at>=? AND `+fitWritten+` ORDER BY r.at DESC,r.id DESC LIMIT 2) WHERE verdict<>'right' AND graded_prompt=prompt AND graded_expected=answer`, u.uid, id, ts(now.AddDate(0, 0, -30))).Scan(&matches)
	return matches == 2, err
}
