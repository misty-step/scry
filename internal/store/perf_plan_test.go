package store

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type perfQuery struct {
	name, statement string
	args            []any
}

func perfStudyQueries(user, session, item, before int64) []perfQuery {
	day := time.Unix(before, 0).UTC().AddDate(0, 0, -1).Format(time.DateOnly)
	return []perfQuery{
		{"agent batch", agentDueSQL, []any{user, before, 0, 10, day, 10, 100, "null"}},
		{"agent review item", agentReviewItemSQL, []any{user, item, 0}},
		{"due items", dueItemsSQL, []any{user, before, 10}},
		{"study due reviews", studyDueReviewsSQL, []any{user, before, 0, 20}},
		{"study due new", studyDueFreshSQL, []any{user, before, 0, 10}},
		{"study session entries", sessionEntriesSQL, []any{session, user}},
		{"study session reviews", sessionReviewsSQL, []any{session, user}},
		{"study review history", reviewHistorySQL, []any{item, user}},
	}
}

func explainStudy(t *testing.T, db *sql.DB, q perfQuery) []string {
	t.Helper()
	rows, err := db.Query("EXPLAIN QUERY PLAN "+q.statement, q.args...)
	if err != nil {
		t.Fatalf("%s: %v", q.name, err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		out = append(out, detail)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestPerfExplainFixture(t *testing.T) {
	dir := os.Getenv("SCRY_PERF_DIR")
	if dir == "" {
		t.Skip("run scripts/bench-perf.mjs to explain the seeded queries")
	}
	var state struct {
		DB                          string
		User, Session, Item, Before int64
	}
	raw, err := os.ReadFile(filepath.Join(dir, "server.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &state); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", dsn(state.DB, false))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	out := map[string][]string{}
	for _, q := range perfStudyQueries(state.User, state.Session, state.Item, state.Before) {
		out[q.name] = explainStudy(t, db, q)
	}
	raw, err = json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "plans.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
}
