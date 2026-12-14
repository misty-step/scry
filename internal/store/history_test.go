package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
)

func historyFixture(t *testing.T) (*Store, *UserStore, int64, int64, time.Time) {
	t.Helper()
	s, u, now := slice41Store(t)
	ctx := context.Background()
	idea, err := u.CreateIdea(ctx, 0, "Learning science", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	item, err := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "What is retrieval?", Answer: "An attempt to recall something."}, now)
	if err != nil {
		t.Fatal(err)
	}
	return s, u, idea, item, now
}

func historyRows(t *testing.T, u *UserStore, id int64) []Interaction {
	t.Helper()
	events, err := u.Interactions(context.Background(), 0, id, 200)
	if err != nil {
		t.Fatal(err)
	}
	return events
}

func TestStory_HISTORY1_AtomicPrivateEvidence(t *testing.T) {
	s, u, idea, item, now := historyFixture(t)
	ctx := context.Background()
	agent := WithAgentActor(ctx, AgentToken{ID: 1, UserID: u.uid, Name: "mentor"})
	if err := u.UpdateItem(agent, item, "What do we try to do during retrieval?", "Recall.", false); err != nil {
		t.Fatal(err)
	}
	if err := u.SaveLearnRun(ctx, item, 1, []byte(`{"phase":"teach"}`), false, now); err != nil {
		t.Fatal(err)
	}
	if err := u.SaveLearnRun(ctx, item, 2, []byte(`{"phase":"check"}`), true, now); err != nil {
		t.Fatal(err)
	}
	m := AnswerTiming{Elapsed: 9800, Visible: 7020, Hidden: 2600, Typing: 1050}
	r := Review{ItemID: item, At: now, Verdict: srs.Right, Answer: "Recall.", GradedPrompt: "What do we try to do during retrieval?", GradedExpected: "Recall.", Judge: "model"}
	next := srs.Next(srs.State{}, srs.Right, now)
	review, err := u.RecordReview(WithAnswerTiming(ctx, m), r, next, false)
	if err != nil {
		t.Fatal(err)
	}
	r.ID = review
	if _, err = u.RecordReview(ctx, r, next, false); err != nil {
		t.Fatal(err)
	} // retry
	events := historyRows(t, u, item)
	if len(events) != 5 || events[0].Kind != "card_created" || events[1].Actor != "agent:mentor" || events[1].Kind != "card_edited" ||
		events[2].Kind != "learn" || events[2].Actor != "learner" || events[3].Effect != "check" ||
		events[4].ReviewID != review || events[4].Kind != "review" || events[4].IdeaID != idea || events[4].Effect != "right" ||
		events[4].DurationMS == nil || *events[4].DurationMS != m.Visible || events[4].Timing == nil || *events[4].Timing != m {
		t.Fatalf("unexpected history: %+v", events)
	}
	page, err := u.Interactions(ctx, events[1].Sequence, item, 1)
	if err != nil || len(page) != 1 || page[0].Sequence != events[2].Sequence {
		t.Fatalf("page: %+v %v", page, err)
	}
	raw, _ := json.Marshal(events)
	if strings.Contains(string(raw), "Recall.") {
		t.Fatal("private card body in public metadata")
	}
	if _, err = s.DB().Exec("UPDATE interactions SET effect='missed' WHERE review_id=?", review); err == nil {
		t.Fatal("mutated history")
	}
	failed := errors.New("cancel")
	err = u.tx(agent, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "UPDATE items SET prompt='bad' WHERE id=?", item); err != nil {
			return err
		}
		return failed
	})
	if !errors.Is(err, failed) || !reflect.DeepEqual(events, historyRows(t, u, item)) {
		t.Fatalf("failed mutation leaked evidence: %v", err)
	}
	other, err := s.CreateUser(ctx, "b@example.com", "b", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	if len(historyRows(t, s.For(other.ID), item)) > 0 {
		t.Fatal("foreign events visible")
	}
	ex, err := u.Export(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	rows := ex.Tables["interactions"]
	if len(rows) != len(events)+1 {
		t.Fatalf("incomplete export: %+v", rows)
	}
	var previous string
	for _, row := range rows {
		if row["kind"] == "card_edited" {
			previous, _ = row["previous_version"].(string)
		}
	}
	if !strings.Contains(previous, "What is retrieval?") {
		t.Fatalf("prior wording was lost: %q", previous)
	}
	if err := u.RemoveItem(ctx, item, now); err != nil {
		t.Fatal(err)
	}
	if len(historyRows(t, u, item)) != 0 {
		t.Fatal("removed card visible")
	}
	if err := s.Sweep(ctx, now.Add(48*time.Hour), 24*time.Hour); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := s.DB().QueryRow("SELECT count(*) FROM interactions WHERE item_id=?", item).Scan(&count); err != nil || count != 0 {
		t.Fatalf("purged card retained history: %d %v", count, err)
	}
	if _, err := s.DB().Exec("DELETE FROM users WHERE id=?", u.uid); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRow("SELECT count(*) FROM interactions WHERE user_id=?", u.uid).Scan(&count); err != nil || count != 0 {
		t.Fatalf("purged account retained history: %d %v", count, err)
	}
}

func TestLedger_BackfillAndRestoreHistory(t *testing.T) {
	s, u, _, item, now := historyFixture(t)
	ctx := context.Background()
	for _, r := range []Review{
		{ItemID: item, At: now, Verdict: srs.Right, Answer: "Recall.", GradedPrompt: "What is retrieval?", GradedExpected: "An attempt to recall something."},
		{ItemID: item, At: now.Add(time.Minute), Verdict: srs.Missed, Reveal: true},
		{ItemID: item, At: now.Add(2 * time.Minute), Verdict: srs.Missed, Answer: " "},
		{ItemID: item, At: now.Add(3 * time.Minute), Verdict: srs.Right, Practice: true, Answer: "Recall."},
		{ItemID: item, At: now.Add(4 * time.Minute), Verdict: srs.Right, Judge: "agent"},
	} {
		if _, err := u.RecordReview(ctx, r, srs.Next(srs.State{}, r.Verdict, r.At), false); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.DB().Exec("INSERT INTO study_goals(user_id,goal,remaining) VALUES(?,'test',19)", u.uid); err != nil {
		t.Fatal(err)
	}
	snapshot := func() string {
		path, err := s.Snapshot(ctx, t.TempDir(), now)
		if err != nil {
			t.Fatal(err)
		}
		return path
	}
	restore := func(path string) {
		if _, err := s.RestoreUser(ctx, path, "learner@example.com"); err != nil {
			t.Fatal(err)
		}
		var events, attempts, successes, remaining, meta int
		err := s.DB().QueryRow(`SELECT events,attempts,successes,remaining,(SELECT count(*) FROM interaction_context) FROM plan_scans JOIN study_goals USING(user_id) WHERE item_id=?`, item).Scan(&events, &attempts, &successes, &remaining, &meta)
		if err != nil || events != 5 || attempts != 1 || successes != 1 || remaining != 0 || meta != 0 {
			t.Fatalf("restore state %d/%d/%d, remaining=%d context=%d: %v", events, attempts, successes, remaining, meta, err)
		}
	}
	before := historyRows(t, u, 0)
	path := snapshot()
	if err := u.RemoveItem(ctx, item, now); err != nil {
		t.Fatal(err)
	}
	restore(path)
	if got := historyRows(t, u, 0); !reflect.DeepEqual(before, got) {
		t.Fatalf("restore changed history: %+v", got)
	}
	for _, o := range observations {
		if _, err := s.DB().Exec("DROP TRIGGER history_" + o.name); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.DB().Exec("DROP TRIGGER history_erase_idea; DROP TABLE interactions; DROP TABLE interaction_context"); err != nil {
		t.Fatal(err)
	}
	legacy := snapshot()
	check := func() {
		events := historyRows(t, u, item)
		want := []string{"card_created", "review", "reveal", "blank", "practice", "agent_review"}
		if len(events) != len(want) {
			t.Fatalf("expected %d events: %+v", len(want), events)
		}
		for i, e := range events {
			if !e.Backfilled || e.Kind != want[i] || e.Timing != nil || e.DurationMS != nil {
				t.Fatalf("backfill[%d]: %+v", i, e)
			}
		}
	}
	for range 2 {
		if err := s.migrateHistory(); err != nil {
			t.Fatal(err)
		}
		check()
	}
	restore(legacy)
	check()
}
