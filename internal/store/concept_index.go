package store

import (
	"context"
	"fmt"
	"time"
)

type ConceptFilter struct {
	State, Page, Limit int
	Search             string
	Pinned             bool
	Before             time.Time
}

type ConceptFact struct {
	ID, ParentID, PausedID int64
	Title, Topic, Summary  string
	Cards, New, ReviewsDue int
	Level, State           int
	Paused, Pinned         bool
}

type ConceptResult struct {
	Rows                                       []ConceptFact
	Topics, Concepts, Cards, Queued, Mastering int
	Matches, Page, Pages                       int
}

const conceptStateSQL = `CASE WHEN levels=0 THEN 1 WHEN mastered=cards THEN 3 ELSE 2 END`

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
    SELECT c.*,` + conceptStateSQL + ` AS state
    FROM concept_counts c JOIN ideas i ON i.id=c.idea_id AND i.user_id=c.user_id
    WHERE c.cards>0 AND i.deleted_at=0;

CREATE INDEX items_concept_ready ON items(user_id,idea_id,due_at,reps)
    WHERE deleted_at=0 AND topology_held=0;

`

const levelSchema = `CREATE VIEW concept_levels AS
    SELECT id,user_id,idea_id,reps,
        CASE WHEN t.reps=0 THEN coalesce(
          (SELECT min(3,max(level,learned_at<>0)) FROM learn_runs
             WHERE user_id=t.user_id AND item_id=t.id),0)
        WHEN ` + earnedStability + `<2 THEN 1
        WHEN ` + earnedStability + `<7 THEN 2
        WHEN ` + latestGraded + `='missed' THEN 2
        WHEN ` + earnedStability + `<21 THEN 3 WHEN ` + earnedStability + `<60 THEN 4 ELSE 5 END AS level
    FROM items t WHERE t.deleted_at=0;

INSERT INTO concept_counts
    SELECT user_id,idea_id,count(*),sum(level),sum(level>=4)
    FROM concept_levels GROUP BY user_id,idea_id;
PRAGMA user_version=5;`

func (s *Store) migrateConceptIndex() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version >= 5 {
		return err
	}
	// Version 4 counted implicit credit toward mastery. Rebuild only the
	// derived ladder and replace its two item-update triggers atomically.
	schema := conceptSchema
	if version == 4 {
		schema = `DROP TRIGGER concept_items_subtract;
    DROP TRIGGER concept_items_replace;
    DROP VIEW concept_levels;
    DELETE FROM concept_counts;`
	}
	if _, err = tx.Exec(schema + levelSchema); err != nil {
		return err
	}
	// Remove the old contribution before changing a card and add the new
	// one afterwards. Each trigger reads just the affected card, even for
	// a concept with a million members. Practice reviews have no effect.
	for _, t := range []struct{ name, id, changes, filter string }{
		{"items", "id", "idea_id, deleted_at, reps, stability, direct_stability, verification_deadline", ""},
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
			if version == 4 && (t.name != "items" || (event.suffix != "subtract" && event.suffix != "replace")) {
				continue
			}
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
				// An indirect credit never changes earned stability. When
				// the card itself is answered next, refresh even if the
				// scheduler's stability remains in the same band.
				if event.suffix == "subtract" || event.suffix == "replace" {
					guard = ` WHEN OLD.idea_id <> NEW.idea_id
						OR (OLD.deleted_at=0) <> (NEW.deleted_at=0)
						OR (OLD.reps=0) <> (NEW.reps=0)
						OR (NEW.verification_deadline>0 AND OLD.direct_stability<>NEW.direct_stability)
      OR (NEW.verification_deadline=0 AND (OLD.verification_deadline>0
      OR (OLD.stability<2) <> (NEW.stability<2)
						OR (OLD.stability<7) <> (NEW.stability<7)
						OR (OLD.stability<21) <> (NEW.stability<21)
						OR (OLD.stability<60) <> (NEW.stability<60)))`
				}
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

// Walk the learner's ordered counts once. A direct rowid lookup into ideas
// checks ownership and deletion; a second composite-index probe for every
// concept is substantially slower on large libraries.
const liveConceptsSQL = `
    FROM concept_counts c CROSS JOIN ideas i NOT INDEXED
    WHERE c.user_id=?1 AND c.cards>0 AND i.id=c.idea_id
      AND i.user_id=c.user_id AND i.deleted_at=0`

// A saved reading is a real intention even before the learner has made a
// card. Include it once, until the first live card takes over. Look only at
// this user's idea resources. Empty outline folders have neither projection.
const readingsSQL = `SELECT r.user_id, r.idea_id, 0 AS cards, 0 AS levels, 0 AS mastered, 1 AS state
    FROM learning_resources r JOIN ideas i ON i.id=r.idea_id AND i.user_id=r.user_id
    WHERE r.user_id=?1 AND r.idea_id IS NOT NULL AND i.deleted_at=0
      AND NOT EXISTS (SELECT 1 FROM concept_counts k
          WHERE k.user_id=r.user_id AND k.idea_id=r.idea_id AND k.cards>0)
    GROUP BY r.user_id,r.idea_id`

const conceptsSQL = `SELECT * FROM concept_standing WHERE user_id=?1 UNION ALL ` + readingsSQL

const conceptTotalsSQL = `SELECT
    (SELECT count(*) FROM ideas WHERE user_id=?1 AND parent_id IS NULL AND deleted_at=0) AS topics,
    count(*) AS concepts,coalesce(sum(cards),0) AS cards,count(*) FILTER(WHERE state=1) AS queued,
    count(*) FILTER(WHERE state=3) AS mastering FROM (` + conceptsSQL + `)`

const conceptIndexSQL = `WITH matching AS (
    SELECT * FROM (` + conceptsSQL + `) WHERE (?3=0 OR state=?3)
)` + conceptPageSQL

// Keep the paged search and its counts in one snapshot. Match a concept
// once regardless of how many sources or cards contain the same text.
const conceptSearchSQL = `WITH matching AS MATERIALIZED (
    SELECT c.* FROM (` + conceptsSQL + `) c CROSS JOIN ideas i NOT INDEXED
    WHERE i.id=c.idea_id AND i.user_id=?1 AND (?3=0 OR c.state=?3) AND (?7=0 OR i.pinned=1)
    AND (?4='' OR instr(lower(i.title),lower(?4))>0
      OR (i.summary<>'' AND instr(lower(i.summary),lower(?4))>0)
      OR (i.parent_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM ideas p WHERE p.id=i.parent_id AND p.user_id=?1 AND p.deleted_at=0
          AND instr(lower(p.title),lower(?4))>0))
      OR EXISTS (SELECT 1 FROM learning_resources r WHERE r.user_id=?1 AND r.idea_id=i.id
          AND (instr(lower(r.title),lower(?4))>0 OR (r.title='Saved question' AND instr(lower(r.body),lower(?4))>0)))
      OR EXISTS (SELECT 1 FROM items t INDEXED BY items_idea WHERE t.user_id=?1 AND t.idea_id=i.id AND t.deleted_at=0
          AND (instr(lower(t.prompt),lower(?4))>0 OR instr(lower(t.answer),lower(?4))>0)))
)` + conceptPageSQL

// Count the whole library and the filtered page in one snapshot. Only the
// selected concepts need their summary, pause or local-day card counts.
// In Queued, reverse the AUTOINCREMENT idea order before paging. This
// also orders a batch added in the same second without reading card dates.
const conceptPageSQL = `, totals AS (` + conceptTotalsSQL + `), result AS MATERIALIZED (
    SELECT totals.*,CASE
        WHEN ?4<>'' OR ?7=1 THEN (SELECT count(*) FROM matching)
        WHEN ?3=1 THEN queued WHEN ?3=2 THEN concepts-queued-mastering WHEN ?3=3 THEN mastering
        ELSE concepts END AS n FROM totals
), page AS (
    SELECT *, CASE WHEN ?3=1 THEN -idea_id ELSE idea_id END AS sort_key
    FROM matching ORDER BY sort_key
    LIMIT ?5 OFFSET (SELECT min(?6,max(0,(n-1)/?5))*?5 FROM result)
)
SELECT result.*,coalesce(i.id,0),coalesce(i.parent_id,0),coalesce(i.title,''),coalesce(p.title,''),coalesce(i.summary,''),
    coalesce(b.cards,0),
    (SELECT count(*) FROM items WHERE user_id=?1 AND idea_id=i.id AND deleted_at=0 AND topology_held=0 AND reps=0 AND due_at<?2),
    (SELECT count(*) FROM items WHERE user_id=?1 AND idea_id=i.id AND deleted_at=0 AND topology_held=0 AND reps>0 AND due_at<?2),
    coalesce(b.levels/b.cards,0),coalesce(b.state,0),
    coalesce(parent_pause.idea_id, own_pause.idea_id,0), coalesce(i.pinned,0)
