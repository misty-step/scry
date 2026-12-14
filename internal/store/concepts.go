package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// ErrDuplicateMaterial means an edit would duplicate another material on
// the same idea. Keep both IDs intact instead of silently merging them.
var ErrDuplicateMaterial = errors.New("that study material is already on this idea")

var ErrConceptExists = errors.New("an idea with that title already exists; attach materials to it instead")

type Foundation struct {
	ConceptID  int64   `json:"conceptId"`
	Confidence float64 `json:"confidence"`
}

type IdeaConnections struct {
	Pinned        *bool
	Prerequisites []Foundation
	VariantGroups [][]int64
	MergeSections []int64
	Materials     []Resource // zero ID attaches; nonzero ID replaces that material in place
	Link          []int64
	Unlink        []int64
}

// CreateConcept starts an idea with study material, without a placeholder card.
func (u *UserStore) CreateConcept(ctx context.Context, title, summary string, changes IdeaConnections, now time.Time) (int64, error) {
	var id int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var made bool
		var err error
		id, made, err = u.ensureIdea(ctx, tx, 0, title, summary, "agent", now)
		if err != nil {
			return err
		}
		if !made {
			return ErrConceptExists
		}
		return u.changeIdeaConnections(ctx, tx, id, changes, now)
	})
	return id, err
}

func (u *UserStore) ChangeIdeaConnections(ctx context.Context, id int64, changes IdeaConnections, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		if _, err := u.idea(ctx, tx, id); err != nil {
			return err
		}
		return u.changeIdeaConnections(ctx, tx, id, changes, now)
	})
}

func (u *UserStore) changeIdeaConnections(ctx context.Context, tx *sql.Tx, id int64, changes IdeaConnections, now time.Time) error {
	if changes.Pinned != nil {
		if err := one(tx.ExecContext(ctx, `UPDATE ideas SET pinned=? WHERE user_id=? AND id=? AND deleted_at=0`,
			*changes.Pinned, u.uid, id)); err != nil {
			return err
		}
	}
	for _, p := range changes.Prerequisites {
		if err := u.setConceptEdge(ctx, tx, p.ConceptID, id, Prerequisite, p.Confidence); err != nil {
			return err
		}
	}
	for _, group := range changes.VariantGroups {
		if _, err := u.groupVariants(ctx, tx, id, group); err != nil {
			return err
		}
	}
	if len(changes.MergeSections) > 0 {
		if err := u.consolidateSections(ctx, tx, id, changes.MergeSections, now); err != nil {
			return err
		}
	}
	for _, r := range changes.Materials {
		if r.ID == 0 {
			if err := u.attachMaterial(ctx, tx, id, r, now); err != nil {
				return err
			}
			continue
		}
		var existing int64
		if err := tx.QueryRowContext(ctx, `SELECT id FROM learning_resources
			WHERE user_id = ? AND idea_id = ? AND id = ?`, u.uid, id, r.ID).Scan(&existing); err != nil {
			return notFound(err)
		}
		var duplicate bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM learning_resources
			WHERE user_id = ? AND idea_id = ? AND id != ? AND kind = ? AND title = ? AND url = ? AND body = ?)`,
			u.uid, id, r.ID, r.Kind, r.Title, r.URL, r.Body).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrDuplicateMaterial
		}
		if _, err := tx.ExecContext(ctx, `UPDATE learning_resources SET kind = ?, title = ?, url = ?, body = ?
			WHERE user_id = ? AND idea_id = ? AND id = ?`, r.Kind, r.Title, r.URL, r.Body, u.uid, id, r.ID); err != nil {
			return err
		}
	}
	for _, target := range changes.Link {
		if _, err := u.idea(ctx, tx, target); err != nil {
			return err
		}
		if err := u.link(ctx, tx, id, target); err != nil {
			return err
		}
	}
	for _, target := range changes.Unlink {
		if _, err := u.idea(ctx, tx, target); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM idea_links WHERE user_id = ? AND a_id = ? AND b_id = ?`, u.uid, min(id, target), max(id, target)); err != nil {
			return err
		}
	}
	return nil
}

