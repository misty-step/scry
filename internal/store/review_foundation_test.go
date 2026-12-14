package store

import (
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
)

// [FOCUS-1] A brief, existing explanation after a miss is a read, not an
// introduction or a declaration that every linked concept is missing.
func TestStory_FOCUS1_ReviewFoundation(t *testing.T) {
	ctx := t.Context()
	s, u, now, target, _ := slice75World(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	foundation, err := u.CreateIdea(ctx, 0, "Retrieval", "", "", now)
	must(err)
	card, err := u.AddItem(ctx, NewItem{IdeaID: foundation, Prompt: "What changes?", Answer: "Ease of recall."}, now)
	must(err)
	check := func(want string) {
		t.Helper()
		r, e := u.ReviewFoundation(ctx, target, now)
		if e != nil || want == "" && r != nil || want != "" && (r == nil || r.Body != want || r.URL != "") {
			t.Fatalf("want %q got %+v err %v", want, r, e)
		}
	}
	link := func(confidence float64) {
		t.Helper()
		must(u.SetConceptEdge(ctx, foundation, target, Prerequisite, confidence))
	}
	record := func(id int64, grade srs.Verdict) {
		t.Helper()
		item, e := u.Item(ctx, id)
		must(e)
		_, e = u.RecordReview(ctx, Review{ItemID: id, At: now, Answer: "My response", GradedPrompt: item.Prompt, GradedExpected: item.Answer, Verdict: grade, Judge: "model"}, srs.State{Reps: item.Sched.Reps + 1, Last: now, Due: now.AddDate(0, 0, 3), Stability: 2}, false)
		must(e)
	}
	link(1)
	check("") // No first introduction through a foundation.
	record(card, srs.Close)
	check("Ease of recall.")
	link(.1)
	check("")
	link(1)
	const body = "Recall is easier when the cue is familiar."
	must(u.ChangeIdeaConnections(ctx, foundation, IdeaConnections{Materials: []Resource{{Kind: "explainer", Title: "Retrieval", Body: body}}}, now))
	before, e := u.CardSignals(ctx, card)
	must(e)
	check(body)
	after, e := u.CardSignals(ctx, card)
	must(e)
	if before != after {
		t.Fatal("reading a step changed the record")
	}
	if p, e := u.PresentedOn(ctx, "2026-11-24"); e != nil || len(p) != 0 {
		t.Fatalf("introduced card %+v %v", p, e)
	}
	other, e := s.CreateUser(ctx, "stranger@example.com", "stranger", "UTC", now)
	must(e)
	if r, e := s.For(other.ID).ReviewFoundation(ctx, target, now); r != nil || e != nil {
		t.Fatalf("foreign %+v %v", r, e)
	}
	must(u.SetTopicPaused(ctx, foundation, true, now))
	check("")
	must(u.SetTopicPaused(ctx, foundation, false, now))
	check(body)
	sid, e := u.StartSession(ctx, []int64{card}, now)
	must(e)
	check("")
	must(u.EndSession(ctx, sid, now))
	copy, e := u.AddItem(ctx, NewItem{IdeaID: target, Prompt: "What makes a clue helpful?", Answer: "CUE IS FAMILIAR"}, now)
	must(e)
	sid, e = u.StartSession(ctx, []int64{copy}, now)
	must(e)
	check("")
	must(u.EndSession(ctx, sid, now))
	check(body)
	now = now.Add(time.Hour)
	record(card, srs.Right)
	check("")
	now = now.Add(time.Hour)
	record(card, srs.Missed)
	check("") // conflicting direct evidence
}

func TestStory_FOCUS1_ReviewFoundationSkipsWeakEvidence(t *testing.T) {
	ctx := t.Context()
	world := func(t *testing.T) (*Store, *UserStore, time.Time, int64) {
		t.Helper()
		s, u, now, foundation, card := slice75World(t)
		target, err := u.CreateIdea(ctx, 0, "Target", "", "", now)
		if err != nil {
			t.Fatal(err)
		}
		if err = u.SetConceptEdge(ctx, foundation, target, Prerequisite, 1); err != nil {
			t.Fatal(err)
		}
		_, err = u.RecordReview(ctx, Review{ItemID: card, At: now, Answer: "response", GradedPrompt: "parent q", GradedExpected: "parent a", Verdict: srs.Missed, Judge: "model"}, srs.State{Reps: 5, Last: now, Due: now, Stability: 2}, false)
		if err != nil {
			t.Fatal(err)
		}
		return s, u, now, target
	}
	for _, tc := range []struct{ name, update string }{
		{"exact", "UPDATE items SET exact=1"},
		{"old key", "UPDATE items SET answer='new'"},
		{"removed", "UPDATE items SET deleted_at=1"},
		{"held", "UPDATE items SET topology_held=1"},
		{"snoozed", "UPDATE items SET snoozed_until=9999999999"},
		{"established", "UPDATE items SET stability=7"},
		{"reveal", "UPDATE reviews SET revealed=1"},
		{"blank", "UPDATE reviews SET answer=' '"},
		{"agent", "UPDATE reviews SET judge='agent'"},
		{"link removed", "UPDATE concept_edges SET live=0"},
		{"cloze", "UPDATE items SET prompt='[…]';UPDATE reviews SET graded_prompt='[…]'"},
		{"visual", `INSERT INTO visual_image_jobs(user_id,request_hash,estimated_cost_cents,created_at)
		SELECT user_id,'image',1,1 FROM items;
		INSERT INTO card_visual_aids(user_id,card_id,role,request_hash,prompt,alt_text,estimated_cost_cents,created_at)
		SELECT user_id,id,'quiz_reveal','image','draw','a sketch',1,1 FROM items`},
		{"too long", `UPDATE items SET answer=printf('%0321d',1);UPDATE reviews SET graded_expected=printf('%0321d',1)`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, u, now, target := world(t)
			if r, e := u.ReviewFoundation(ctx, target, now); r == nil || e != nil {
				t.Fatalf("before %+v %v", r, e)
			}
			if _, e := s.db.Exec(tc.update); e != nil {
				t.Fatal(e)
			}
			if r, e := u.ReviewFoundation(ctx, target, now); r != nil || e != nil {
				t.Fatalf("after %+v %v", r, e)
			}
		})
	}
	s, u, now, target := world(t)
	if r, e := u.ReviewFoundation(ctx, target, now.AddDate(0, 0, 31)); r != nil || e != nil {
		t.Fatalf("stale %+v %v", r, e)
	}
	plan := strings.Join(explainStudy(t, s.db, perfQuery{"foundation", reviewFoundationSQL, []any{u.uid, now.Unix(), target, now.AddDate(0, 0, -30).Unix()}}), "\n")
	t.Log(plan)
	for _, index := range []string{"incoming_prerequisites", "foundation_recent", "learning_resources_item (user_id=? AND item_id=?)", "learning_resources_idea_once (user_id=? AND idea_id=?"} {
		if !strings.Contains(plan, index) {
			t.Fatalf("foundation lookup did not use %s: %s", index, plan)
		}
	}
}
