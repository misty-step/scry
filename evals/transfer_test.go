package evals

import (
	"database/sql"
	"os"
	"testing"

	_ "modernc.org/sqlite"
)

func TestVision1_ComparisonReport(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// At day ten one learner has not started the lesson, one is still
	// waiting and another arrived late. Assisted and repeated work overlap.
	_, err = db.Exec(`CREATE TABLE application_checks AS
 WITH data(version,comparison,predict,started_at,taught_at,finished_at,opened_at,answered_at,assisted,repeated,verdict) AS (VALUES
 ('x',1,1,1,2,11,259202,259252,0,0,'right'),
 ('x',1,1,1,2,0,604770,604802,0,0,'close'),
 ('x',1,1,1,2,0,604770,604803,0,0,'right'),
 ('x',1,1,1,2,0,300000,300030,1,1,'right'),
 ('x',1,1,1,0,0,0,0,0,0,''),
 ('x',1,1,800000,800005,0,0,0,0,0,''),
 ('x',1,1,1,2,0,0,0,0,0,''),
 ('x',0,1,1,2,11,259202,259252,0,0,'right'),
 ('x',1,0,1,2,0,0,0,0,0,''),
 ('y',1,0,900000,0,0,0,0,0,0,''))
 SELECT * FROM data`)
	if err != nil {
		t.Fatal(err)
	}
	query, err := os.ReadFile("transfer.sql")
	if err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(string(query), sql.Named("as_of", 864000))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		t.Fatal(err)
	}
	var got []map[string]any
	for rows.Next() {
		fields := make([]any, len(cols))
		targets := make([]any, len(cols))
		for i := range fields {
			targets[i] = &fields[i]
		}
		if err := rows.Scan(targets...); err != nil {
			t.Fatal(err)
		}
		row := map[string]any{}
		for i, c := range cols {
			row[c] = fields[i]
		}
		got = append(got, row)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0]["success_if_independent"] != nil || got[0]["mean_elapsed_seconds"] != nil {
		t.Fatalf("missing outcomes: %+v", got)
	}
	for k, want := range map[string]any{"format": "predict", "assigned": int64(7), "not_taught": int64(1), "window_pending": int64(1), "mature_assignments": int64(6), "closed_lessons": int64(5), "returned": int64(4), "missed_window": int64(2), "late_answers": int64(1), "with_help": int64(1), "practiced_again": int64(1), "independent": int64(2), "successes": int64(1), "success_if_independent": 0.5, "success_per_assignment": 0.167, "timed": int64(1), "mean_elapsed_seconds": 60.0} {
		if got[1][k] != want {
			t.Errorf("%s = %v, want %v", k, got[1][k], want)
		}
	}
}
