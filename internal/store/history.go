package store

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
)

//go:embed history.sql
var historySchema string

// Interaction is an observation, never another verdict. The public history
// carries references to the learner's content, not the contents of old cards,
// prompts, inferences, credentials, or replies.
type Interaction struct {
	Sequence   int64         `json:"sequence"`
	At         int64         `json:"at"`
	Actor      string        `json:"actor"`
	Kind       string        `json:"kind"`
	IdeaID     int64         `json:"idea_id,omitempty"`
	ItemID     int64         `json:"item_id,omitempty"`
	ReviewID   int64         `json:"review_id,omitempty"`
	SessionID  int64         `json:"session_id,omitempty"`
	Effect     string        `json:"effect,omitempty"`
	DurationMS *int64        `json:"duration_ms,omitempty"`
	Timing     *AnswerTiming `json:"timing,omitempty"`
	Backfilled bool          `json:"backfilled"`
}

// Interactions pages in observation order. Legacy timestamps can precede the
// observation. An unavailable card (including another owner's) gives no rows.
func (u *UserStore) Interactions(ctx context.Context, after, itemID int64, limit int) ([]Interaction, error) {
	if limit <= 0 || limit > 200 {
		limit = 200
	}
	args := []any{u.uid, after, limit}
	filter := ""
	if itemID != 0 {
		filter = " AND h.item_id=?4"
		args = append(args, itemID)
	}
	rows, err := u.s.db.QueryContext(ctx, `
 SELECT h.sequence,h.at,h.actor,h.kind,COALESCE(h.idea_id,0),COALESCE(h.item_id,0),
 COALESCE(h.review_id,0),COALESCE(h.session_id,0),h.effect,h.duration_ms,h.timing,h.backfilled
 FROM interactions h
 WHERE h.user_id=?1 AND h.sequence>?2`+filter+`
 AND (h.item_id IS NULL OR EXISTS (SELECT 1 FROM items i JOIN ideas d ON d.user_id=i.user_id AND d.id=i.idea_id
   WHERE i.id=h.item_id AND i.user_id=h.user_id AND i.deleted_at=0 AND d.deleted_at=0))
 AND (h.item_id IS NOT NULL OR h.idea_id IS NULL OR EXISTS (SELECT 1 FROM ideas d
   WHERE d.id=h.idea_id AND d.user_id=h.user_id AND d.deleted_at=0))
 ORDER BY h.sequence LIMIT ?3`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Interaction{}
	for rows.Next() {
		var e Interaction
		var timing []byte
		if err := rows.Scan(&e.Sequence, &e.At, &e.Actor, &e.Kind, &e.IdeaID, &e.ItemID, &e.ReviewID, &e.SessionID,
			&e.Effect, &e.DurationMS, &timing, &e.Backfilled); err != nil {
			return nil, err
		}
		if len(timing) != 0 {
			if err := json.Unmarshal(timing, &e.Timing); err != nil {
				return nil, err
			}
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Explicit transaction metadata lets ordinary browser writes and bulk agent
// mutations share the same trigger without pool state or a global actor.
func (u *UserStore) withActivity(ctx context.Context, tx *sql.Tx, fn func(*sql.Tx) error) error {
	var actor, timing any
	if owner, ok := ctx.Value(automaticRepairKey{}).(int64); ok && owner == u.uid {
		actor = "Scry"
	}
	if token, ok := ctx.Value(historyActorKey{}).(AgentToken); ok && token.UserID == u.uid && token.ID > 0 {
		actor = "agent:" + token.Name
	}
	if t, ok := ctx.Value(historyTimingKey{}).(AnswerTiming); ok {
		raw, err := json.Marshal(t)
		if err != nil {
			return err
		}
		timing = string(raw)
	}
	if actor == nil && timing == nil {
		return fn(tx)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO interaction_context(owner,actor,timing) VALUES(?,?,?)`, u.uid, actor, timing); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "DELETE FROM interaction_context WHERE owner=?", u.uid)
	return err
}

// activityExec keeps single-statement learner writes on the ordinary path.
func (u *UserStore) activityExec(ctx context.Context, q string, args ...any) (res sql.Result, err error) {
	if ctx.Value(historyActorKey{}) == nil {
		return u.s.db.ExecContext(ctx, q, args...)
	}
	err = u.tx(ctx, func(tx *sql.Tx) error {
		var e error
		res, e = tx.ExecContext(ctx, q, args...)
		return e
	})
	return res, err
}

const reviewKind = `CASE WHEN NEW.practice=1 THEN 'practice' WHEN NEW.revealed=1 THEN 'reveal'
 WHEN NEW.judge='agent' THEN 'agent_review'
 WHEN trim(NEW.answer,char(9,10,11,12,13,32))='' THEN 'blank' ELSE 'review' END`

// Committed changes generate immutable evidence. A trigger runs in the same
// transaction, including for imports and restores. Do not log derived schedule
// writes as additional attempts or grant any credit for help.
type observation struct {
	name, on, when, columns, values string
}

const (
	liveOldIdea = "EXISTS(SELECT 1 FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.user_id=OLD.user_id AND i.id=OLD.idea_id)"
	cardIdea    = `(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id)`
	cardCols    = "item_id,idea_id"
	learnCols   = cardCols + ",effect"
	learnValues = "NEW.item_id," + cardIdea + ",CASE WHEN json_valid(NEW.body) THEN COALESCE(json_extract(NEW.body,'$.phase'),'') ELSE '' END"
)

var observations = []observation{
	{"topic_created", "INSERT ON ideas", "", "idea_id", "NEW.id"},
	{"topic_edited", "UPDATE OF title,summary,parent_id ON ideas", "NEW.title<>OLD.title OR NEW.summary<>OLD.summary OR NEW.parent_id IS NOT OLD.parent_id", "idea_id,previous_version", `NEW.id,json_object('title',OLD.title,'summary',OLD.summary,'parent_id',OLD.parent_id)`},
	{"topic_pin", "UPDATE OF pinned ON ideas", "NEW.pinned<>OLD.pinned", "idea_id,effect", "NEW.id,CASE WHEN NEW.pinned THEN 'pinned' ELSE 'unpinned' END"},
	{"topic_focus", "UPDATE OF topic_focus ON ideas", "NEW.topic_focus<>OLD.topic_focus", "idea_id,effect", "NEW.id,CASE WHEN NEW.topic_focus THEN 'focused' ELSE 'unfocused' END"},
	{"topic_pause", "INSERT ON paused_topics", "", "idea_id", "NEW.idea_id"},
	{"topic_resume", "DELETE ON paused_topics", liveOldIdea, "idea_id", "OLD.idea_id"},
	{"topic_status", "UPDATE OF deleted_at ON ideas", "NEW.deleted_at<>OLD.deleted_at", "idea_id,effect", "NEW.id,CASE WHEN NEW.deleted_at=0 THEN 'restored' ELSE 'removed' END"},
	{"card_created", "INSERT ON items", "", cardCols, "NEW.id,NEW.idea_id"},
	{"card_edited", "UPDATE OF idea_id,prompt,answer,exact ON items", "NEW.idea_id<>OLD.idea_id OR NEW.prompt<>OLD.prompt OR NEW.answer<>OLD.answer OR NEW.exact<>OLD.exact",
		cardCols + ",previous_version", `NEW.id,NEW.idea_id,json_object('idea_id',OLD.idea_id,'prompt',OLD.prompt,'answer',OLD.answer,'exact',OLD.exact)`},
	{"card_status", "UPDATE OF deleted_at ON items", "NEW.deleted_at<>OLD.deleted_at", cardCols + ",effect", "NEW.id,NEW.idea_id,CASE WHEN NEW.deleted_at=0 THEN 'restored' ELSE 'removed' END"},
	{"snooze", "UPDATE OF snoozed_until ON items", "NEW.snoozed_until<>OLD.snoozed_until", cardCols + ",effect", "NEW.id,NEW.idea_id,NEW.snoozed_until"},
	{"presented", "INSERT ON first_presentations", "NEW.shown=1", cardCols + ",session_id", "NEW.item_id," + cardIdea + ",NEW.session_id"},
	{"presentation_confirmed", "UPDATE OF shown ON first_presentations", "NEW.shown=1 AND OLD.shown=0", cardCols + ",session_id", "NEW.item_id," + cardIdea + ",NEW.session_id"},
	{"review", "INSERT ON reviews", "", cardCols + ",review_id,session_id,effect,duration_ms,timing",
		"NEW.item_id," + cardIdea + ",NEW.id,NEW.session_id,NEW.verdict,COALESCE(NEW.duration_ms,json_extract(c.timing,'$.visible_ms')),c.timing"},
	{"learn", "INSERT ON learn_runs", "", learnCols, learnValues},
	{"learn_step", "UPDATE ON learn_runs", "NEW.body<>OLD.body OR NEW.level<>OLD.level OR NEW.learned_at<>OLD.learned_at",
		learnCols + ",previous_version", learnValues + ",json_object('body',OLD.body,'level',OLD.level,'learned_at',OLD.learned_at)"},
	{"explanation", "INSERT ON review_explanations", "", cardCols + ",review_id",
		"(SELECT item_id FROM reviews WHERE id=NEW.review_id AND user_id=NEW.user_id),(SELECT i.idea_id FROM reviews r JOIN items i ON i.id=r.item_id AND i.user_id=r.user_id WHERE r.id=NEW.review_id AND r.user_id=NEW.user_id),NEW.review_id"},
	{"session", "INSERT ON study_sessions", "", "session_id,effect", "NEW.id,'started'"},
	{"session_end", "UPDATE OF ended_at ON study_sessions", "NEW.ended_at>0 AND OLD.ended_at<=0", "session_id,effect", "NEW.id,'ended'"},
	{"bridge", "INSERT ON item_bridges", "", cardCols + ",effect", "NEW.parent_item_id,(SELECT idea_id FROM items WHERE id=NEW.parent_item_id AND user_id=NEW.user_id),'accepted'"},
	{"bridge_end", "UPDATE OF ended_at ON item_bridges", "OLD.ended_at=0 AND NEW.ended_at>0", cardCols + ",effect", "NEW.parent_item_id,(SELECT idea_id FROM items WHERE id=NEW.parent_item_id AND user_id=NEW.user_id),NEW.end_reason"},
	{"resource", "INSERT ON learning_resources", "", cardCols + ",effect", "NEW.item_id,COALESCE(NEW.idea_id," + cardIdea + "),NEW.kind"},
	{"resource_edited", "UPDATE OF title,url,kind,body ON learning_resources", "NEW.title<>OLD.title OR NEW.url<>OLD.url OR NEW.kind<>OLD.kind OR NEW.body<>OLD.body",
		cardCols + ",effect,previous_version", "NEW.item_id,COALESCE(NEW.idea_id," + cardIdea + "),NEW.kind,json_object('id',OLD.id,'kind',OLD.kind,'title',OLD.title,'url',OLD.url,'body',OLD.body)"},
	{"visual", "INSERT ON card_visual_aids", "", cardCols + ",effect", "NEW.card_id,(SELECT idea_id FROM items WHERE id=NEW.card_id AND user_id=NEW.user_id),NEW.role"},
	{"diagram", "INSERT ON idea_diagrams", "", "idea_id", "NEW.idea_id"},
	{"diagram_edited", "UPDATE OF body ON idea_diagrams", "NEW.body<>OLD.body", "idea_id,previous_version", "NEW.idea_id,OLD.body"},
	{"diagram_removed", "DELETE ON idea_diagrams", liveOldIdea, "idea_id", "OLD.idea_id"},
	{"link", "INSERT ON idea_links", "", "idea_id,effect", "NEW.a_id,NEW.b_id"},
	{"unlink", "DELETE ON idea_links", "(SELECT count(*) FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.user_id=OLD.user_id AND i.id IN(OLD.a_id,OLD.b_id))=2", "idea_id,effect", "OLD.a_id,OLD.b_id"},
	{"goal", "INSERT ON study_goals", "NEW.goal<>'' OR NEW.focus<>'balanced'", "effect", "NEW.focus"},
	{"goal_changed", "UPDATE OF goal,focus ON study_goals", "NEW.goal<>OLD.goal OR NEW.focus<>OLD.focus", "effect,previous_version", "NEW.focus,json_object('goal',OLD.goal,'focus',OLD.focus)"},
	{"analysis", "UPDATE OF run ON study_goals", "NEW.run<>OLD.run", "effect", "NEW.state"},
	{"plan", "INSERT ON plan_decisions", "", cardCols + ",effect", "NEW.item_id," + cardIdea + ",NEW.state"},
	{"plan_undo", "UPDATE OF undo_at ON plan_decisions", "NEW.undo_at>0 AND OLD.undo_at=0", cardCols + ",effect", "NEW.item_id," + cardIdea + ",NEW.state"},
	{"plan_attempt", "INSERT ON plan_attempts", "", cardCols + ",effect", "NEW.item_id," + cardIdea + ",NEW.verdict"},
	{"relation_edited", "UPDATE OF confidence,live ON concept_edges", "NEW.confidence<>OLD.confidence OR NEW.live<>OLD.live", "idea_id,effect,previous_version", "NEW.to_concept_id,NEW.relation,json_object('from',OLD.from_concept_id,'live',OLD.live,'confidence',OLD.confidence)"},
	{"relation", "INSERT ON concept_edges", "", "idea_id,effect", "NEW.to_concept_id,NEW.relation"},
}

func (o observation) ddl() string {
	owner, at, actor, kind := "NEW.user_id", "unixepoch()", "'learner'", "'"+o.name+"'"
	when := ""
	if o.when != "" {
		when = " WHEN " + o.when
	}
	switch o.name {
	case "review":
		at, actor, kind = "NEW.at", "CASE WHEN NEW.judge='agent' THEN 'agent' ELSE 'learner' END", reviewKind
	case "presented", "presentation_confirmed":
		at, kind = "NEW.at", "'presented'"
	case "card_created":
		at, actor = "NEW.created_at", "NEW.created_by"
	case "topic_created":
		at = "NEW.created_at"
	case "learn", "learn_step":
		at = "NEW.updated_at"
	case "session":
		at = "NEW.started_at"
	case "session_end":
		at = "NEW.ended_at"
	case "resource", "bridge", "visual":
		at = "NEW.created_at"
	case "bridge_end":
		at = "NEW.ended_at"
	case "topic_pause":
		at = "NEW.paused_at"
	case "plan_attempt", "plan":
		at, actor = "NEW.at", "COALESCE(NULLIF(NEW.actor,''),'learner')"
	case "plan_undo":
		at, actor = "NEW.undo_at", "COALESCE(NULLIF(NEW.undo_by,''),'learner')"
	case "diagram", "diagram_edited":
		at = "NEW.updated_at"
	case "analysis", "goal", "goal_changed":
		actor = "COALESCE(NULLIF(NEW.actor,''),'learner')"
	case "topic_resume", "diagram_removed", "unlink":
		owner = "OLD.user_id"
	}
	return fmt.Sprintf(`CREATE TRIGGER IF NOT EXISTS history_%s AFTER %s%s BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,%s)
 SELECT %s,%s,COALESCE(c.actor,%s),%s,%s
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=%s
 WHERE c.restoring IS NULL OR c.restoring=0;
 END`, o.name, o.on, when, o.columns, owner, at, actor, kind, o.values, owner)
}

// Schema creation, the one historical pass and installation of the write
// triggers either all commit or all retry together on the next open.
func (s *Store) migrateHistory() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var installed bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='interactions')").Scan(&installed); err != nil {
		return err
	}
	if _, err = tx.Exec(historySchema); err != nil {
		return err
	}
	if !installed {
		if err = backfillHistory(tx, 0); err != nil {
			return err
		}
	}
	for _, o := range observations {
		if _, err = tx.Exec(o.ddl()); err != nil {
			return fmt.Errorf("install interaction %s: %w", o.name, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.addColumn("interactions", "attempt", "TEXT")
}

// A legacy review is an attempt, a retained Learn run is a snapshot.
// Historical ownership alone doesn't tell us which person or agent acted.
// uid=0 is the initial migration. Restore backfills one owner only.
func backfillHistory(tx *sql.Tx, uid int64) error {
	_, err := tx.Exec(`
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,item_id,review_id,session_id,effect,duration_ms,backfilled)
 SELECT user_id,created_at AS at,'unknown','topic_created',id,NULL,NULL AS review_id,NULL,'',NULL,1 FROM ideas WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,created_at,created_by,'card_created',idea_id,id,NULL,NULL,'',NULL,1 FROM items WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,started_at,'unknown','session',NULL,NULL,NULL,id,'started',NULL,1 FROM study_sessions WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,ended_at,'unknown','session_end',NULL,NULL,NULL,id,'ended',NULL,1 FROM study_sessions WHERE ended_at>0 AND (?1=0 OR user_id=?1)
 UNION ALL SELECT user_id,at,'unknown','presented',`+cardIdea+`,item_id,NULL,session_id,'',NULL,1 FROM first_presentations AS NEW WHERE shown=1 AND (?1=0 OR user_id=?1)
 UNION ALL SELECT user_id,at,CASE WHEN judge='agent' THEN 'agent' ELSE 'unknown' END,`+reviewKind+`,`+cardIdea+`,item_id,id,session_id,verdict,duration_ms,1 FROM reviews AS NEW WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,updated_at,'unknown','learn_snapshot',`+cardIdea+`,item_id,NULL,NULL,level,NULL,1 FROM learn_runs AS NEW WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,paused_at,'unknown','topic_pause',idea_id,NULL,NULL,NULL,'',NULL,1 FROM paused_topics WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,created_at,'unknown','visual',(SELECT idea_id FROM items WHERE id=a.card_id AND user_id=a.user_id),card_id,NULL,NULL,role,NULL,1 FROM card_visual_aids a WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,updated_at,'unknown','diagram_snapshot',idea_id,NULL,NULL,NULL,'',NULL,1 FROM idea_diagrams WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,created_at,'unknown','resource',COALESCE(idea_id,`+cardIdea+`),item_id,NULL,NULL,kind,NULL,1 FROM learning_resources AS NEW WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,created_at,'unknown','bridge',(SELECT idea_id FROM items WHERE id=b.parent_item_id),parent_item_id,NULL,NULL,'accepted',NULL,1 FROM item_bridges b WHERE ?1=0 OR user_id=?1
 UNION ALL SELECT user_id,ended_at,'unknown','bridge_end',(SELECT idea_id FROM items WHERE id=b.parent_item_id),parent_item_id,NULL,NULL,end_reason,NULL,1 FROM item_bridges b WHERE ended_at>0 AND (?1=0 OR user_id=?1)
 ORDER BY at,review_id`, uid)
	if err != nil {
		return fmt.Errorf("backfill history: %w", err)
	}
	return nil
}
