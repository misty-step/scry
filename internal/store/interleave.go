package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode"
)

// [S111-1] One interleaved session across every deck.
//
// A deck is a top-level idea (a starter set, a book, a topic): an item's
// deck is its idea's parent, or the idea itself when it is top-level.
//
// first_presentations records actual first exposure, not queue placement.
const firstPresentationsSchema = `CREATE TABLE IF NOT EXISTS first_presentations (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  session_id INTEGER NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL,
  shown      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, item_id)
)`

// StudyCandidate is an item that may go into a study session, with the
// deck (top-level idea) it belongs to.
type StudyCandidate struct {
	Item
	Deck         int64
	Pinned       bool
	InFocus      bool // inherited from the topic, below a direct pin
	GoalPriority int
	AcceptedStep bool // the one bridge reserved for first use of spare room [FIT-1]
	deckTitle    string
}

// Priority ranks learner choices within the reserved reviews or introductions.
func (c *StudyCandidate) Priority() int {
	if c.Pinned {
		return 2
	}
	if c.InFocus {
		return 1
	}
	return 0
}

// candidateScan scans an item row followed by its deck and concept priority.
type candidateScan struct {
	rows      *sql.Rows
	candidate *StudyCandidate
}

func (c candidateScan) Scan(dest ...any) error {
	return c.rows.Scan(append(dest, &c.candidate.Deck, &c.candidate.Pinned, &c.candidate.InFocus, &c.candidate.deckTitle)...)
}

// [TOPICS-2] One root preference includes future children. A direct pin
// belongs to one concept, even when it sits on a topic with children.
const focusRoots = `SELECT id FROM ideas INDEXED BY ideas_topic_focus
	WHERE user_id=?1 AND deleted_at=0 AND parent_id IS NULL AND topic_focus=1`
const topicFocus = `(i.pinned=0 AND coalesce(i.parent_id,i.id) IN (` + focusRoots + `))`
const studyCandidateCols = `SELECT ` + itemCols + `, COALESCE(i.parent_id, i.id), i.pinned, ` + topicFocus + ` AS in_focus,
 COALESCE((SELECT title FROM ideas root WHERE root.id=i.parent_id AND root.user_id=i.user_id AND root.deleted_at=0),'')`
const studyCandidateFilter = materialJoin + liveStudy + ` AND t.due_at < ?2`
const studyDueReviewsSQL = studyCandidateCols + agentReviewFrom + studyCandidateFilter +
	` AND t.reps != 0 AND t.reps > 0 ORDER BY t.due_at, t.id LIMIT ?4`
const studyDueFreshSQL = studyCandidateCols + ` FROM items t INDEXED BY items_study_new_created` + studyIdeaJoin + studyCandidateFilter +
	` AND t.reps = 0 AND i.pinned = 0 AND NOT ` + topicFocus + ` ORDER BY t.created_at, t.id LIMIT ?4`

// [FOCUS-1] Look up a named topic even beyond the ordinary candidate page.
// Limit both the concept fan-out and the extra cards. Every eligibility
// condition from ordinary study still applies, including explicit scope.
const studyNamedFreshSQL = `WITH named AS MATERIALIZED (
	SELECT id FROM ideas INDEXED BY ideas_study_title WHERE user_id=?1 AND deleted_at=0
	AND title COLLATE NOCASE IN (SELECT value FROM json_each(?5)) LIMIT 8
), targets AS MATERIALIZED (
	SELECT id FROM named UNION ALL
	SELECT id FROM ideas WHERE user_id=?1 AND parent_id IN named AND deleted_at=0 LIMIT 32
) ` + studyCandidateCols + ` FROM targets c
	CROSS JOIN ideas i ON i.id=c.id AND i.user_id=?1
	CROSS JOIN items t INDEXED BY items_goal_new ON t.user_id=i.user_id AND t.idea_id=i.id` + studyCandidateFilter +
	` AND t.reps=0 AND t.topology_held=0 AND i.pinned=0 AND NOT ` + topicFocus + ` LIMIT ?4`

func aimWords(s string) []string {
	return strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) })
}

// Only rank content. The aim never changes a grade, a due time or a hold.
type studyAim map[string]bool

func newStudyAim(goal string) (studyAim, string) {
	words := aimWords(goal)
	terms := studyAim{}
	var titles []string
	for i, w := range words {
		switch w {
		case "a", "an", "the", "and", "in", "of", "to", "for", "my", "i", "want", "learn", "understand", "practice", "how", "can", "use", "with", "on":
			continue
		}
		terms[w] = true
		for n := 1; n <= min(6, len(words)-i) && len(titles) < 128; n++ {
			titles = append(titles, strings.Join(words[i:i+n], " "))
		}
	}
	data, _ := json.Marshal(titles)
	return terms, string(data)
}

