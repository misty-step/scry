package store

import (
	"math"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/atlas"
	"scry/internal/srs"
)

func TestStory_ATLAS1_ATLAS2_PrivateStagesAndRecall(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "atlas.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`
 INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1),('b@local','b',1);
 INSERT INTO ideas(user_id,title,parent_id,created_at) VALUES
 (1,'Navigation',NULL,1),(1,'Future topic',NULL,2),(2,'Private',NULL,2),(1,'Polaris',1,10),(1,'Compass',1,20),(1,'Deleted',NULL,3);
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,direct_verdict) VALUES
 (1,4,'Q','A',10,1,1,1,'right'),(1,5,'Q','A',20,1,0,0,''),(2,3,'Q','A',10,1,1,30,'right'),(1,6,'Q','A',20,1,0,0,'');
 UPDATE ideas SET deleted_at=30 WHERE id=6;
 INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason,practice) VALUES
 (1,1,15,'','close','',0),(1,1,86401,'','right','',0),(1,1,90000,'','right','',1),(2,3,86401,'','right','',0);
 INSERT INTO direct_transitions VALUES(1,2,1,2,1,0,86401,172801,.9,NULL),(2,4,9,2,1,0,86401,172801,.9,NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	u := s.For(1)
	read := func(q atlas.Query) atlas.Result {
		t.Helper()
		p, err := u.Atlas(t.Context(), q, time.Unix(1, 0), time.Unix(172801, 0))
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	a := read(atlas.Query{})
	if a.Count != 2 || a.Cards != 2 || a.Mix != [3]int{2, 1, 0} || a.History != nil {
		t.Fatal(a)
	}
	if err := u.SetTopicPreference(t.Context(), 1, "focus", time.Now()); err != nil {
		t.Fatal(err)
	}
	a = read(atlas.Query{Priority: true, Group: "In focus", Stage: 1, Currents: true})
	if a.Count != 1 || a.Rows[0].Name != "Navigation" || a.Cards != 1 || len(a.History.Traces) != 0 {
		t.Fatal(a)
	}
	if got := read(atlas.Query{Search: "navigation", Currents: true}); got.History.Arrivals[0] != 2 {
		t.Fatal("missing a concept arrival")
	}
	a = read(atlas.Query{Search: "astronomy", Currents: true})
	h := a.History
	if a.Count != 1 || len(h.Traces) != 1 || h.Missing != 1 || h.Arrivals[0] != 1 || h.Names[0][0] != "Polaris" || h.Count[59] != 0 || h.Count[60] != 1 || h.Sum[60] != 1 || math.Abs(h.Sum[120]-srs.Retrievability(1, 1)) > 1e-8 {
		t.Fatalf("unexpected counts %d, %d, %d, %d traces, %d missing", h.Count[59], h.Count[60], h.Count[120], len(h.Traces), h.Missing)
	}
	// A reviewed sibling in the same account must disappear from filtered
	// aggregates and individual traces, even when the topic still matches.
	if _, err := s.db.Exec(`INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason)
 VALUES(1,2,100,'','right','');
 INSERT INTO direct_transitions VALUES(1,last_insert_rowid(),2,2,1,0,100,172801,.9,NULL);`); err != nil {
		t.Fatal(err)
	}
	all := read(atlas.Query{Currents: true})
	only := read(atlas.Query{Currents: true, Search: "Polaris", Literal: true})
	if all.History.Count[120] != 2 || only.History.Count[120] != 1 || len(only.History.Traces) != 1 || only.History.Traces[0].Concept != 4 {
		t.Fatal("selection leaked into recall history")
	}
	if n := read(atlas.Query{Topic: 3, Currents: true}).Count; n != 0 {
		t.Fatal("another learner's topic")
	}
}

func TestStory_ATLAS4_ReviewedQuestionsWithinOneConcept(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "atlas.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`
 INSERT INTO users(email,auth_subject,created_at) VALUES ('a@local','a',1),('b@local','b',1);
 INSERT INTO ideas(user_id,title,created_at) VALUES (1,'NATO',1),(2,'NATO',1);
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,last_review) VALUES
 (1,1,'Letter A','secret',10,1,1,1,100),(1,1,'Letter B','secret',10,1,1,8,200),
 (1,1,'Unreviewed','secret',10,1,0,0,0),(2,2,'Private','secret',10,1,1,12,300);
 INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason)
 VALUES (1,1,100,'secret','close',''), (1,2,200,'secret','right',''),(2,4,300,'secret','right','');`)
	if err != nil {
		t.Fatal(err)
	}
	read := func(card int64) atlas.Result {
		t.Helper()
		p, err := s.For(1).Atlas(t.Context(), atlas.Query{Currents: true, Topic: 1, Concept: 1, Card: card}, time.Unix(1, 0), time.Unix(86500, 0))
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	all := read(0)
	h := all.History
	if all.Cards != 3 || h.Count[120] != 2 || len(h.Traces) != 2 || h.Traces[0].Prompt != "Letter A" || h.Traces[1].Prompt != "Letter B" {
		t.Fatal("missing questions or incorrect population", h.Traces, all.Cards)
	}
	// A deliberate second request identifies the denominator gap, including
	// a reviewed item whose old transition did not record stability.
	without := func() []atlas.Trace {
		t.Helper()
		data, err := s.For(1).Atlas(t.Context(), atlas.Query{Currents: true, Without: true}, time.Unix(1, 0), time.Unix(86500, 0))
		if err != nil {
			t.Fatal(err)
		}
		return data.History.Traces
	}
	if gap := without(); len(gap) != 1 || gap[0].Prompt != "Unreviewed" || !gap[0].Unreviewed {
		t.Fatal("wrong complement", gap)
	}
	if _, err := s.db.Exec("UPDATE items SET last_review=0 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if gap := without(); len(gap) != 2 || gap[0].Prompt != "Letter A" || gap[0].Unreviewed {
		t.Fatal("missing transition confused with missing review", gap)
	}
	one := read(2)
	h = one.History
	if one.Cards != 1 || h.Count[120] != 1 || len(h.Traces) != 1 || h.Traces[0].Prompt != "Letter B" || len(h.Traces[0].Events) != 1 || h.Traces[0].Events[0].At != 200 {
		t.Fatal("expected one specific question and review", h.Traces)
	}
	for _, card := range []int64{3, 4} {
		if h := read(card).History; len(h.Traces) != 0 || h.Count[120] != 0 {
			t.Fatal("unreviewed or private question exposed")
		}
	}
}

func TestVision1_AtlasUsesOnlyLiveCrossTopicLinks(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "links.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`INSERT INTO users(email,auth_subject,created_at) VALUES('test@local','test',1),('other@local','other',1);
 INSERT INTO ideas(user_id,title,parent_id,created_at) VALUES (1,'Reading',NULL,1),(1,'Birds',NULL,1),(1,'Recognition',1,2),(1,'Bird calls',2,3),(2,'Foreign',NULL,1);`)
	if err != nil {
		t.Fatal(err)
	}
	u := s.For(1)
	ctx := t.Context()
	now := time.Now()
	read := func(id int64) *atlas.Neighbor {
		out, err := u.Atlas(ctx, atlas.Query{Topic: id}, now, now)
		if err != nil {
			t.Fatal(err)
		}
		return out.Neighbor
	}
	if err = u.SetConceptEdge(ctx, 3, 4, Prerequisite, 1); err != nil {
		t.Fatal(err)
	}
	if read(1) != nil {
		t.Fatal("prerequisite treated as a neighbor")
	}
	if err = u.SetConceptEdge(ctx, 3, 4, RelatedSibling, 1); err != nil {
		t.Fatal(err)
	}
	if n := read(1); n == nil || n.Topic != 2 || n.From != "Recognition" || n.To != "Bird calls" {
		t.Fatalf("forward: %+v", n)
	}
	if n := read(2); n == nil || n.Topic != 1 {
		t.Fatalf("reverse: %+v", n)
	}
	if n := read(5); n != nil {
		t.Fatal("foreign link")
	}
	if err = u.SetTopicPreference(ctx, 2, "pause", now); err != nil {
		t.Fatal(err)
	}
	if read(1) != nil {
		t.Fatal("invited to paused topic")
	}
}
