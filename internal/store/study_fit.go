package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// StudyFit is a read-only snapshot of one concept's own live cards. The
// three exposure counts partition cards. Written, Blank, Reveals and Practice
// partition review events, including attempts on earlier card versions.
type StudyFit struct {
	IdeaID        int64             `json:"idea_id"`
	Title         string            `json:"title"`
	Cards         int               `json:"cards"`
	Answered      int               `json:"answered"`
	SeenOnly      int               `json:"seen_only"`
	Unseen        int               `json:"unseen"`
	Written       int               `json:"written"`
	Blank         int               `json:"blank"`
	Reveals       int               `json:"reveals"`
	Practice      int               `json:"practice"`
	Held          int               `json:"held"`
	Next          *FitStep          `json:"next"`
	Prerequisites []FitPrerequisite `json:"prerequisites"`
}

type FitPrerequisite struct {
	IdeaID   int64  `json:"idea_id"`
	Title    string `json:"title"`
	Cards    int    `json:"cards"`
	Answered int    `json:"answered"`
}

// FitStep describes an existing accepted bridge or a pair of recent model
// judgments. The projection deliberately contains no answer or grader text.
type FitStep struct {
	Kind           string `json:"kind"`
	CardID         int64  `json:"card_id"`
	Question       string `json:"question"`
	ParentID       int64  `json:"parent_id,omitempty"`
	ParentQuestion string `json:"parent_question,omitempty"`
	Remaining      int    `json:"remaining,omitempty"`
	ReviewID       int64  `json:"review_id,omitempty"`
	Close          int    `json:"close,omitempty"`
	Missed         int    `json:"missed,omitempty"`
}

const fitWritten = `r.practice=0 AND r.revealed=0 AND trim(r.answer, char(9,10,11,12,13,32))<>''`

// Walk only the selected idea's cards and their own history. A first
// presentation reserved for a queue entry is not evidence of exposure.
const fitCountsSQL = `
	WITH cards AS (
		SELECT t.id, count(r.id) FILTER (WHERE ` + fitWritten + `) written,
			count(r.id) FILTER (WHERE r.revealed=1 AND r.practice=0) reveals,
			count(r.id) FILTER (WHERE r.practice=1) practice,
			count(r.id) reviews,
			(` + shownStudy + ` OR EXISTS (SELECT 1 FROM learn_runs l
				WHERE l.user_id=t.user_id AND l.item_id=t.id)) seen,
			EXISTS (SELECT 1` + activeBridges + `) held
		FROM items t INDEXED BY items_idea
		LEFT JOIN reviews r INDEXED BY reviews_study_history ON r.item_id=t.id AND r.user_id=t.user_id
		WHERE t.user_id=?1 AND t.idea_id=?2 AND t.deleted_at=0
		GROUP BY t.id
	)
	SELECT count(*), count(*) FILTER (WHERE written>0),
		count(*) FILTER (WHERE written=0 AND (seen OR reviews>0)),
		coalesce(sum(written),0), coalesce(sum(reviews-written-reveals-practice),0),
		coalesce(sum(reveals),0), coalesce(sum(practice),0), coalesce(sum(held),0)
	FROM cards`

// Only explicitly linked foundations contribute context. A sibling or an
// inferred review credit cannot stand in for a direct written attempt.
const fitPrerequisitesSQL = `
	SELECT i.id, i.title, coalesce(c.cards,0), (
		SELECT count(*) FROM items t INDEXED BY items_idea
		WHERE t.user_id=i.user_id AND t.idea_id=i.id AND t.deleted_at=0
		AND EXISTS (SELECT 1 FROM reviews r INDEXED BY reviews_study_history
			WHERE r.item_id=t.id AND r.user_id=t.user_id AND ` + fitWritten + `))
	FROM concept_edges e INDEXED BY incoming_prerequisites
	CROSS JOIN ideas i ON i.id=e.from_concept_id AND i.user_id=e.user_id
	LEFT JOIN concept_counts c ON c.idea_id=i.id AND c.user_id=i.user_id
	WHERE e.user_id=?1 AND e.to_concept_id=?2 AND e.relation='prerequisite' AND e.live=1 AND i.deleted_at=0
	ORDER BY e.confidence DESC, e.from_concept_id LIMIT 3`

// Use Study's pause and hold rules with scope zero, then narrow to the
// concept itself. A text lesson cannot stand in for an image or cloze cue.
const fitTextCard = ` AND t.idea_id=?4 AND t.snoozed_until<?2 AND t.exact=0 AND instr(t.prompt,'[…]')=0
	AND NOT EXISTS (SELECT 1 FROM card_visual_aids a WHERE a.user_id=t.user_id
		AND a.card_id=t.id AND a.active=1 AND a.role='quiz_front')`

