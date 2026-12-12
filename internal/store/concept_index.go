package store

import (
	"context"
	"fmt"
	"time"
)

type ConceptFilter struct {
	State, Page, Limit int
	Search             string
	Before             time.Time
}

type ConceptFact struct {
	ID, ParentID, PausedID int64
	Title, Topic, Summary  string
	Cards, New, ReviewsDue int
	Level, State           int
	Paused                 bool
}

type ConceptResult struct {
	Rows                                       []ConceptFact
	Topics, Concepts, Cards, Queued, Mastering int
	Matches, Page, Pages                       int
}

// The projection contains numeric aggregates only. State, today's due date
// and pause status are evaluated at read time. RestoreUser rebuilds it via
// ordinary inserts, so it does not belong in exports or userTables.
const conceptSchema = `
CREATE TABLE concept_counts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    cards INTEGER NOT NULL, levels INTEGER NOT NULL, mastered INTEGER NOT NULL,
    PRIMARY KEY(user_id,idea_id)
) WITHOUT ROWID;

CREATE VIEW concept_standing AS
    SELECT c.*,CASE WHEN levels=0 THEN 1 WHEN mastered=cards THEN 3 ELSE 2 END AS state
    FROM concept_counts c JOIN ideas i ON i.id=c.idea_id AND i.user_id=c.user_id
    WHERE c.cards>0 AND i.deleted_at=0;

CREATE INDEX items_concept_ready ON items(user_id,idea_id,due_at,reps)
    WHERE deleted_at=0 AND topology_held=0;

CREATE VIEW concept_levels AS
    SELECT id,user_id,idea_id,reps,
        CASE WHEN t.reps=0 THEN coalesce(
          (SELECT min(3,max(level,learned_at<>0)) FROM learn_runs
             WHERE user_id=t.user_id AND item_id=t.id),0)
        WHEN t.stability<2 THEN 1
        WHEN t.stability<7 THEN 2
        WHEN ` + latestGraded + `='missed' THEN 2
        WHEN t.stability<21 THEN 3 WHEN t.stability<60 THEN 4 ELSE 5 END AS level
    FROM items t WHERE t.deleted_at=0;

INSERT INTO concept_counts
    SELECT user_id,idea_id,count(*),sum(level),sum(level>=4)
    FROM concept_levels GROUP BY user_id,idea_id;
PRAGMA user_version=4;`

