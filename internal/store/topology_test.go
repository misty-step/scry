package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
)

type topologyWorld struct {
	t testing.TB
	*UserStore
	db              *sql.DB
	ctx             context.Context
	now             time.Time
	concept, source int64
}

func topologyFixture(t testing.TB) topologyWorld {
	st, u, now, c, id := slice75World(t)
	return topologyWorld{t, u, st.db, context.Background(), now, c, id}
}
func (w topologyWorld) check(err error) {
	w.t.Helper()
	if err != nil {
		w.t.Fatal(err)
	}
}
func (w topologyWorld) idea(title string) int64 {
	w.t.Helper()
	id, err := w.CreateIdea(w.ctx, 0, title, "", "", w.now)
	w.check(err)
	return id
}
func (w topologyWorld) card(concept int64, direct float64) int64 {
	w.t.Helper()
	id, err := w.AddItem(w.ctx, NewItem{IdeaID: concept, Prompt: "question", Answer: "answer"}, w.now)
	w.check(err)
	if direct > 0 {
		w.review(Review{ItemID: id, Verdict: srs.Right}, direct)
	}
	return id
}
func (w topologyWorld) review(r Review, stability float64) int64 {
	w.t.Helper()
	r.At = w.now
	id, err := w.RecordReview(w.ctx, r, srs.State{Stability: stability, Difficulty: 5, Reps: 1, Last: w.now, Due: w.now.Add(time.Duration(stability*24) * time.Hour)}, r.SessionID != 0)
	w.check(err)
	return id
}
func (w topologyWorld) edge(from, to int64, confidence float64) {
	w.t.Helper()
	w.check(w.SetConceptEdge(w.ctx, from, to, Prerequisite, confidence))
}
func (w topologyWorld) number(q string, args ...any) int64 {
	w.t.Helper()
	var n int64
	w.check(w.db.QueryRow(q, args...).Scan(&n))
	return n
}
func TestTopologyPrerequisiteDAG(t *testing.T) {
	w := topologyFixture(t)
	a, b, c := w.concept, w.idea("B"), w.idea("C")
	rejects := func(x, y int64) {
		t.Helper()
		if err := w.SetConceptEdge(w.ctx, x, y, Prerequisite, 1); !errors.Is(err, ErrPrerequisiteCycle) {
			t.Fatal(err)
		}
	}
	rejects(a, a)
	w.edge(a, b, 1)
	rejects(b, a)
	w.edge(b, c, .5)
	rejects(c, a)
	if w.number("SELECT count(*) FROM concept_edges") != 2 {
		t.Fatal("cycle changed graph")
	}
	d := w.idea("D")
	results := make(chan error, 2)
	for _, p := range [][2]int64{{a, d}, {d, a}} {
		go func() { results <- w.SetConceptEdge(w.ctx, p[0], p[1], Prerequisite, 1) }()
	}
	x, y := <-results, <-results
	if !(x == nil && errors.Is(y, ErrPrerequisiteCycle) || y == nil && errors.Is(x, ErrPrerequisiteCycle)) {
		t.Fatal(x, y)
	}
	for _, x := range []float64{-.1, 1.1} {
		if w.SetConceptEdge(w.ctx, a, b, Prerequisite, x) == nil {
			t.Fatal("accepted confidence", x)
		}
	}
}
func TestTopologyWeightsMaximaBoundsAndSessionBurial(t *testing.T) {
	w := topologyFixture(t)
	a, b, c := w.idea("A"), w.idea("B"), w.idea("C")
	targets := map[int64]float64{}
	for _, p := range []struct {
		concept int64
		weight  float64
	}{{a, .2 * .8}, {b, .2 * .9}, {c, .06 * .9 * .8}} {
		targets[w.card(p.concept, 20)] = p.weight
		w.card(p.concept, 20) // equal directly due, later ID
	}
	peer := w.card(w.concept, 20)
	targets[peer] = .50
	unseen := w.card(w.concept, 0)
	_, err := w.GroupVariants(w.ctx, w.concept, w.source, peer, unseen)
	w.check(err)
	w.edge(a, w.concept, .8)
	w.edge(b, w.concept, .9)
	w.edge(c, a, .5)
	w.edge(c, b, .8)
	w.edge(c, w.concept, .01) // weaker direct path
	sibling := w.idea("Sibling")
	w.card(sibling, 20)
	w.check(w.SetConceptEdge(w.ctx, sibling, w.concept, RelatedSibling, 1))
	sid, err := w.StartSession(w.ctx, []int64{w.source, peer, unseen}, w.now)
	w.check(err)
	r := Review{ID: 800, ItemID: w.source, SessionID: sid, Verdict: srs.Right}
	id := w.review(r, 11.2) // prior stability 1.2, gain 10
	w.review(r, 999)        // lost response
	if w.number("SELECT count(*) FROM implicit_credits WHERE source_review_id=?", id) != 4 {
		t.Fatal("overlap, sibling or ineligible peer credited")
	}
	for target, weight := range targets {
		var d, s float64
		var at int64
		w.check(w.db.QueryRow("SELECT applied_delta, stability,source_at FROM implicit_credits WHERE source_review_id=? AND target_item_id=?", id, target).Scan(&d, &s, &at))
		if math.Abs(d-10*weight) > 1e-8 || math.Abs(s-(20+d)) > 1e-8 || at != ts(w.now) {
			t.Fatal(target, d, s, at)
		}
	}
	sess, err := w.ActiveSession(w.ctx)
	w.check(err)
	if sess.Current() != nil || len(sess.Entries) != 1 {
		t.Fatal("buried peer still queued")
	}
	if w.number("SELECT reps FROM items WHERE id=?", unseen) != 0 || w.number("SELECT count(*) FROM first_presentations WHERE item_id=?", unseen) != 0 {
		t.Fatal("unseen peer introduced")
	}
	w.check(w.EndSession(w.ctx, sid, w.now))
	w.now = w.now.AddDate(0, 0, 45)
	// Credit after the bound arrives cannot postpone verification.
	for _, next := range []float64{110, 200} {
		w.review(Review{ItemID: w.source, Verdict: srs.Right}, next)
	}
	var s, d float64
	var at, due, deadline int64
	w.check(w.db.QueryRow("SELECT stability,direct_stability,direct_reviewed_at,due_at,verification_deadline FROM items WHERE id=?", peer).Scan(&s, &d, &at, &due, &deadline))
	if s != 30 || d != 20 || due != deadline || due != at+30*86400 || due >= ts(w.now) {
		t.Fatal("cap drift", s, d, at, due, deadline)
	}
	if w.number("SELECT count(*) FROM reviews WHERE item_id=?", peer) != 1 {
		t.Fatal("implicit review entered history")
	}
	_, err = w.StartSession(w.ctx, []int64{unseen}, w.now)
	w.check(err)
	sess, err = w.ActiveSession(w.ctx)
	w.check(err)
	if sess.Current() == nil || sess.Current().Item.ID != peer {
		t.Fatal("verification deadline ignored")
	}
}
func TestTopologyZeroCreditAndHeldTargets(t *testing.T) {
	w := topologyFixture(t)
	peer := w.card(w.concept, 10)
	_, err := w.GroupVariants(w.ctx, w.concept, w.source, peer)
	w.check(err)
	for _, r := range []Review{{Verdict: srs.Missed}, {Verdict: srs.Close}, {Verdict: srs.Right, Practice: true}, {Verdict: srs.Right, Reveal: true}} {
		r.ItemID = w.source
		w.review(r, 20)
	}
	_, err = w.AcceptBridges(w.ctx, peer, "hold", twoBridges, w.now)
	w.check(err)
	w.review(Review{ItemID: w.source, Verdict: srs.Right}, 40)
	if w.number("SELECT count(*) FROM implicit_credits") != 0 {
		t.Fatal("ineligible event or held target got credit")
	}
	sid, err := w.StartSession(w.ctx, []int64{w.source, peer}, w.now)
	w.check(err)
	w.review(Review{ItemID: w.source, SessionID: sid, Verdict: srs.Right}, 40)
	if w.number("SELECT count(*) FROM session_variant_burials WHERE session_id=?", sid) != 1 {
		t.Fatal("zero gain failed to bury group")
	}
}
func scaleTopology(t testing.TB, size int) topologyWorld {
	w := topologyFixture(t)
	// Every concept is a vertex, with all but the second-hop leaves feeding one hub.
	_, err := w.db.Exec(`WITH RECURSIVE n(i) AS (VALUES(2) UNION ALL SELECT i+1 FROM n WHERE i<?1)
 INSERT INTO ideas(id,user_id,title,created_at) SELECT i,?2,'concept',1 FROM n`, size, w.uid)
	w.check(err)
	_, err = w.db.Exec(`INSERT INTO concept_edges(user_id,from_concept_id,to_concept_id,relation,confidence)
 SELECT user_id,id,CASE WHEN id BETWEEN 10 AND 73 THEN 2+(id-10)/8 ELSE 1 END,'prerequisite',1 FROM ideas WHERE id>1`)
	w.check(err)
	groupItems := []int64{w.source}
	for range 10 {
		groupItems = append(groupItems, w.card(w.concept, 100))
	}
	_, err = w.GroupVariants(w.ctx, w.concept, groupItems...)
	w.check(err)
	for i := 2; i <= 74; i++ {
		w.card(int64(i), 100)
	}

	// Fill the target-selection indexes with unseen peers and proven distractors.
	// The earliest directly due card and the top eight variants remain unchanged.
	_, err = w.db.Exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?1)
 INSERT INTO items(user_id,idea_id,variant_group_id,prompt,answer,created_at,due_at,direct_due_at,direct_verdict)
 SELECT ?2,CASE i%2 WHEN 0 THEN 1 ELSE 2 END,CASE i%2 WHEN 0 THEN 1 END,'q','a',1,2200000000,2200000000,
 CASE i%2 WHEN 0 THEN '' ELSE 'right' END FROM n`, size/10, w.uid)
	w.check(err)
	return w
}

func BenchmarkTopologyPropagation(b *testing.B) {
	for _, size := range []int{100_000, 1_000_000} {
		b.Run(fmt.Sprint(size), func(b *testing.B) {
			w := scaleTopology(b, size)
			var i int
			for b.Loop() {
				w.review(Review{ItemID: w.source, Verdict: srs.Right}, float64(i+3))
				i++
			}
		})
	}
}

func TestTopologyCreditKeepsSnoozeAndJournalsUnchangedDates(t *testing.T) {
	w := topologyFixture(t)
	peer := w.card(w.concept, 10)
	snooze := ts(w.now.AddDate(0, 0, 14))
	_, err := w.db.Exec("UPDATE items SET snoozed_until=?,due_at=?,verification_deadline=? WHERE id=?", snooze, snooze, snooze+86400, peer)
	w.check(err)
	_, err = w.db.Exec(`CREATE TABLE dates_written(item INTEGER);
