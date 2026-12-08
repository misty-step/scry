package store

import (
	"context"

	"scry/internal/srs"
)

// ConceptRungs reads what the mastery ladder ([LADDER-1]) needs for every
// live card of the learner, grouped by the Concept (idea) it belongs to.
// Pass idea IDs to read only those Concepts.
func (u *UserStore) ConceptRungs(ctx context.Context, ideas ...int64) (map[int64][]srs.CardRung, error) {
	query := `SELECT i.idea_id, i.stability, i.difficulty, i.reps, i.lapses, i.last_review, i.due_at,
		COALESCE((SELECT r.verdict FROM reviews r WHERE r.item_id = i.id AND r.user_id = i.user_id AND r.practice = 0
			ORDER BY r.at DESC, r.id DESC LIMIT 1), '')
		FROM items i JOIN ideas d ON d.id = i.idea_id
		WHERE i.user_id = ? AND i.deleted_at = 0 AND d.deleted_at = 0`
	args := []any{u.uid}
	if len(ideas) > 0 {
		query += ` AND i.idea_id IN (?` + repeat(",?", len(ideas)-1) + `)`
		for _, id := range ideas {
			args = append(args, id)
		}
	}
	rows, err := u.s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]srs.CardRung{}
	for rows.Next() {
		var idea, last, due int64
		var verdict string
		var c srs.CardRung
		if err := rows.Scan(&idea, &c.Sched.Stability, &c.Sched.Difficulty, &c.Sched.Reps, &c.Sched.Lapses, &last, &due, &verdict); err != nil {
			return nil, err
		}
		c.LastMissed = srs.Verdict(verdict) == srs.Missed
		out[idea] = append(out[idea], c)
	}
	return out, rows.Err()
}

// ConceptLevel is one Concept's rung on the mastery ladder.
func (u *UserStore) ConceptLevel(ctx context.Context, idea int64) (srs.Level, error) {
	rungs, err := u.ConceptRungs(ctx, idea)
	return srs.ConceptLevel(rungs[idea]), err
}

func repeat(s string, n int) string {
	out := ""
	for ; n > 0; n-- {
		out += s
	}
	return out
}