func (u *UserStore) attachMaterial(ctx context.Context, tx *sql.Tx, id int64, r Resource, now time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO learning_resources (user_id, idea_id, kind, title, url, body, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, idea_id, kind, title, url, body) WHERE idea_id IS NOT NULL DO NOTHING`,
		u.uid, id, r.Kind, r.Title, r.URL, r.Body, ts(now))
	return err
}

// ConceptFacts are counts for an idea's own cards, before any outline rollup.
type ConceptFacts struct {
	Reviewed, Due, Held, ReviewDue, Stable int
}

const conceptItems = ` FROM items t JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id`
const liveConceptItems = ` WHERE t.user_id = ? AND t.deleted_at = 0 AND i.deleted_at = 0`

func (u *UserStore) conceptSchedule(ctx context.Context, q querier, dueBefore time.Time) (map[int64]ConceptFacts, error) {
	rows, err := q.QueryContext(ctx, `WITH facts AS (
		SELECT t.idea_id, t.reps > 0 AS reviewed, t.due_at < ? AS due,
			`+notHeld+` AS available, t.reps > 0 AND COALESCE(`+stableScore+`, 0) AS stable`+conceptItems+`
		LEFT`+latestScoreJoin+liveConceptItems+`
	) SELECT idea_id, SUM(reviewed), SUM(due AND available), SUM(NOT available),
		SUM(reviewed AND due AND available), SUM(stable AND NOT due AND available)
	FROM facts GROUP BY idea_id`, ts(dueBefore), u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]ConceptFacts{}
	for rows.Next() {
		var id int64
		var f ConceptFacts
		if err := rows.Scan(&id, &f.Reviewed, &f.Due, &f.Held, &f.ReviewDue, &f.Stable); err != nil {
			return nil, err
		}
		out[id] = f
	}
	return out, rows.Err()
}

// ConceptEdge is an explicit related-idea link. Parent/child relationships
// are already available from the outline; neither implies a prerequisite direction.
type ConceptEdge struct{ A, B int64 }

func (u *UserStore) conceptEdges(ctx context.Context, q querier) ([]ConceptEdge, error) {
	rows, err := q.QueryContext(ctx, `SELECT l.a_id, l.b_id FROM idea_links l
		JOIN ideas a ON a.id = l.a_id AND a.user_id = l.user_id
		JOIN ideas b ON b.id = l.b_id AND b.user_id = l.user_id
		WHERE l.user_id = ? AND a.deleted_at = 0 AND b.deleted_at = 0 ORDER BY l.a_id, l.b_id`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var edges []ConceptEdge
	for rows.Next() {
		var e ConceptEdge
		if err := rows.Scan(&e.A, &e.B); err != nil {
			return nil, err
		}
		edges = append(edges, e)
	}
	return edges, rows.Err()
}

type ConceptCard struct {
	ID     int64  `json:"id"`
	Prompt string `json:"prompt"`
}

type ConceptBridge struct {
	From, To     int64
	Bridge, Lead ConceptCard
	Active       bool
}

type ConceptMap struct {
	Outline []Idea
	Facts   map[int64]ConceptFacts
	Related []ConceptEdge
	Sources []ConceptEdge   // source concept to the current home of a derived card
	Bridges []ConceptBridge // bridge card's concept to the card it leads to
	Cards   map[int64][]ConceptCard
}

// Map reads one learner's live graph within a single SQLite snapshot. Card
// previews contain questions only, with at most three per idea.
func (u *UserStore) Map(ctx context.Context, dueBefore time.Time) (ConceptMap, error) {
	var out ConceptMap
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	if out.Outline, err = u.outline(ctx, tx); err != nil || len(out.Outline) == 0 {
		return out, err
	}
	if out.Facts, err = u.conceptSchedule(ctx, tx, dueBefore); err != nil {
		return out, err
	}
	if out.Related, err = u.conceptEdges(ctx, tx); err != nil {
		return out, err
	}
	if err = u.conceptDependencies(ctx, tx, &out); err != nil {
		return out, err
	}
	if err = u.conceptPreviews(ctx, tx, &out); err != nil {
		return out, err
	}
	return out, tx.Commit()
}

func (u *UserStore) conceptDependencies(ctx context.Context, q querier, out *ConceptMap) error {
	rows, err := q.QueryContext(ctx, `SELECT DISTINCT a.id, t.idea_id`+conceptItems+`
		JOIN learning_resources m ON m.id = t.source_material_id AND m.user_id = t.user_id
		JOIN ideas a ON a.id = m.idea_id AND a.user_id = m.user_id`+liveConceptItems+`
		AND a.deleted_at = 0 AND a.id != t.idea_id ORDER BY a.id, t.idea_id`, u.uid)
	if err != nil {
		return err
	}
	for rows.Next() {
		var e ConceptEdge
		if err := rows.Scan(&e.A, &e.B); err != nil {
			rows.Close()
			return err
		}
		out.Sources = append(out.Sources, e)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows, err = q.QueryContext(ctx, `SELECT b.idea_id, t.idea_id, b.id, b.prompt, t.id, t.prompt, h.ended_at = 0`+conceptItems+`
		JOIN item_bridges h ON h.parent_item_id = t.id AND h.user_id = t.user_id
		JOIN items b ON b.id = h.bridge_item_id AND b.user_id = h.user_id
		JOIN ideas a ON a.id = b.idea_id AND a.user_id = b.user_id`+liveConceptItems+`
		AND a.deleted_at = 0 AND b.deleted_at = 0 AND (h.ended_at = 0 OR h.end_reason = 'mastered')
		ORDER BY b.idea_id, t.idea_id, h.id`, u.uid)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var b ConceptBridge
		if err := rows.Scan(&b.From, &b.To, &b.Bridge.ID, &b.Bridge.Prompt, &b.Lead.ID, &b.Lead.Prompt, &b.Active); err != nil {
			return err
		}
		out.Bridges = append(out.Bridges, b)
	}
	return rows.Err()
}

func (u *UserStore) conceptPreviews(ctx context.Context, q querier, out *ConceptMap) error {
	rows, err := q.QueryContext(ctx, `SELECT idea_id, id, prompt FROM (
		SELECT t.idea_id, t.id, t.prompt, ROW_NUMBER() OVER (PARTITION BY t.idea_id ORDER BY t.id) AS position`+
		conceptItems+liveConceptItems+`) WHERE position <= 3 ORDER BY idea_id, position`, u.uid)
	if err != nil {
		return err
	}
	defer rows.Close()
	out.Cards = make(map[int64][]ConceptCard, len(out.Outline))
	for rows.Next() {
		var id int64
		var card ConceptCard
		if err := rows.Scan(&id, &card.ID, &card.Prompt); err != nil {
			return err
		}
		out.Cards[id] = append(out.Cards[id], card)
	}
	return rows.Err()
}

func (u *UserStore) sourceIdea(ctx context.Context, tx *sql.Tx, materialID int64) (int64, string, error) {
	var id int64
	var title string
	err := tx.QueryRowContext(ctx, `SELECT i.id, i.title FROM learning_resources r
		JOIN ideas i ON i.id = r.idea_id AND i.user_id = r.user_id
		WHERE r.id = ? AND r.user_id = ? AND i.deleted_at = 0`, materialID, u.uid).Scan(&id, &title)
	return id, title, notFound(err)
}

// QueueQuestion saves the learner's words using the same private note that an
// agent can attach through ideaResources. Repeated submissions are idempotent.
// Never synthesize an item or change the schedule to make an idea visible.
func (u *UserStore) QueueQuestion(ctx context.Context, title, question string, now time.Time) (int64, error) {
	var id int64
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var err error
		id, _, err = u.ensureIdea(ctx, tx, 0, title, "", "question", now)
		if err != nil {
			return err
		}
		return u.attachMaterial(ctx, tx, id, Resource{Kind: "explainer", Title: "Saved question", Body: question}, now)
	})
	return id, err
}
