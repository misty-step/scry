package store

import (
	"context"
	"database/sql"
	"time"
)

// TopicFilter applies to whole, top-level subjects. A matching child finds
// its parent, but never narrows the subject's totals to just that child.
type TopicFilter struct {
	Search, State, Sort string
	Page                int
	Before              time.Time
}

type TopicRow struct {
	ID                                      int64
	Title                                   string
	Focused, Paused                         bool
	Cards, Queued, Learning, Mastering, Due int
}

type TopicPage struct {
	Rows                                []TopicRow
	Total, Focused, Paused, Page, Pages int
}

// Limit the roots before expanding their children. Most counts come from
// the existing concept projection. Only mixed concepts need a closer look
// to distinguish untouched cards from those with a lesson in progress.
const topicIndexSQL = `WITH roots AS MATERIALIZED (
 SELECT i.id, i.title, i.topic_focus AS focused, p.idea_id IS NOT NULL AS paused
 FROM ideas i LEFT JOIN paused_topics p ON p.user_id=i.user_id AND p.idea_id=i.id
 WHERE i.user_id=?1 AND i.parent_id IS NULL AND i.deleted_at=0
 AND (?2='' OR instr(lower(i.title),lower(?2)) OR EXISTS (
    SELECT 1 FROM ideas k WHERE k.user_id=i.user_id AND k.parent_id=i.id
    AND k.deleted_at=0 AND instr(lower(k.title),lower(?2))))
), matches AS (
 SELECT * FROM roots WHERE ?3='' OR (?3='focus' AND focused AND NOT paused) OR (?3='paused' AND paused)
), totals AS (
 SELECT count(*) AS total, count(*) FILTER (WHERE focused AND NOT paused) AS focused,
 count(*) FILTER (WHERE paused) AS paused, (SELECT count(*) FROM matches) AS n FROM roots
), page AS MATERIALIZED (
 SELECT *, CASE WHEN ?4='priority' THEN CASE WHEN paused THEN 2 WHEN focused THEN 0 ELSE 1 END END AS rank,
 CASE WHEN ?4='name' THEN title END AS name FROM matches
 ORDER BY rank, name COLLATE NOCASE, id DESC
 LIMIT ?5 OFFSET (SELECT min(?6,max(0,(n-1)/?5))*?5 FROM totals)
), family AS (
 SELECT id AS root, id FROM page UNION ALL
 SELECT p.id, i.id FROM page p CROSS JOIN ideas i WHERE i.user_id=?1 AND i.parent_id=p.id AND i.deleted_at=0
), counts AS (
 SELECT f.root, sum(c.cards) AS cards, sum(c.mastered) AS mastered,
 sum(CASE WHEN c.levels=0 THEN c.cards WHEN c.mastered=c.cards THEN 0 ELSE (
    SELECT count(*) FROM concept_levels v WHERE v.user_id=?1 AND v.idea_id=f.id AND v.reps=0 AND v.level=0
 ) END) AS queued,
 sum(CASE WHEN EXISTS(SELECT 1 FROM paused_topics a WHERE a.user_id=?1 AND a.idea_id IN (f.id,f.root))
 THEN 0 ELSE (
    SELECT count(*) FROM items t WHERE t.user_id=?1 AND t.idea_id=f.id
    AND t.deleted_at=0 AND t.reps>0 AND t.due_at<?7 AND t.topology_held=0 AND ` + notHeld + `
 ) END) AS due
 FROM family f CROSS JOIN concept_counts c WHERE c.user_id=?1 AND c.idea_id=f.id AND c.cards>0
 GROUP BY f.root
)
SELECT t.total,t.focused,t.paused,t.n,coalesce(p.id,0),coalesce(p.title,''),coalesce(p.focused,0),coalesce(p.paused,0),
 coalesce(c.cards,0),coalesce(c.queued,0),coalesce(c.mastered,0),coalesce(c.due,0)
FROM totals t LEFT JOIN page p ON 1 LEFT JOIN counts c ON c.root=p.id
ORDER BY p.rank, p.name COLLATE NOCASE, p.id DESC`

func (u *UserStore) TopicIndex(ctx context.Context, f TopicFilter) (TopicPage, error) {
	rows, err := u.s.db.QueryContext(ctx, topicIndexSQL, u.uid, f.Search, f.State, f.Sort, outlinePageSize, max(1, f.Page)-1, ts(f.Before))
	if err != nil {
		return TopicPage{}, err
	}
	defer rows.Close()
	var out TopicPage
	for rows.Next() {
		var r TopicRow
		var n int
		if err := rows.Scan(&out.Total, &out.Focused, &out.Paused, &n, &r.ID, &r.Title, &r.Focused, &r.Paused, &r.Cards, &r.Queued, &r.Mastering, &r.Due); err != nil {
			return TopicPage{}, err
		}
		out.Pages = max(1, (n+outlinePageSize-1)/outlinePageSize)
		out.Page = min(out.Pages, max(1, f.Page))
		if r.ID != 0 {
			r.Learning = r.Cards - r.Queued - r.Mastering
			out.Rows = append(out.Rows, r)
		}
	}
	return out, rows.Err()
}

// SetTopicPreference accepts explicit, idempotent changes only for the
// learner's live roots. Pausing leaves both focus and individual pins intact.
func (u *UserStore) SetTopicPreference(ctx context.Context, id int64, action string, now time.Time) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ideas WHERE user_id=? AND id=? AND parent_id IS NULL AND deleted_at=0)`, u.uid, id).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrNotFound
		}
		var err error
		switch action {
		case "focus", "unfocus":
			_, err = tx.ExecContext(ctx, `UPDATE ideas SET topic_focus=? WHERE id=? AND user_id=?`, action == "focus", id, u.uid)
		case "pause":
			_, err = tx.ExecContext(ctx, pauseTopicSQL, ts(now), u.uid, id)
		case "resume":
			_, err = tx.ExecContext(ctx, `DELETE FROM paused_topics WHERE user_id=? AND idea_id=?`, u.uid, id)
		default:
			return ErrIllegalTransition
		}
		return err
	})
}
