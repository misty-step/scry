package store

import "context"

// ReviewNeighbor describes one connection from the perspective of the
// reviewed concept. A sibling or topic child has neither direction.
type ReviewNeighbor struct {
	ID                      int64
	Title, Summary          string
	Prerequisite, Dependent bool
}

// ReviewNeighbors bounds each adjacency list before combining it. An explicit
// prerequisite wins over a sibling link or outline entry to the same idea.
func (u *UserStore) ReviewNeighbors(ctx context.Context, id int64, limit int) ([]ReviewNeighbor, error) {
	if limit <= 0 {
		return nil, nil
	}
	rows, err := u.s.db.QueryContext(ctx, `
		WITH foundations(id) AS (
			SELECT from_concept_id FROM concept_edges INDEXED BY incoming_prerequisites
			WHERE user_id=?1 AND to_concept_id=?2 AND relation='prerequisite' AND live=1
			ORDER BY confidence DESC,from_concept_id LIMIT ?3
		), dependents(id) AS (
			-- IS keeps SQLite off the incoming-only partial index so it
			-- can seek the outgoing key (user, relation, from, to).
			SELECT to_concept_id FROM concept_edges
			WHERE user_id=?1 AND from_concept_id=?2 AND relation='prerequisite' AND live IS 1
			ORDER BY to_concept_id LIMIT ?3
		), siblings_before(id) AS (
			SELECT l.a_id FROM idea_links l INDEXED BY idea_links_b
			CROSS JOIN ideas i ON i.user_id=l.user_id AND i.id=l.a_id
			WHERE l.user_id=?1 AND l.b_id=?2 AND i.deleted_at=0
			ORDER BY l.rowid LIMIT ?3
		), siblings_after(id) AS (
			SELECT l.b_id FROM idea_links l
			CROSS JOIN ideas i ON i.user_id=l.user_id AND i.id=l.b_id
			WHERE l.user_id=?1 AND l.a_id=?2 AND i.deleted_at=0
			ORDER BY l.b_id LIMIT ?3
		), children(id) AS (
			SELECT id FROM ideas WHERE user_id=?1 AND parent_id=?2 AND deleted_at=0
			ORDER BY position,id LIMIT ?3
		), neighbors(id) AS (
			SELECT id FROM foundations UNION SELECT id FROM dependents
			UNION SELECT id FROM siblings_before UNION SELECT id FROM siblings_after
			UNION SELECT id FROM children
		)
		SELECT i.id,i.title,i.summary,
		       i.id IN (SELECT id FROM foundations) AS prerequisite,
		       i.id IN (SELECT id FROM dependents) AS dependent
		FROM neighbors n CROSS JOIN ideas i ON i.id=n.id
		WHERE i.user_id=?1 AND i.deleted_at=0
		ORDER BY prerequisite DESC,dependent DESC,i.position,i.id LIMIT ?3`, u.uid, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReviewNeighbor
	for rows.Next() {
		var n ReviewNeighbor
		if err := rows.Scan(&n.ID, &n.Title, &n.Summary, &n.Prerequisite, &n.Dependent); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}