FROM result LEFT JOIN page b ON 1
LEFT JOIN ideas i ON i.id=b.idea_id AND i.user_id=?1
LEFT JOIN ideas p ON p.id=i.parent_id AND p.user_id=?1 AND p.deleted_at=0
LEFT JOIN paused_topics parent_pause ON parent_pause.user_id=?1 AND parent_pause.idea_id=p.id
LEFT JOIN paused_topics own_pause ON own_pause.user_id=?1 AND own_pause.idea_id=i.id
ORDER BY b.sort_key`

func (u *UserStore) Concepts(ctx context.Context, f ConceptFilter) (ConceptResult, error) {
	f.Limit = min(max(1, f.Limit), 100)
	query := conceptIndexSQL
	if f.Search != "" || f.Pinned {
		query = conceptSearchSQL
	}
	rows, err := u.s.db.QueryContext(ctx, query, u.uid, ts(f.Before), f.State, f.Search, f.Limit, max(1, f.Page)-1, f.Pinned)
	if err != nil {
		return ConceptResult{}, err
	}
	defer rows.Close()
	var out ConceptResult
	for rows.Next() {
		var r ConceptFact
		if err := rows.Scan(
			&out.Topics, &out.Concepts, &out.Cards, &out.Queued, &out.Mastering, &out.Matches,
			&r.ID, &r.ParentID, &r.Title, &r.Topic, &r.Summary, &r.Cards, &r.New, &r.ReviewsDue, &r.Level, &r.State, &r.PausedID, &r.Pinned,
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
	err = u.s.db.QueryRowContext(ctx, `SELECT coalesce(levels/cards,0),state FROM (SELECT * FROM concept_standing WHERE user_id=?1 AND idea_id=?2 UNION ALL SELECT * FROM (`+readingsSQL+`) WHERE idea_id=?2) LIMIT 1`, u.uid, ideaID).Scan(&level, &state)
	return level, state, notFound(err)
}

// ConceptCounts keeps the unrounded level sum for weighted folder averages.
type ConceptCounts struct {
	Cards, Levels, Mastered int
}

const outlineCountsSQL = `SELECT idea_id,cards,levels,mastered FROM (` + conceptsSQL + `)`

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