func (aim studyAim) rank(cards []StudyCandidate) {
	if len(aim) == 0 {
		return
	}
	for i, c := range cards {
		score := 0
		for _, w := range aimWords(c.deckTitle + " " + c.IdeaTitle + " " + c.TextTitle) {
			if aim[w] {
				score += 2
			}
		}
		if !c.Exact {
			for _, w := range aimWords(c.Prompt) {
				if aim[w] {
					score++
					break
				}
			}
		}
		cards[i].GoalPriority = score
	}
}

// Start at the pins, so a recent addition can beat an arbitrarily large
// backlog without sorting every unreviewed card in the library.
const studyPinnedFreshSQL = studyCandidateCols + `
	FROM ideas i INDEXED BY ideas_study_pinned CROSS JOIN items t INDEXED BY items_concept_ready
	ON t.user_id=i.user_id AND t.idea_id=i.id` + studyCandidateFilter +
	` AND i.pinned=1 AND t.reps=0 AND t.topology_held=0 ORDER BY t.created_at, t.id LIMIT ?4`

// Seek into focused topics and their children before limiting ordinary
// introductions. The three fresh queries are disjoint in one read snapshot.
const studyFocusFreshSQL = `WITH roots AS MATERIALIZED (` + focusRoots + `),
	family AS (SELECT id FROM roots UNION ALL
		SELECT i.id FROM roots r CROSS JOIN ideas i
		WHERE i.user_id=?1 AND i.parent_id=r.id AND i.deleted_at=0)
	` + studyCandidateCols + ` FROM family f CROSS JOIN ideas i ON i.id=f.id AND i.user_id=?1
	CROSS JOIN items t INDEXED BY items_concept_ready ON t.user_id=i.user_id AND t.idea_id=i.id` + studyCandidateFilter +
	` AND i.pinned=0 AND t.reps=0 AND t.topology_held=0 ORDER BY t.created_at,t.id LIMIT ?4`

// [FIT-1] Look up only this learner's open holds. Either card can have
// moved to another idea since acceptance. A trashed parent no longer
// needs priority, even if its bridge is still available for ordinary Study.
const studyBridgeFrom = `
	FROM item_bridges b INDEXED BY item_bridges_active
	CROSS JOIN items t ON t.id=b.bridge_item_id AND t.user_id=b.user_id
	CROSS JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
	CROSS JOIN items p ON p.id=b.parent_item_id AND p.user_id=b.user_id
	CROSS JOIN ideas pi ON pi.id=p.idea_id AND pi.user_id=p.user_id`
const studyBridgeFilter = ` AND b.user_id=?1 AND b.ended_at=0 AND p.deleted_at=0 AND pi.deleted_at=0
	AND t.exact=0 AND t.topology_held=0`
const studyBridgeFreshSQL = studyCandidateCols + studyBridgeFrom + studyCandidateFilter + studyBridgeFilter +
	` AND t.reps=0 ORDER BY i.pinned DESC, in_focus DESC, b.created_at, b.id LIMIT ?4`