const fitBridgeSQL = `
	WITH step AS (
		SELECT t.id, t.prompt, p.id parent` + studyBridgeFrom + liveStudy + studyBridgeFilter + fitTextCard + `
		AND t.due_at<?2 AND (?5=0 OR p.id=?5)
		ORDER BY b.created_at, b.id LIMIT 1
	)
	SELECT s.id, s.prompt, t.id, t.prompt, (SELECT count(*)` + activeBridges + `)
	FROM step s JOIN items t ON t.id=s.parent AND t.user_id=?1`

// ReviewStep restricts the suggestion to the card being reviewed. A
// different hold in the same concept must not send the lesson off topic.
func (u *UserStore) ReviewStep(ctx context.Context, idea, parent int64, before time.Time) (*FitStep, error) {
	return u.fitBridge(ctx, u.s.db, idea, parent, before)
}

func (u *UserStore) fitBridge(ctx context.Context, q querier, idea, parent int64, before time.Time) (*FitStep, error) {
	var step FitStep
	err := q.QueryRowContext(ctx, fitBridgeSQL, u.uid, ts(before), 0, idea, parent).
		Scan(&step.CardID, &step.Question, &step.ParentID, &step.ParentQuestion, &step.Remaining)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	step.Kind = "bridge"
	return &step, nil
}

// Select the last two written reviews *before* checking the verdict and
// version. This prevents cherry-picking old mistakes past a later success or
// silently treating an earlier question or answer key as the current one.
const fitRecentWritten = `SELECT r.id FROM reviews r INDEXED BY reviews_study_history
	WHERE r.item_id=t.id AND r.user_id=t.user_id AND r.at>=?5 AND r.at<?2 AND ` + fitWritten + `
	ORDER BY r.at DESC, r.id DESC LIMIT 1`

const fitDifficultySQL = `
	SELECT t.id, t.prompt, a.id, (a.verdict='close')+(b.verdict='close')
	FROM items t INDEXED BY items_idea` + studyIdeaJoin + `
	CROSS JOIN reviews a ON a.id=(` + fitRecentWritten + `)
	CROSS JOIN reviews b ON b.id=(` + fitRecentWritten + ` OFFSET 1)` + liveStudy + fitTextCard + `
	AND a.verdict IN ('close','missed') AND b.verdict IN ('close','missed')
	AND a.graded_prompt=t.prompt AND b.graded_prompt=t.prompt
	AND a.graded_expected=t.answer AND b.graded_expected=t.answer
	AND t.prompt<>'' AND t.answer<>''
	ORDER BY a.at DESC, a.id DESC LIMIT 1`

// StudyFit [FIT-1] uses the same exclusive end of the learner's day as
// Study. All observations and the suggested step share a SQLite snapshot.
func (u *UserStore) StudyFit(ctx context.Context, ideaID int64, before time.Time) (StudyFit, error) {
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return StudyFit{}, err
	}
	defer tx.Rollback()
	f := StudyFit{IdeaID: ideaID, Prerequisites: []FitPrerequisite{}}
	if err := tx.QueryRowContext(ctx, `SELECT title FROM ideas WHERE user_id=? AND id=? AND deleted_at=0`,
		u.uid, ideaID).Scan(&f.Title); err != nil {
		return StudyFit{}, notFound(err)
	}
	if err := tx.QueryRowContext(ctx, fitCountsSQL, u.uid, ideaID).Scan(&f.Cards, &f.Answered, &f.SeenOnly,
		&f.Written, &f.Blank, &f.Reveals, &f.Practice, &f.Held); err != nil {
		return StudyFit{}, err
	}
	f.Unseen = f.Cards - f.Answered - f.SeenOnly
	if f.Cards > 0 {
		f.Next, err = u.fitBridge(ctx, tx, ideaID, 0, before)
		if err != nil {
			return StudyFit{}, err
		}
		if f.Next == nil && f.Written >= 2 {
			step := FitStep{Kind: "difficulty"}
			err := tx.QueryRowContext(ctx, fitDifficultySQL, u.uid, ts(before), 0, ideaID, ts(before.AddDate(0, 0, -30))).
				Scan(&step.CardID, &step.Question, &step.ReviewID, &step.Close)
			if err == nil {
				step.Missed = 2 - step.Close
				f.Next = &step
			} else if !errors.Is(err, sql.ErrNoRows) {
				return StudyFit{}, err
			}
		}
	}
	rows, err := tx.QueryContext(ctx, fitPrerequisitesSQL, u.uid, ideaID)
	if err != nil {
		return StudyFit{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var p FitPrerequisite
		if err := rows.Scan(&p.IdeaID, &p.Title, &p.Cards, &p.Answered); err != nil {
			return StudyFit{}, err
		}
		f.Prerequisites = append(f.Prerequisites, p)
	}
	return f, rows.Err()
}
