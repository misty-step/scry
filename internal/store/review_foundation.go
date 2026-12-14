package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// The newest direct attempt must itself support the example. Do not search
// past a more recent success, reveal, blank, changed key or ineligible card
// for an old mistake. Look at the same eight explicit neighbors as Study.
const reviewFoundationSQL = `
 WITH linked AS MATERIALIZED (
  SELECT e.from_concept_id idea, e.confidence
  FROM concept_edges e INDEXED BY incoming_prerequisites
  JOIN ideas target ON target.user_id=e.user_id AND target.id=e.to_concept_id
  WHERE e.user_id=?1 AND e.to_concept_id=?3 AND e.relation='prerequisite'
  AND e.live=1 AND e.confidence>=0.75 AND target.deleted_at=0
  ORDER BY e.confidence DESC,e.from_concept_id LIMIT 8
 ), candidates AS MATERIALIZED (
  SELECT i.id idea,t.id card,t.prompt,t.answer,l.confidence,r.at
  FROM linked l CROSS JOIN ideas i ON i.user_id=?1 AND i.id=l.idea
  CROSS JOIN items t ON t.user_id=i.user_id AND t.id=(
   SELECT id FROM items INDEXED BY foundation_recent
   WHERE user_id=i.user_id AND idea_id=i.id AND deleted_at=0 AND reps>0
   ORDER BY direct_reviewed_at DESC,id DESC LIMIT 1
  )` + latestScoreJoin + `
  WHERE i.deleted_at=0 AND t.stability<7 AND t.direct_stability<7
  AND r.at>=?4 AND r.at<=?2 AND r.at=t.direct_reviewed_at
  AND r.verdict IN ('close','missed') AND r.judge<>'agent' AND ` + fitWritten + `
  AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer ` + planFilters + `
  AND NOT EXISTS (SELECT 1 FROM items INDEXED BY proven_foundations
   WHERE user_id=i.user_id AND idea_id=i.id AND ` + proven + `)
  AND NOT EXISTS (SELECT 1 FROM card_visual_aids a WHERE a.user_id=t.user_id AND a.card_id=t.id AND a.active=1)
  AND NOT EXISTS (SELECT 1 FROM plan_scans s WHERE s.user_id=t.user_id AND s.item_id=t.id AND s.successes>0)
 ), steps AS (
  SELECT c.idea,c.confidence,c.at,0 fallback,m.id,m.title,m.body
  FROM candidates c CROSS JOIN learning_resources m ON m.user_id=?1 AND m.item_id=c.card
  WHERE m.kind='explainer' AND m.title<>'Saved question'
  UNION ALL
  SELECT c.idea,c.confidence,c.at,1,m.id,m.title,m.body
  FROM candidates c CROSS JOIN learning_resources m ON m.user_id=?1 AND m.idea_id=c.idea
  WHERE m.kind='explainer' AND m.title<>'Saved question'
  UNION ALL
  SELECT idea,confidence,at,2,0,prompt,answer FROM candidates
 )
 SELECT idea,trim(title),trim(body) FROM steps
 WHERE length(trim(title)) BETWEEN 1 AND 96 AND length(trim(body)) BETWEEN 1 AND 320
 ORDER BY confidence DESC,at DESC,idea,fallback,id DESC LIMIT 1`

// ReviewFoundation returns a short, already studied worked step. It never
// diagnoses a gap, starts a lesson, presents a card or alters scheduling.
// before is the current instant, used for snoozes and a 30-day lookback.
func (u *UserStore) ReviewFoundation(ctx context.Context, ideaID int64, before time.Time) (*Resource, error) {
	tx, err := u.s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var idea int64
	r := Resource{Kind: "explainer"}
	err = tx.QueryRowContext(ctx, reviewFoundationSQL, u.uid, ts(before), ideaID, ts(before.AddDate(0, 0, -30))).Scan(&idea, &r.Title, &r.Body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	// Keep the remaining questions independent, including another variant in
	// the same concept or a copy in a different deck. Compare in Go for Unicode.
	rows, err := tx.QueryContext(ctx, `SELECT t.idea_id,t.prompt,t.answer
	 FROM study_sessions s JOIN session_items si ON si.session_id=s.id AND si.user_id=s.user_id
	 JOIN items t ON t.id=si.item_id AND t.user_id=si.user_id
	 WHERE s.user_id=? AND s.ended_at=0 AND (si.review_id=0 OR s.retry_item_id=t.id)`, u.uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	fold := func(v string) string { return strings.ToLower(strings.Join(strings.Fields(v), " ")) }
	text := fold(r.Title + " " + r.Body)
	for rows.Next() {
		var pending int64
		var prompt, key string
		if err = rows.Scan(&pending, &prompt, &key); err != nil {
			return nil, err
		}
		if pending == idea || strings.Contains(text, fold(prompt)) || strings.Contains(text, fold(key)) {
			return nil, nil
		}
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return &r, nil
}
