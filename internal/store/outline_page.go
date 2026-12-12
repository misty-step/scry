package store

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
)

// Keep the full numbered outline for small libraries. Larger ones browse
// either a page of topics or the selected topic and a page of its children.
const (
	fullOutlineLimit = 150
	fullCardLimit    = 1000
	outlinePageSize  = 24
)

type OutlinePage struct {
	Ideas                                      []Idea
	Counts                                     map[int64]ConceptCounts
	Paused                                     map[int64]bool
	Topics, Concepts, Cards, Queued, Mastering int
	Page, Pages, SelectedCards                 int
	TopicID                                    int64
}

// Only materialize the visible IDs. Folder levels include all live children
// even if most of them are on a different page.
const outlinePageSQL = `WITH siblings AS (
	SELECT id FROM ideas WHERE user_id=?1 AND parent_id IS ?2 AND deleted_at=0
	ORDER BY position,id LIMIT ?3 OFFSET ?4
), shown AS MATERIALIZED (
	SELECT id FROM siblings UNION ALL SELECT ?2 WHERE ?2 IS NOT NULL
), children AS (
	SELECT i.parent_id, sum(c.cards) cards, sum(c.levels) levels, sum(c.mastered) mastered
	FROM shown s CROSS JOIN ideas i JOIN concept_counts c ON c.idea_id=i.id AND c.user_id=i.user_id
	WHERE i.user_id=?1 AND i.parent_id=s.id AND i.deleted_at=0 GROUP BY i.parent_id
)
SELECT i.id,coalesce(i.parent_id,0),i.title,i.summary,i.origin,
	coalesce(c.cards,0),coalesce(c.levels,0),coalesce(c.mastered,0),
	coalesce(k.cards,0),coalesce(k.levels,0),coalesce(k.mastered,0),p.idea_id IS NOT NULL
FROM shown s JOIN ideas i ON i.id=s.id AND i.user_id=?1 AND i.deleted_at=0
LEFT JOIN concept_counts c ON c.idea_id=i.id AND c.user_id=i.user_id
LEFT JOIN children k ON k.parent_id=i.id
LEFT JOIN paused_topics p ON p.idea_id=i.id AND p.user_id=i.user_id
ORDER BY i.parent_id IS NOT NULL, i.position, i.id`

// OutlinePage returns Page=0 for the original, small-library presentation.
// An opened child always selects its own page, including on a deep link.
func (u *UserStore) OutlinePage(ctx context.Context, selected int64, page int) (OutlinePage, error) {
	var large bool
	// Count cards only for a short outline. A single idea may contain a
	// whole imported deck, even when it is the learner's only topic.
	err := u.s.db.QueryRowContext(ctx, `SELECT CASE WHEN EXISTS(
		SELECT 1 FROM ideas WHERE user_id=?1 AND deleted_at=0 LIMIT 1 OFFSET ?2)
		THEN 1 ELSE (SELECT coalesce(sum(cards),0) FROM concept_standing WHERE user_id=?1)>?3 END`,
		u.uid, fullOutlineLimit, fullCardLimit).Scan(&large)
	if err != nil || !large {
		return OutlinePage{}, err
	}
	var out OutlinePage
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()

	if err := tx.QueryRowContext(ctx, conceptTotalsSQL, u.uid).Scan(&out.Topics, &out.Concepts, &out.Cards, &out.Queued, &out.Mastering); err != nil {
		return out, err
	}
	n := out.Topics
	var parent any
	var topicNumber int
	if selected != 0 {
		// Position ties are broken by ID, just as in the full outline.
		rank := func(id int64) (parentID int64, number int, err error) {
			err = tx.QueryRowContext(ctx, `SELECT coalesce(i.parent_id,0),1+(
					SELECT count(*) FROM ideas j WHERE j.user_id=i.user_id AND j.parent_id IS i.parent_id
					AND j.deleted_at=0 AND (j.position,j.id)<(i.position,i.id))
					FROM ideas i WHERE i.user_id=? AND i.id=? AND i.deleted_at=0`, u.uid, id).Scan(&parentID, &number)
			return parentID, number, notFound(err)
		}
		p, number, err := rank(selected)
		if err != nil {
			return out, err
		}
		out.TopicID, topicNumber = selected, number
		if p != 0 {
			out.TopicID = p
			page = (number-1)/outlinePageSize + 1
			if _, topicNumber, err = rank(p); err != nil {
				return out, err
			}
		}
		parent = out.TopicID
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM ideas WHERE user_id=? AND parent_id=? AND deleted_at=0`, u.uid, parent).Scan(&n); err != nil {
			return out, err
		}
	}
	out.Pages = max(1, (n+outlinePageSize-1)/outlinePageSize)
	out.Page = min(out.Pages, max(1, page))
	offset := (out.Page - 1) * outlinePageSize
	rows, err := tx.QueryContext(ctx, outlinePageSQL, u.uid, parent, outlinePageSize, offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	out.Counts = map[int64]ConceptCounts{}
	out.Paused = map[int64]bool{}
	for rows.Next() {
		var i Idea
		var own, children ConceptCounts
		var paused bool
		if err := rows.Scan(&i.ID, &i.ParentID, &i.Title, &i.Summary, &i.Origin,
			&own.Cards, &own.Levels, &own.Mastered, &children.Cards, &children.Levels, &children.Mastered, &paused); err != nil {
			return out, err
		}
		i.Items = own.Cards
		if i.ID == selected {
			out.SelectedCards = own.Cards + children.Cards
		}
		if own.Cards == 0 {
			own = children
		}
		out.Counts[i.ID] = own
		if paused {
			out.Paused[i.ID] = true
		}
		switch {
		case i.ID == out.TopicID:
			i.Number = strconv.Itoa(topicNumber)
		case i.ParentID != 0:
			i.Number = fmt.Sprintf("%d.%d", topicNumber, offset+len(out.Ideas))
			i.Depth = 1
		default:
			i.Number = strconv.Itoa(offset + len(out.Ideas) + 1)
		}
		out.Ideas = append(out.Ideas, i)
	}
	return out, rows.Err()
}

const directCardPageSQL = `SELECT ` + itemCols + `
			FROM items t INDEXED BY items_idea JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id ` + materialJoin + `
			WHERE t.user_id=?1 AND t.idea_id=?2 AND t.deleted_at=0 AND i.deleted_at=0
			ORDER BY t.id LIMIT ?3 OFFSET ?4`

const childCardPageSQL = `SELECT ` + itemCols + `
		FROM ideas i CROSS JOIN items t INDEXED BY items_idea ` + materialJoin + `
		WHERE i.user_id=?1 AND i.parent_id=?2 AND i.deleted_at=0 AND t.idea_id=i.id AND t.user_id=?1 AND t.deleted_at=0
		ORDER BY i.position,i.id,t.id LIMIT ?3 OFFSET ?4`

// PageItems follows Items' ordering. Seek the selected idea and its children
// separately so a large folder does not require sorting all its card bodies.
func (u *UserStore) PageItems(ctx context.Context, idea Idea, offset, limit int) ([]Item, error) {
	var items []Item
	if offset < idea.Items {
		var err error
		items, err = scanItems(u.s.db.QueryContext(ctx, directCardPageSQL, u.uid, idea.ID, limit, offset))
		if err != nil {
			return nil, err
		}
	}
	if len(items) == limit || idea.ParentID != 0 {
		return items, nil
	}
	children, err := scanItems(u.s.db.QueryContext(ctx, childCardPageSQL, u.uid, idea.ID, limit-len(items), max(0, offset-idea.Items)))
	return append(items, children...), err
}