CREATE TRIGGER count_dates AFTER UPDATE OF due_at,verification_deadline ON items
BEGIN INSERT INTO dates_written VALUES(NEW.id); END`)
	w.check(err)
	for i, tc := range []struct{ due, deadline, writes int64 }{
		{snooze - 86400, snooze + 86400, 0},  // credit is earlier than the snooze
		{snooze - 86400, snooze + 172800, 1}, // only the deadline changes
		{snooze + 86400, snooze + 172800, 2}, // review moves past the snooze
	} {
		id := w.review(Review{ItemID: w.source, Verdict: srs.Right}, float64(i+2))
		e := ImplicitCredit{ConceptID: w.concept, ItemID: peer, Relation: "same_concept_variant",
			Delta: 1, Stability: float64(11 + i), DueAt: tc.due, Deadline: tc.deadline}
		w.check(w.tx(w.ctx, func(tx *sql.Tx) error {
			return w.applyCredits(w.ctx, tx, Review{ID: id, At: w.now}, []ImplicitCredit{e})
		}))
		if w.number("SELECT count(*) FROM dates_written WHERE item=?", peer) != tc.writes ||
			w.number("SELECT count(*) FROM items WHERE id=? AND stability=? AND due_at=? AND verification_deadline=?", peer, e.Stability, max(tc.due, snooze), tc.deadline) != 1 ||
			w.number("SELECT count(*) FROM implicit_credits WHERE source_review_id=? AND target_item_id=? AND due_at=? AND verification_deadline=?", id, peer, tc.due, tc.deadline) != 1 {
			t.Fatalf("wrong applied or journaled dates after step %d", i+1)
		}
	}
}

func TestTopologyScaleIndexedPropagation(t *testing.T) {
	for _, size := range []int{100_000, 1_000_000} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			w := scaleTopology(t, size)
			plan := strings.Join(explainStudy(t, w.db, perfQuery{"targets", targetsSQL, []any{w.uid, w.concept, 1, w.source}}), "\n")
			for _, index := range []string{"incoming_prerequisites", "proven_variants", "proven_foundations"} {
				if !strings.Contains(plan, index) {
					t.Fatal(plan)
				}
			}
			var times, commits []time.Duration
			for i := 0; i < 31; i++ {
				var id int64
				r := Review{ItemID: w.source, At: w.now, Verdict: srs.Right}
				next := srs.State{Stability: float64(i + 3), Difficulty: 5, Reps: i + 2, Last: w.now, Due: w.now.AddDate(0, 0, i+3)}
				start := time.Now()
				err := w.tx(w.ctx, func(tx *sql.Tx) error {
					local := time.Now()
					var err error
					id, err = w.writeReview(w.ctx, tx, r, next, nil)
					times = append(times, time.Since(local))
					return err
				})
				commits = append(commits, time.Since(start))
				w.check(err)
				if n := w.number("SELECT count(*) FROM implicit_credits WHERE source_review_id=?", id); n != 80 {
					t.Fatalf("got %d effects, want 8 variants + 72 foundations", n)
				}
			}
			sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
			sort.Slice(commits, func(i, j int) bool { return commits[i] < commits[j] })
			median := times[len(times)/2]
			t.Logf("%d concepts, 80 effects, local median %.3f ms, p95 %.3f ms, max %.3f ms; with commit median %.3f ms (31 samples)", size, float64(median)/1e6, float64(times[29])/1e6, float64(times[30])/1e6, float64(commits[15])/1e6)
			if median >= 5*time.Millisecond {
				t.Errorf("median %v exceeds local propagation budget", median)
			}
		})
	}
}

func TestTopologyHistoricalReplayAfterGraphEdits(t *testing.T) {
	w := topologyFixture(t)
	peer := w.card(w.concept, 10)
	_, err := w.GroupVariants(w.ctx, w.concept, w.source, peer)
	w.check(err)
	foundation := w.idea("Foundation")
	w.card(foundation, 20)
	w.edge(foundation, w.concept, .6)
	session, err := w.StartSession(w.ctx, []int64{w.source, peer}, w.now)
	w.check(err)
	cursor := w.number("SELECT max(sequence) FROM review_commits")
	snapshot, err := w.s.Snapshot(w.ctx, t.TempDir(), w.now)
	w.check(err)
	w.review(Review{ID: 40, SessionID: session, ItemID: w.source, Verdict: srs.Right}, 12)
	w.review(Review{ID: 20, ItemID: w.source, Verdict: srs.Right}, 15) // ID order differs from commit order
	copy, err := Open(snapshot)
	w.check(err)
	defer copy.Close()
	restored := copy.For(w.uid)
	_, err = copy.db.Exec("DELETE FROM concept_edges")
	w.check(err)
	for _, want := range []int64{40, 20} {
		event, err := w.NextReviewEvent(w.ctx, cursor)
		w.check(err)
		if event.Review.ID != want {
			t.Fatal("commit order", event)
		}
		cursor = event.Sequence
		for range 2 {
			_, err := restored.ReplayReview(w.ctx, event)
			w.check(err)
		}
	}
	got, err := restored.Export(w.ctx, w.now)
	w.check(err)
	want, err := w.Export(w.ctx, w.now)
	w.check(err)
	for _, table := range []string{"reviews", "implicit_credits", "items", "session_items", "session_variant_burials", "study_sessions", "direct_transitions"} {
		if !reflect.DeepEqual(got.Tables[table], want.Tables[table]) {
			t.Errorf("%s replay mismatch", table)
		}
	}
}

func TestTopologyLosslessConsolidationAndCycleRollback(t *testing.T) {
	w := topologyFixture(t)
	dst := w.idea("NATO Phonetic Alphabet")
	var parts []int64
	for _, title := range []string{"Letters A–I", "Letters J–R", "Letters S–Z"} {
		id, err := w.CreateIdea(w.ctx, dst, title, "", "", w.now)
		w.check(err)
		parts = append(parts, id)
	}
	first, alt := w.card(parts[0], 10), w.card(parts[0], 10)
	_, err := w.GroupVariants(w.ctx, parts[0], first, alt)
	w.check(err)
	w.review(Review{ItemID: first, Verdict: srs.Right}, 12)
	removed := w.card(parts[1], 20)
	w.check(w.RemoveItem(w.ctx, removed, w.now))
	held := w.card(parts[2], 20)
	_, err = w.AcceptBridges(w.ctx, held, "bridge", twoBridges, w.now)
	w.check(err)
	w.edge(parts[0], parts[1], 1)
	w.edge(parts[0], w.concept, .6)
	w.edge(parts[1], w.concept, .9)
	w.edge(w.concept, parts[2], 1)
	export := func() Export { e, err := w.Export(w.ctx, w.now); w.check(err); return e }
	before := export()
	if !errors.Is(w.ConsolidateSections(w.ctx, dst, parts, w.now), ErrPrerequisiteCycle) {
		t.Fatal("merge accepted cycle")
	}
	if !reflect.DeepEqual(before, export()) {
		t.Fatal("failed merge mutated learner data")
	}
	_, err = w.db.Exec("DELETE FROM concept_edges WHERE from_concept_id=? AND to_concept_id=?", w.concept, parts[2])
	w.check(err)
	w.check(w.ConsolidateSections(w.ctx, dst, parts, w.now))
	after := export()
	for _, table := range []string{"items", "reviews", "implicit_credits", "direct_transitions", "item_bridges"} {
		if table == "items" {
			for _, row := range before.Tables[table] {
				for _, part := range parts {
					if row["idea_id"] == part {
						row["idea_id"] = dst
						break
					}
				}
			}
		}
		if !reflect.DeepEqual(before.Tables[table], after.Tables[table]) {
			t.Fatal("consolidation changed", table)
		}
	}
	var confidence float64
	w.check(w.db.QueryRow("SELECT confidence FROM concept_edges WHERE from_concept_id=? AND to_concept_id=?", dst, w.concept).Scan(&confidence))
	if confidence != .9 || w.number("SELECT count(*) FROM concept_edges") != 1 || w.number("SELECT count(*) FROM pragma_foreign_key_check") != 0 {
		t.Fatal("edge collapse or referential integrity")
	}
}

func TestTopologyMigrationPreservesLegacyHistoryAndSchedules(t *testing.T) {
	path := t.TempDir() + "/old.db"
	db, err := sql.Open("sqlite", dsn(path, true))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(schema + `; PRAGMA user_version=1;
 INSERT INTO users(email,auth_subject,created_at) VALUES('u@local','u',1);
 INSERT INTO ideas(user_id,title,created_at) VALUES(1,'old idea',1);
 INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,last_review,stability,difficulty,reps) VALUES(1,1,'question','answer',1,86410,10,2,5,1);
 INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason,practice) VALUES(18,1,1,10,'answer','right','first',0),(19,1,1,11,'again','missed','practice',1);`)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		st, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		var ok bool
		err = st.db.QueryRow(`SELECT direct_reviewed_at=last_review AND direct_stability=stability AND direct_due_at=due_at AND
 last_review=10 AND direct_verdict='right' AND due_at=86410 AND reps=1 AND difficulty=5 AND stability=2 AND variant_group_id IS NULL FROM items`).Scan(&ok)
		if err != nil || !ok {
			t.Fatal("baseline", ok, err)
		}
		rows, err := st.For(1).History(context.Background(), 1)
		if err != nil || len(rows) != 2 || rows[0].ID != 19 || !rows[0].Practice || rows[1].ID != 18 || rows[1].Reason != "first" {
			t.Fatal(rows, err)
		}
		if err = st.Close(); err != nil {
			t.Fatal(err)
		}
	}
}
func TestTopologyEffectFailureRollsBackReviewScheduleAndBurial(t *testing.T) {
	w := topologyFixture(t)
	peer := w.card(w.concept, 10)
	_, err := w.GroupVariants(w.ctx, w.concept, w.source, peer)
	w.check(err)
	sid, err := w.StartSession(w.ctx, []int64{w.source, peer}, w.now)
	w.check(err)
	before, err := w.Export(w.ctx, w.now)
	w.check(err)
	_, err = w.db.Exec("CREATE TRIGGER fail_credit BEFORE INSERT ON implicit_credits BEGIN SELECT RAISE(ABORT,'disk fault'); END")
	w.check(err)
	_, err = w.RecordReview(w.ctx, Review{ItemID: w.source, SessionID: sid, At: w.now, Verdict: srs.Right}, srs.Next(srs.State{}, srs.Right, w.now), true)
	if err == nil {
		t.Fatal("fault ignored")
	}
	after, err := w.Export(w.ctx, w.now)
	w.check(err)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("partial transaction")
	}
}

func TestTopologyLearnerIsolation(t *testing.T) {
	w := topologyFixture(t)
	other, err := w.s.CreateUser(w.ctx, "other@example.com", "other", "UTC", w.now)
	w.check(err)
	theirs := w.s.For(other.ID)
	c, err := theirs.CreateIdea(w.ctx, 0, "private", "", "", w.now)
	w.check(err)
	card, err := theirs.AddItem(w.ctx, NewItem{IdeaID: c, Prompt: "private", Answer: "private"}, w.now)
	w.check(err)
	if err := w.SetConceptEdge(w.ctx, c, w.concept, Prerequisite, 1); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if _, err := w.GroupVariants(w.ctx, w.concept, w.source, card); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if w.number("SELECT count(*) FROM variant_groups") != 0 || w.number("SELECT count(*) FROM concept_edges") != 0 {
		t.Fatal("partially accepted cross-learner connection")
	}
}

func TestTopologyOrdersAdjacencyAndEligibleItemsBeforeLimiting(t *testing.T) {
	w := topologyFixture(t)
	var foundations, chosen []int64
	for i := range 10 {
		c := w.idea(fmt.Sprintf("foundation %d", i))
		w.card(c, 0)
		w.card(c, 20)
		missed := w.card(c, 5)
		w.review(Review{ItemID: missed, Verdict: srs.Missed}, 1)
		chosen = append(chosen, w.card(c, 10))
		foundations = append(foundations, c)
	}
	for i, c := range foundations {
		confidence := .8
		if i == 0 {
			confidence = .1
		}
		if i == 9 {
			confidence = 1
		}
		w.edge(c, w.concept, confidence)
	}
	id := w.review(Review{ItemID: w.source, Verdict: srs.Right}, 3)
	for i, target := range chosen {
		got := w.number("SELECT count(*) FROM implicit_credits WHERE source_review_id=? AND target_item_id=?", id, target)
		if (got == 1) != (i != 0 && i != 8) {
			t.Fatalf("foundation %d received %d credits", i, got)
		}
	}
}
func TestTopologyResumeAtVerificationDeadline(t *testing.T) {
	w := topologyFixture(t)
	peer := w.card(w.concept, 4)
	group, err := w.GroupVariants(w.ctx, w.concept, w.source, peer)
	w.check(err)
	w.review(Review{ItemID: w.source, Verdict: srs.Right}, 6)
	sid, err := w.StartSession(w.ctx, []int64{w.source, peer}, w.now)
	w.check(err)
	later := w.now.AddDate(0, 0, 6)
	changed, err := w.PromoteVerification(w.ctx, sid, w.source, group, later)
	w.check(err)
	if !changed {
		t.Fatal("waiting queue did not promote peer")
	}
	queue, err := w.ActiveSession(w.ctx)
	w.check(err)
	if queue.Current().Item.ID != peer || queue.Entries[1].Item.ID != w.source {
		t.Fatal("queued variant lost")
	}
	w.now = later
	w.review(Review{ItemID: peer, SessionID: sid, Verdict: srs.Right}, 8)
	w.check(w.EndSession(w.ctx, sid, later))
	if w.number("SELECT count(*) FROM session_variant_burials") != 0 {
		t.Fatal("ended session retained burial")
	}
}
func TestTopologyAgentReplayRestoresSessionEligibility(t *testing.T) {
	w := topologyFixture(t)
	fresh := w.card(w.concept, 0)
	_, err := w.StartSession(w.ctx, []int64{fresh}, w.now)
	w.check(err)
	cursor := w.number("SELECT max(sequence) FROM review_commits")
	snapshot, err := w.s.Snapshot(w.ctx, t.TempDir(), w.now)
	w.check(err)
	_, _, err = w.RecordAgentReviews(w.ctx, AgentStudy{Now: w.now, DueBefore: w.now.AddDate(0, 0, 1), Day: "2026-11-24", DailyNew: 10, WorkingCap: 10},
		[]AgentReview{{ItemID: fresh, Verdict: srs.Right}}, func(item Item, in AgentReview, at time.Time) (Review, srs.State, error) {
			return Review{ItemID: item.ID, At: at, Verdict: in.Verdict, Judge: "agent"}, srs.Next(item.Sched, in.Verdict, at), nil
		})
	w.check(err)
	event, err := w.NextReviewEvent(w.ctx, cursor)
	w.check(err)
	copy, err := Open(snapshot)
	w.check(err)
	defer copy.Close()
	restored := copy.For(w.uid)
	_, err = restored.ReplayReview(w.ctx, event)
	w.check(err)
	a, err := restored.Export(w.ctx, w.now)
	w.check(err)
	b, err := w.Export(w.ctx, w.now)
	w.check(err)
	for _, table := range []string{"reviews", "session_items", "items", "first_presentations", "review_commits"} {
		if !reflect.DeepEqual(a.Tables[table], b.Tables[table]) {
			t.Fatal(table)
		}
	}
}