// StudyCandidates lists what a session may hold: due reviews (reviewed
// at least once, due before the given moment), earliest due first, at
// most reviewLimit of them; and new cards (never reviewed) whose time has
// come, pinned first then goal matches then oldest with a single bridge priority within
// its group, at most newLimit. A card held by bridges, removed,
// or snoozed past the moment is left out. scope, when not zero, keeps only
// the items of that idea and of the ideas inside it (a focused session).
func (u *UserStore) StudyCandidates(ctx context.Context, before time.Time, scope int64, reviewLimit, newLimit int) (reviews, fresh []StudyCandidate, err error) {
	// A concurrent pin change cannot duplicate or drop cards between pages.
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	query := func(statement string, limit int, extra ...any) ([]StudyCandidate, error) {
		rows, err := tx.QueryContext(ctx, statement, append([]any{u.uid, ts(before), scope, limit}, extra...)...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []StudyCandidate
		for rows.Next() {
			var c StudyCandidate
			it, err := scanItem(candidateScan{rows, &c})
			if err != nil {
				return nil, err
			}
			c.Item = it
			out = append(out, c)
		}
		return out, rows.Err()
	}
	if reviews, err = query(studyDueReviewsSQL, reviewLimit); err != nil {
		return nil, nil, err
	}
	goal, err := u.goal(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	aim, titles := newStudyAim(goal.Goal)
	aim.rank(reviews) // selection still happens in urgency order
	// Find one accepted step before truncating any priority group. The
	// ordinary pages may already contain it, so count it only once.
	step, err := query(studyBridgeFreshSQL, 1)
	if err != nil {
		return nil, nil, err
	}
	if fresh, err = query(studyPinnedFreshSQL, newLimit); err != nil {
		return nil, nil, err
	}
	pinned := len(fresh)
	if pinned < newLimit {
		focused, err := query(studyFocusFreshSQL, newLimit-pinned)
		if err != nil {
			return nil, nil, err
		}
		fresh = append(fresh, focused...)
	}
	preferred := len(fresh)
	if preferred < newLimit {
		ordinary, err := query(studyDueFreshSQL, newLimit-preferred)
		if err != nil {
			return nil, nil, err
		}
		fresh = append(fresh, ordinary...)
		if len(aim) > 0 {
			named, err := query(studyNamedFreshSQL, min(newLimit, 32), titles)
			if err != nil {
				return nil, nil, err
			}
			seen := make(map[int64]bool, len(fresh))
			for _, c := range fresh {
				seen[c.ID] = true
			}
			for _, c := range named {
				if !seen[c.ID] {
					fresh = append(fresh, c)
					seen[c.ID] = true
				}
			}
		}
	}
	if len(aim) > 0 {
		aim.rank(fresh)
		for _, group := range [][]StudyCandidate{fresh[:pinned], fresh[pinned:preferred], fresh[preferred:]} {
			slices.SortStableFunc(group, func(a, b StudyCandidate) int { return cmp.Compare(b.GoalPriority, a.GoalPriority) })
		}
		fresh = fresh[:min(len(fresh), newLimit)]
	}
	if len(step) != 0 {
		at := preferred
		if step[0].Pinned {
			at = 0
		} else if step[0].InFocus {
			at = pinned
		}
		if at < newLimit {
			fresh = slices.DeleteFunc(fresh, func(c StudyCandidate) bool { return c.ID == step[0].ID })
			step[0].AcceptedStep = true
			fresh = slices.Insert(fresh, at, step[0])
			fresh = fresh[:min(len(fresh), newLimit)]
		}
	}
	return reviews, fresh, nil
}

// PresentedOn lists the cards first presented on the learner's local day.
func (u *UserStore) PresentedOn(ctx context.Context, day string) (map[int64]int64, error) {
	return u.presentations(ctx, u.s.db, `fp.day = ?2`, day)
}

// PresentedPending lists live cards already presented on any day but not yet
// scored. The daily charge and headroom reservation cannot be spent twice.
func (u *UserStore) PresentedPending(ctx context.Context) (map[int64]int64, error) {
	return u.presentations(ctx, u.s.db, `EXISTS (SELECT 1`+itemFrom+`
		WHERE t.id = fp.item_id AND t.user_id = fp.user_id AND t.reps = 0 AND
		t.deleted_at = 0 AND i.deleted_at = 0 AND`+notHeld+`)`)
}

func (u *UserStore) presentations(ctx context.Context, q querier, filter string, args ...any) (map[int64]int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT fp.item_id, fp.session_id FROM first_presentations fp
		WHERE fp.user_id = ?1 AND fp.shown = 1 AND `+filter, append([]any{u.uid}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]int64{}
	for rows.Next() {
		var id, session int64
		if err := rows.Scan(&id, &session); err != nil {
			return nil, err
		}
		out[id] = session
	}
	return out, rows.Err()
}

type StudyMode int

const (
	StudyScheduled StudyMode = iota
	StudyOverride
	StudyPractice
	StudyStudioPractice
)

func (mode StudyMode) IsPractice() bool { return mode == StudyPractice || mode == StudyStudioPractice }

// SessionPlan is a session to start, in order. DailyNew and WorkingCap
// apply to scheduled plans; the override ignores only WorkingCap.
type SessionPlan struct {
	Items      []int64
	Day        string
	DailyNew   int
	WorkingCap int
	Scope      int64
	Mode       StudyMode
	Now        time.Time
	DueBefore  time.Time // zero for practice and manually assembled sessions
	RequireOne bool
	FromStudio bool
	ActiveID   int64 // observed active session when launching from Studio
}

var ErrNothingToStudy = errors.New("nothing to study")

// StartStudy rechecks admission limits under the write lock. Queuing a
// card does not spend the day or reserve working-set headroom.
func (u *UserStore) StartStudy(ctx context.Context, p SessionPlan) (int64, error) {
	var id int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		pending, err := u.presentations(ctx, tx, `EXISTS (SELECT 1 FROM items
			WHERE id = fp.item_id AND user_id = fp.user_id AND reps = 0)`)
		if err != nil {
			return err
		}
		room := len(p.Items)
		if p.DailyNew > 0 && !p.Mode.IsPractice() {
			today, err := u.presentations(ctx, tx, `fp.day = ?2`, p.Day)
			if err != nil {
				return err
			}
			room = p.DailyNew - len(today)
			if p.Mode != StudyOverride {
				active, reserved, err := u.workingSet(ctx, tx, p.Scope)
				if err != nil {
					return err
				}
				room = min(room, p.WorkingCap-active-reserved)
			}
		}

		var studioParent int64
		if p.FromStudio {
			var observed int64
			if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0),
				COALESCE(MAX(CASE WHEN pending_review_id != 0 THEN id ELSE studio_parent_id END), 0)
				FROM study_sessions WHERE user_id = ? AND ended_at = 0`, u.uid).Scan(&observed, &studioParent); err != nil {
				return err
			}
			if observed != p.ActiveID {
				return ErrStudioSessionChanged
			}
		}
		if err := u.replaceStudy(ctx, tx, p.Now, p.FromStudio); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO study_sessions (user_id, started_at, scope_idea_id, study_mode, studio_parent_id)
			VALUES (?, ?, ?, ?, ?)`, u.uid, ts(p.Now), p.Scope, p.Mode, studioParent)
		if err != nil {
			return err
		}
		id, _ = res.LastInsertId()
		placed := 0
		queue := append([]int64(nil), p.Items...)
		for pos, item := range queue {
			var reps int
			var group sql.NullInt64
			err := tx.QueryRowContext(ctx, `SELECT t.reps,t.variant_group_id`+itemFrom+`
				WHERE t.user_id = ?1 AND t.id = ?2 AND t.deleted_at = 0 AND i.deleted_at = 0 AND (?4 = 0 OR t.due_at < ?4) AND`+notHeld+studyScope, u.uid, item, p.Scope, ts(p.DueBefore)).Scan(&reps, &group)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			if group.Valid && !p.Mode.IsPractice() {

				var oldest int64
				err := tx.QueryRowContext(ctx, `SELECT id FROM items WHERE user_id=? AND variant_group_id=?
                AND verification_deadline>0 AND verification_deadline<=? AND snoozed_until<=?
                AND deleted_at=0 AND topology_held=0 AND NOT EXISTS(SELECT 1 FROM session_items si WHERE si.session_id=? AND si.item_id=items.id)
 ORDER BY verification_deadline,id LIMIT 1`, u.uid, group, ts(p.Now), ts(p.Now), id).Scan(&oldest)
				if err != nil && !errors.Is(err, sql.ErrNoRows) {
					return err
				}
				if oldest != 0 && oldest != item {
					// Keep the displaced peer in the queue when both were planned:
					// a miss does not bury the group.
					for j := pos + 1; j < len(queue); j++ {
						if queue[j] == oldest {
							queue[j] = item
							break
						}
					}
					item, reps = oldest, 1
				}
			}
			_, shown := pending[item]
			if p.Mode.IsPractice() {
				if ok, err := u.practiceItem(ctx, tx, item, p.Scope, p.Mode, p.Now); err != nil {
					return err
				} else if !ok {
					continue
				}
			} else if reps == 0 && !shown {
				if room <= 0 {
					continue
				}
				room--
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO session_items (user_id, session_id, position, item_id)
				VALUES (?, ?, ?, ?)`, u.uid, id, pos+1, item); err != nil {
				return err
			}
			placed++
		}
		if placed == 0 && p.RequireOne {
			return ErrNothingToStudy
		}
		return nil
	})
	return id, err
}

