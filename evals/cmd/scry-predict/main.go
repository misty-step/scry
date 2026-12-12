// Command scry-predict compares recall forecasts on a later SQLite snapshot.
// It deliberately bypasses store.Open, which would run migrations.
package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"time"

	_ "modernc.org/sqlite"

	"scry/internal/srs"
)

type credit struct {
	item      int64
	stability float64
}

type event struct {
	seq, item, at int64
	verdict       srs.Verdict
	reveal        bool
	reps          int
	stability     float64
	credits       []credit
}

type membership struct {
	concept, target int64
}

// Only the earlier snapshot supplies grouping. A negative target denotes a
// variant group, so a paraphrase can never be a distinct sibling observation.
func snapshot(path string, learner int64, groups map[int64]membership) ([]event, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(abs + "-wal"); !errors.Is(err, os.ErrNotExist) {
		return nil, errors.New("use a standalone Scry backup without a write-ahead log")
	}
	u := url.URL{Scheme: "file", Path: abs, RawQuery: "mode=ro&immutable=1"}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	defer db.Close()
	if groups != nil {
		rows, err := db.Query(`SELECT id,idea_id,coalesce(-variant_group_id,id)
			FROM items WHERE user_id=? AND deleted_at=0`, learner)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			var m membership
			if err := rows.Scan(&id, &m.concept, &m.target); err != nil {
				return nil, err
			}
			groups[id] = m
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}

	// Read only numerical scheduling facts and verdicts. Group credits with
	// their source so one answer is scored exactly once even at a graph hub.
	rows, err := db.Query(`SELECT c.sequence,r.item_id,r.at,r.verdict,r.revealed,
		d.reps,d.stability,coalesce(b.target_item_id,0),coalesce(b.stability,0)
		FROM review_commits c
		JOIN reviews r ON r.user_id=c.user_id AND r.id=c.review_id
		LEFT JOIN direct_transitions d ON d.user_id=c.user_id AND d.review_id=c.review_id
		LEFT JOIN implicit_credits b ON b.user_id=c.user_id AND b.source_review_id=c.review_id AND b.applied_delta>0
		WHERE c.user_id=? AND r.practice=0 ORDER BY c.sequence,b.target_item_id`, learner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var events []event
	for rows.Next() {
		var e event
		var b credit
		if err := rows.Scan(&e.seq, &e.item, &e.at, &e.verdict, &e.reveal, &e.reps, &e.stability, &b.item, &b.stability); err != nil {
			return nil, err
		}
		n := len(events)
		if n == 0 || events[n-1].seq != e.seq {
			if n > 0 && e.at < events[n-1].at {
				return nil, errors.New("review timestamps regress in commit order")
			}
			events = append(events, e)
		}
		if b.item != 0 {
			last := &events[len(events)-1]
			last.credits = append(last.credits, b)
		}
	}
	return events, rows.Err()
}

func run(before, after string, learner int64, out io.Writer) error {
	if before == "" || after == "" || learner <= 0 {
		return errors.New("require --before FILE --after FILE --learner-id NUMBER")
	}
	groups := make(map[int64]membership)
	train, err := snapshot(before, learner, groups)
	if err != nil {
		return err
	}
	history, err := snapshot(after, learner, nil)
	if err != nil {
		return err
	}
	if len(train) == 0 || len(history) <= len(train) || !reflect.DeepEqual(train, history[:len(train)]) {
		return errors.New("earlier snapshot must contain a nonempty, exact prefix of the learner's scored history")
	}
	report, err := evaluate(history, len(train), groups)
	if err != nil {
		return err
	}
	report.FirstHeldOut = time.Unix(history[len(train)].at, 0).UTC()
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	return enc.Encode(report)
}

func main() {
	before := flag.String("before", "", "earlier standalone Scry snapshot (training and fixed groups)")
	after := flag.String("after", "", "later standalone snapshot of the same database (held-out suffix)")
	learner := flag.Int64("learner-id", 0, "one learner's numeric ID")
	flag.Parse()
	if err := run(*before, *after, *learner, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
