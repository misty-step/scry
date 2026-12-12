package store

import (
	"context"
	"strings"
)

// StudyIdeaTitles offers at most fifty recent or prefix-matching choices.
// A typed name can still move to any live idea, even without scripting.
func (u *UserStore) StudyIdeaTitles(ctx context.Context, prefix string) ([]string, error) {
	const recent = `SELECT title FROM ideas WHERE user_id=? AND deleted_at=0 ORDER BY id DESC LIMIT 50`
	const matching = `SELECT title FROM ideas WHERE user_id=? AND deleted_at=0 AND title LIKE ? ESCAPE '\'
		ORDER BY title COLLATE NOCASE LIMIT 50`
	stmt, args := recent, []any{u.uid}
	if prefix != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(prefix)
		stmt, args = matching, append(args, escaped+"%")
	}
	rows, err := u.s.db.QueryContext(ctx, stmt, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seen := map[string]bool{}
	out := []string{}
	for rows.Next() {
		var title string
		if err := rows.Scan(&title); err != nil {
			return nil, err
		}
		if k := strings.ToLower(strings.TrimSpace(title)); k != "" && !seen[k] {
			seen[k] = true
			out = append(out, title)
		}
	}
	return out, rows.Err()
}

// FocusedAnswers returns the complete answer set only when small enough
// for a header spoiler check. A partial set must never authorize a label.
func (u *UserStore) FocusedAnswers(ctx context.Context, idea int64) (answers []string, complete bool, err error) {
	const maxAnswers = 128
	rows, err := u.s.db.QueryContext(ctx, `WITH scope AS (
		SELECT id FROM ideas WHERE user_id=?1 AND deleted_at=0 AND id=?2
		UNION ALL SELECT id FROM ideas WHERE user_id=?1 AND deleted_at=0 AND parent_id=?2
	)
	SELECT t.answer FROM scope i CROSS JOIN items t INDEXED BY items_idea
	WHERE t.idea_id=i.id AND t.user_id=?1 AND t.deleted_at=0 LIMIT ?3`, u.uid, idea, maxAnswers+1)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(answers) == maxAnswers {
			return nil, false, nil
		}
		var answer string
		if err := rows.Scan(&answer); err != nil {
			return nil, false, err
		}
		answers = append(answers, answer)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	return answers, true, nil
}
