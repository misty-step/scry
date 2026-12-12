package store

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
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
		{"agent batch", agentDueSQL, []any{user, before, 0, 10, day, 10, 15, "[]"}},
		{"agent review item", agentReviewItemSQL, []any{user, item, 0}},
		{"agent scoped batch", agentDueSQL, []any{user, before, 42, 10, day, 10, 7, "[1,2]"}},
		{"agent voice lookahead", agentVoiceDueSQL, []any{user, before, 42, 5, day, 10, 7, "[1,2]"}},
		{"agent review receipt", agentReceiptSQL, []any{user, "retry-key"}},
		{"agent dequeue reviewed item", removeAgentSessionItemsSQL, []any{user, "[1,2]", StudyPractice, StudyStudioPractice, studioSuspended}},
		{"due items", dueItemsSQL, []any{user, before, 10}},
		{"study due reviews", studyDueReviewsSQL, []any{user, before, 0, 200}},
		{"study due new", studyDueFreshSQL, []any{user, before, 0, 200}},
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
		plan := explainStudy(t, db, q)
		checkStudyPlan(t, q.name, plan)
		out[q.name] = plan
	}
	raw, err = json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "plans.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
}

// The same rules also run against the 600-card fixture in the driver.
func TestStudyQueryPlansUseIndexedLookups(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "plan.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, q := range perfStudyQueries(1, 1, 1, time.Now().Unix()) {
		t.Run(q.name, func(t *testing.T) {
			checkStudyPlan(t, q.name, explainStudy(t, s.db, q))
		})
	}
}

func checkStudyPlan(t *testing.T, name string, plan []string) {
	t.Helper()
	for _, step := range plan {
		if suffix, isScan := strings.CutPrefix(step, "SCAN "); isScan {
			target := strings.Fields(suffix)[0]
			switch target {
			case "CONSTANT", "json_each", "review_page", "new_page", "unseen", "admitted":
				// Constants, virtual JSON tables and bounded CTEs.
			default:
				t.Errorf("%s unexpectedly scans %s: %v", name, target, plan)
			}
		}
		switch name {
		case "agent batch", "agent scoped batch", "agent voice lookahead", "due items":
			// Batch combines two bounded pages. DueItems is the legacy
			// general-purpose ordering, with no production caller.
		default:
			if strings.Contains(step, "USE TEMP B-TREE") {
				t.Errorf("%s unexpectedly sorts: %v", name, plan)
			}
		}
	}
}

// An indexed search of a learner's *entire* due index also looks like SEARCH
// in EXPLAIN. Check the key used for every access to the card table.
func TestStudyEntrySeeksOnlyRelevantCards(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "entry.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	groups := relatedCardQueries()
	for _, q := range []perfQuery{
		{"active", countActiveStudy, []any{1, nil, 0}},
		{"pending", countPendingStudy, []any{1, nil, 0}},
		{"header", ideaItemsSQL, []any{1, 2}},
		{"siblings", groups[0], []any{1, 2, 3}},
		{"tags", groups[1], []any{1, 2, 3}},
		{"linked", groups[2], []any{1, 2, 3}},
	} {
		t.Run(q.name, func(t *testing.T) {
			plan := explainStudy(t, s.db, q)
			for _, step := range plan {
				if strings.HasPrefix(step, "SEARCH t USING INTEGER PRIMARY KEY (rowid=?)") || strings.HasPrefix(step, "SEARCH t USING INDEX items_idea (idea_id=?)") {
					return
				}
			}
			t.Errorf("expected card or idea lookup, got %v", plan)
		})
	}
}
