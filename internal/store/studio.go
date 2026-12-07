package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

const studioCacheSchema = `CREATE TABLE IF NOT EXISTS studio_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	fingerprint TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, idea_id, kind)
)`

func (u *UserStore) StudioCache(ctx context.Context, ideaID int64, kind, fingerprint string) ([]byte, time.Time, error) {
	var body []byte
	var expires int64
	err := u.s.db.QueryRowContext(ctx, `SELECT body, expires_at FROM studio_cache
		WHERE user_id = ? AND idea_id = ? AND kind = ? AND fingerprint = ?`, u.uid, ideaID, kind, fingerprint).Scan(&body, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, time.Time{}, nil
	}
	return body, tm(expires), err
}

func (u *UserStore) SaveStudioCache(ctx context.Context, ideaID int64, kind, fingerprint string, body []byte, expires time.Time) error {
	_, err := u.s.db.ExecContext(ctx, `INSERT INTO studio_cache (user_id, idea_id, kind, fingerprint, body, expires_at)
		SELECT user_id, id, ?, ?, ?, ? FROM ideas WHERE user_id = ? AND id = ? AND deleted_at = 0
		ON CONFLICT (user_id, idea_id, kind) DO UPDATE SET
		fingerprint = excluded.fingerprint, body = excluded.body, expires_at = excluded.expires_at`,
		kind, fingerprint, string(body), ts(expires), u.uid, ideaID)
	return err
}

func (u *UserStore) StudioCards(ctx context.Context, scope int64) ([]Item, error) {
	return u.studioCards(ctx, scope, -1)
}

func (u *UserStore) TutorCards(ctx context.Context, scope int64) ([]Item, error) {
	return u.studioCards(ctx, scope, 3)
}

func (u *UserStore) studioCards(ctx context.Context, scope int64, limit int) ([]Item, error) {
	return scanItems(u.s.db.QueryContext(ctx, `SELECT `+itemCols+itemWithMaterialFrom+`
		WHERE t.user_id = ?1 AND t.deleted_at = 0 AND i.deleted_at = 0`+studyScope+`
		ORDER BY (i.id = ?3) DESC, t.exact, t.id LIMIT ?4`, u.uid, nil, scope, limit))
}

// StudioProgress uses the same stable-card criterion as scheduled study.
// Practice history contributes to the review count, never to mastery.
func (u *UserStore) StudioProgress(ctx context.Context, scope int64) (stable, reviews int, err error) {
	err = u.s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(COALESCE(`+stableScore+`, 0)), 0),
 COALESCE(SUM((SELECT COUNT(*) FROM reviews h WHERE h.item_id=t.id AND h.user_id=t.user_id)), 0)`+
		conceptItems+" LEFT"+latestScoreJoin+liveConceptItems+studyScope, u.uid, nil, scope).Scan(&stable, &reviews)
	return
}

type StudioNeighbor struct {
	ID     int64
	Prompt string
}

// A bridge may share its parent's idea, so link to the actual prerequisite
// or dependent card even when both belong to the concept being inspected.
func (u *UserStore) StudioNeighbors(ctx context.Context, scope int64) (before, after []StudioNeighbor, err error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT DISTINCT b.id,b.prompt,t.id,t.prompt,
 (i.id=?2 OR COALESCE(i.parent_id=?2,0)), (a.id=?2 OR COALESCE(a.parent_id=?2,0))`+conceptItems+`
 JOIN item_bridges h ON h.parent_item_id=t.id AND h.user_id=t.user_id
 JOIN items b ON b.id=h.bridge_item_id AND b.user_id=t.user_id
 JOIN ideas a ON a.id=b.idea_id AND a.user_id=b.user_id WHERE t.user_id=?1 AND t.deleted_at=0 AND i.deleted_at=0
 AND b.deleted_at=0 AND a.deleted_at=0 AND (h.ended_at=0 OR h.end_reason='mastered')
 AND (i.id=?2 OR i.parent_id=?2 OR a.id=?2 OR a.parent_id=?2) ORDER BY b.id,t.id`, u.uid, scope)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	seenBefore, seenAfter := map[int64]bool{}, map[int64]bool{}
	for rows.Next() {
		var bridge, lead StudioNeighbor
		var incoming, outgoing bool
		if err := rows.Scan(&bridge.ID, &bridge.Prompt, &lead.ID, &lead.Prompt, &incoming, &outgoing); err != nil {
			return nil, nil, err
		}
		if incoming && !seenBefore[bridge.ID] {
			before = append(before, bridge)
			seenBefore[bridge.ID] = true
		}
		if outgoing && !seenAfter[lead.ID] {
			after = append(after, lead)
			seenAfter[lead.ID] = true
		}
	}
	return before, after, rows.Err()
}

type ConceptNeighbor struct {
	ID                      int64
	Title                   string
	Reviewed, Cards, Stable int
}

// ConceptNeighbors returns the two views of each immediate prerequisite fact.
func (u *UserStore) ConceptNeighbors(ctx context.Context, id int64) (before, after []ConceptNeighbor, err error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT i.id,i.title,e.to_concept_id=?2,
 (SELECT count(*) FROM items t WHERE t.user_id=i.user_id AND t.idea_id=i.id AND t.deleted_at=0 AND t.reps>0),
 (SELECT count(*) FROM items t WHERE t.user_id=i.user_id AND t.idea_id=i.id AND t.deleted_at=0),
 (SELECT count(*) FROM items t `+latestScoreJoin+` WHERE t.user_id=i.user_id AND t.idea_id=i.id AND t.deleted_at=0 AND `+stableScore+`) FROM concept_edges e
 JOIN ideas i ON i.id=CASE WHEN e.to_concept_id=?2 THEN e.from_concept_id ELSE e.to_concept_id END AND i.user_id=e.user_id
 WHERE e.user_id=?1 AND e.live=1 AND e.relation='prerequisite' AND (e.to_concept_id=?2 OR e.from_concept_id=?2)
 ORDER BY i.title,i.id`, u.uid, id)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var idea ConceptNeighbor
		var incoming bool
		if err := rows.Scan(&idea.ID, &idea.Title, &incoming, &idea.Reviewed, &idea.Cards, &idea.Stable); err != nil {
			return nil, nil, err
		}
		if incoming {
			before = append(before, idea)
		} else {
			after = append(after, idea)
		}
	}
	return before, after, rows.Err()
}

type StudioVariant struct {
	ID        int64
	Prompt    string
	Reviews   int
	Stability float64
}

// StudioVariants lists only alternate prompts in the selected card's explicit group.
func (u *UserStore) StudioVariants(ctx context.Context, item int64) ([]StudioVariant, error) {
	rows, err := u.s.db.QueryContext(ctx, `SELECT p.id,p.prompt,p.reps,p.stability FROM items t JOIN items p
 ON p.user_id=t.user_id AND p.variant_group_id=t.variant_group_id AND p.idea_id=t.idea_id
 WHERE t.user_id=? AND t.id=? AND p.deleted_at=0 AND p.id<>t.id ORDER BY p.id`, u.uid, item)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var peers []StudioVariant
	for rows.Next() {
		var p StudioVariant
		if err := rows.Scan(&p.ID, &p.Prompt, &p.Reviews, &p.Stability); err != nil {
			return nil, err
		}
		peers = append(peers, p)
	}
	return peers, rows.Err()
}