func (s *Store) migrateConceptIndex() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version >= 4 {
		return err
	}
	if _, err = tx.Exec(conceptSchema); err != nil {
		return err
	}
	// Remove the old contribution before changing a card and add the new
	// one afterwards. Each trigger reads just the affected card, even for
	// a concept with a million members. Practice reviews have no effect.
	for _, t := range []struct{ name, id, changes, filter string }{
		{"items", "id", "idea_id, deleted_at, reps, stability", ""},
		{"learn_runs", "item_id", "level, learned_at", " AND reps=0"},
		{"reviews", "item_id", "at, verdict, practice", " AND reps>0"},
	} {
		type change struct {
			suffix, clause, ref string
			delta               int
		}
		changes := []change{
			{"remove", "BEFORE DELETE", "OLD", -1},
			{"subtract", "BEFORE UPDATE OF " + t.changes, "OLD", -1},
			{"add", "AFTER INSERT", "NEW", 1},
			{"replace", "AFTER UPDATE OF " + t.changes, "NEW", 1},
		}
		// Without a Learn run an unreviewed card contributes zero levels.
		// Without a review, however, the schedule still contributes its
		// stability level. Replace that contribution on insert/delete too.
		if t.name == "reviews" {
			changes = append(changes, change{"before_add", "BEFORE INSERT", "NEW", -1}, change{"after_remove", "AFTER DELETE", "OLD", 1})
		}
		for _, event := range changes {
			guard := ""
			if t.name == "reviews" {
				guard = " WHEN " + event.ref + ".practice=0"
				if event.suffix == "subtract" || event.suffix == "replace" {
					guard = " WHEN OLD.practice=0 OR NEW.practice=0"
				}
			}
			cards := 0
			if t.name == "items" {
				cards = event.delta
			}
			body := fmt.Sprintf(`CREATE TRIGGER concept_%s_%s %s ON %s%s BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,%d,%d*level,%d*(level>=4)
				FROM concept_levels WHERE id=%s.%s AND user_id=%s.user_id%s
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;`, t.name, event.suffix, event.clause, t.name, guard, cards, event.delta, event.delta, event.ref, t.id, event.ref, t.filter)
			if _, err = tx.Exec(body); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// Count the whole library and the filtered page in one snapshot. Only the
// selected concepts need their summary, pause or local-day card counts.
const conceptIndexSQL = `WITH concepts AS (
    SELECT * FROM concept_standing WHERE user_id=?1
), totals AS (
    SELECT (SELECT count(*) FROM ideas WHERE user_id=?1 AND parent_id IS NULL AND deleted_at=0) AS topics,
        count(*) AS concepts,coalesce(sum(cards),0) AS cards,count(*) FILTER(WHERE state=1) AS queued,
        count(*) FILTER(WHERE state=3) AS mastering
    FROM concepts
), matching AS (
    SELECT c.* FROM concepts c
    WHERE (?3=0 OR state=?3) AND (?4='' OR EXISTS (
        SELECT 1 FROM ideas i LEFT JOIN ideas p ON p.id=i.parent_id AND p.user_id=i.user_id AND p.deleted_at=0
        WHERE i.id=c.idea_id AND i.user_id=?1 AND
           (instr(lower(i.title),lower(?4))>0 OR instr(lower(i.summary),lower(?4))>0 OR instr(lower(p.title),lower(?4))>0)
    ))
), result AS MATERIALIZED (
    SELECT totals.*,CASE
        WHEN ?4<>'' THEN (SELECT count(*) FROM matching)
        WHEN ?3=1 THEN queued WHEN ?3=2 THEN concepts-queued-mastering WHEN ?3=3 THEN mastering
        ELSE concepts END AS n FROM totals
), page AS (
    SELECT * FROM matching ORDER BY idea_id
    LIMIT ?5 OFFSET (SELECT min(?6,max(0,(n-1)/?5))*?5 FROM result)
)
SELECT result.*,coalesce(i.id,0),coalesce(i.parent_id,0),coalesce(i.title,''),coalesce(p.title,''),coalesce(i.summary,''),
    coalesce(b.cards,0),
    (SELECT count(*) FROM items WHERE user_id=?1 AND idea_id=i.id AND deleted_at=0 AND topology_held=0 AND reps=0 AND due_at<?2),
    (SELECT count(*) FROM items WHERE user_id=?1 AND idea_id=i.id AND deleted_at=0 AND topology_held=0 AND reps>0 AND due_at<?2),
    coalesce(b.levels/b.cards,0),coalesce(b.state,0),
    coalesce(parent_pause.idea_id, own_pause.idea_id,0)
FROM result LEFT JOIN page b ON 1
LEFT JOIN ideas i ON i.id=b.idea_id AND i.user_id=?1
LEFT JOIN ideas p ON p.id=i.parent_id AND p.user_id=?1 AND p.deleted_at=0
LEFT JOIN paused_topics parent_pause ON parent_pause.user_id=?1 AND parent_pause.idea_id=p.id
LEFT JOIN paused_topics own_pause ON own_pause.user_id=?1 AND own_pause.idea_id=i.id
ORDER BY b.idea_id`

func (u *UserStore) Concepts(ctx context.Context, f ConceptFilter) (ConceptResult, error) {
	f.Limit = min(max(1, f.Limit), 100)
	rows, err := u.s.db.QueryContext(ctx, conceptIndexSQL, u.uid, ts(f.Before), f.State, f.Search, f.Limit, max(1, f.Page)-1)
	if err != nil {
		return ConceptResult{}, err
	}
	defer rows.Close()
	var out ConceptResult
	for rows.Next() {
		var r ConceptFact
		if err := rows.Scan(
			&out.Topics, &out.Concepts, &out.Cards, &out.Queued, &out.Mastering, &out.Matches,
			&r.ID, &r.ParentID, &r.Title, &r.Topic, &r.Summary, &r.Cards, &r.New, &r.ReviewsDue, &r.Level, &r.State, &r.PausedID,
		); err != nil {
			return ConceptResult{}, err
		}
		if r.ID != 0 {
			r.Paused = r.PausedID != 0
			out.Rows = append(out.Rows, r)
		}
	}
	out.Pages = max(1, (out.Matches+f.Limit-1)/f.Limit)
	out.Page = min(out.Pages, max(1, f.Page))
	return out, rows.Err()
}

func (u *UserStore) ConceptStanding(ctx context.Context, ideaID int64) (level, state int, err error) {
	err = u.s.db.QueryRowContext(ctx, `SELECT levels/cards,state FROM concept_standing WHERE user_id=? AND idea_id=?`, u.uid, ideaID).Scan(&level, &state)
	return level, state, notFound(err)
}

// ConceptCounts keeps the unrounded level sum for weighted folder averages.
type ConceptCounts struct {
	Cards, Levels, Mastered int
}

const outlineCountsSQL = `SELECT idea_id,cards,levels,mastered FROM concept_standing WHERE user_id=?`

// OutlineCounts reads one row per live concept, independent of the number of
// cards, reviews and lessons belonging to it.
func (u *UserStore) OutlineCounts(ctx context.Context) (map[int64]ConceptCounts, error) {
	rows, err := u.s.db.QueryContext(ctx, outlineCountsSQL, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[int64]ConceptCounts{}
	for rows.Next() {
		var id int64
		var c ConceptCounts
		if err := rows.Scan(&id, &c.Cards, &c.Levels, &c.Mastered); err != nil {
			return nil, err
		}
		counts[id] = c
	}
	return counts, rows.Err()
}