// NextFSRSReview is the earliest eligible scheduled review in scope.
func (u *UserStore) NextFSRSReview(ctx context.Context, scope int64) (time.Time, error) {
	var due sql.NullInt64
	err := u.s.db.QueryRowContext(ctx, `SELECT MIN(t.due_at)`+itemFrom+`
		WHERE t.user_id = ?1 AND t.deleted_at = 0 AND i.deleted_at = 0 AND t.reps > 0 AND`+notHeld+studyScope,
		u.uid, nil, scope).Scan(&due)
	return tm(due.Int64), err
}

// PresentNew checks both budgets and records the actual first presentation
// in the same write transaction. A denied entry is removed from this queue
// (not the library); a stale reader reloads instead of presenting it.
func (u *UserStore) PresentNew(ctx context.Context, sessionID, itemID int64, day string, now time.Time, limit, cap int, show bool) (bool, error) {
	allowed := false
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var current, scope int64
		var mode StudyMode
		err := tx.QueryRowContext(ctx, `SELECT si.item_id, ss.scope_idea_id, ss.study_mode FROM study_sessions ss
			JOIN session_items si ON si.session_id = ss.id AND si.user_id = ss.user_id
			JOIN items t ON t.id = si.item_id AND t.user_id = si.user_id
			JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id
			WHERE ss.user_id = ? AND ss.id = ? AND ss.ended_at = 0 AND ss.pending_review_id = 0 AND ss.retry_item_id = 0
			AND si.review_id = 0 AND t.deleted_at = 0 AND i.deleted_at = 0 AND`+notHeld+` AND `+unburied+` AND `+sessionUnpaused+`
			ORDER BY si.position LIMIT 1`, u.uid, sessionID).Scan(&current, &scope, &mode)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && current != itemID) {
			return nil
		}
		if err != nil {
			return err
		}
		var shown bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM first_presentations
			WHERE user_id = ? AND item_id = ? AND shown = 1)`, u.uid, itemID).Scan(&shown); err != nil {
			return err
		}
		if shown {
			allowed = true
			return nil
		}
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM first_presentations WHERE user_id = ? AND day = ? AND shown = 1`,
			u.uid, day).Scan(&count); err != nil {
			return err
		}
		hasRoom := mode == StudyOverride
		if mode == StudyScheduled {
			active, reserved, err := u.workingSet(ctx, tx, scope)
			if err != nil {
				return err
			}
			hasRoom = active+reserved < cap
		}
		if !hasRoom || count >= limit {
			_, err = tx.ExecContext(ctx, `DELETE FROM session_items WHERE user_id = ? AND session_id = ? AND item_id = ? AND review_id = 0`,
				u.uid, sessionID, itemID)
			return err
		}
		if !show {
			allowed = true
			return nil
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO first_presentations (user_id, item_id, day, session_id, at, shown)
			VALUES (?, ?, ?, ?, ?, 1)
			ON CONFLICT (user_id, day, item_id) DO UPDATE SET session_id = excluded.session_id, at = excluded.at, shown = 1`,
			u.uid, itemID, day, sessionID, ts(now))
		allowed = err == nil
		return err
	})
	return allowed, err
}

// PromoteVerification rechecks a group when presenting or resuming a waiting card.
// Its deadline may have arrived after the session was originally planned.
func (u *UserStore) PromoteVerification(ctx context.Context, session, item, group int64, now time.Time) (bool, error) {
	changed := false
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var target int64
		err := tx.QueryRowContext(ctx, `SELECT t.id FROM items t WHERE t.user_id=?1 AND t.variant_group_id=?2
 AND t.verification_deadline>0 AND t.verification_deadline<=?3 AND t.snoozed_until<=?3
 AND t.deleted_at=0 AND t.topology_held=0
 AND NOT EXISTS(SELECT 1 FROM session_items si WHERE si.session_id=?4 AND si.item_id=t.id AND si.review_id<>0)
 AND NOT EXISTS(SELECT 1 FROM session_variant_burials b WHERE b.user_id=?1 AND b.session_id=?4 AND b.variant_group_id=?2)
 AND EXISTS(SELECT 1 FROM items c JOIN session_items si ON si.item_id=c.id AND si.user_id=c.user_id
 JOIN study_sessions ss ON ss.id=si.session_id WHERE c.id=?5 AND c.user_id=?1 AND c.variant_group_id=?2 AND si.review_id=0 AND si.help_draft IS NULL AND si.answer_draft=''
 AND ss.id=?4 AND ss.ended_at=0 AND ss.pending_review_id=0 AND ss.retry_item_id=0)
 ORDER BY t.verification_deadline,t.id LIMIT 1`, u.uid, group, ts(now), session, item).Scan(&target)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil || target == item {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE session_items SET item_id=CASE item_id WHEN ?1 THEN ?2 ELSE ?1 END
 WHERE user_id=?3 AND session_id=?4 AND review_id=0 AND item_id IN(?1,?2)`, item, target, u.uid, session)
		changed = err == nil
		return err
	})
	return changed, err
}
