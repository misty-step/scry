package main

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

func TestPredictShadowSnapshotReplay(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := t.TempDir()
	db, err := store.Open(filepath.Join(dir, "test.db"))
	check(err)
	defer db.Close()
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	user, err := db.CreateUser(ctx, "fixture@example.test", "fixture", "UTC", now)
	check(err)
	us := db.For(user.ID)
	concept := func(title string) int64 {
		id, err := us.CreateIdea(ctx, 0, title, "", "", now)
		check(err)
		return id
	}
	card := func(idea int64, prompt string) int64 {
		id, err := us.AddItem(ctx, store.NewItem{IdeaID: idea, Prompt: prompt, Answer: "fixture"}, now)
		check(err)
		return id
	}
	review := func(id int64, v srs.Verdict, practice, reveal bool) {
		now = now.Add(time.Hour)
		it, err := us.Item(ctx, id)
		check(err)
		next, err := srs.NextChecked(it.Sched, v, now)
		check(err)
		_, err = us.RecordReview(ctx, store.Review{At: now, ItemID: id, Verdict: v, Practice: practice, Reveal: reveal, Answer: "private answer"}, next, false)
		check(err)
	}
	nato := concept("NATO")
	a, b, c := card(nato, "A"), card(nato, "B"), card(nato, "C")
	alt := card(nato, "another A")
	_, err = us.GroupVariants(ctx, nato, a, alt)
	check(err)
	other := concept("Elsewhere")
	d := card(other, "D")
	review(a, srs.Right, false, false)
	review(alt, srs.Right, false, false)
	review(b, srs.Right, false, false)
	// A credit for A from its alternate phrasing must survive a later
	// regrouping. D must not gain peer evidence from the later merge.
	before, err := db.Snapshot(ctx, dir, now)
	check(err)
	check(us.MergeConcepts(ctx, nato, []int64{other}, now))
	now = now.Add(4 * 24 * time.Hour)
	review(c, srs.Right, true, false)
	review(c, srs.Close, false, false)
	review(d, srs.Missed, false, false)
	review(b, srs.Missed, false, true)
	review(a, srs.Missed, false, false)
	another, err := db.CreateUser(ctx, "other@example.test", "other", "UTC", now)
	check(err)
	otherStore := db.For(another.ID)
	own, err := otherStore.CreateIdea(ctx, 0, "Elsewhere", "", "", now)
	check(err)
	id, err := otherStore.AddItem(ctx, store.NewItem{IdeaID: own, Prompt: "private", Answer: "fixture"}, now)
	check(err)
	_, err = otherStore.RecordReview(ctx, store.Review{At: now, ItemID: id, Verdict: srs.Right}, srs.Next(srs.State{}, srs.Right, now), false)
	check(err)
	after, err := db.Snapshot(ctx, dir, now)
	check(err)
	original, err := os.ReadFile(after)
	check(err)
	var buf bytes.Buffer
	check(run(before, after, user.ID, &buf))
	var got report
	check(json.Unmarshal(buf.Bytes(), &got))
	if bytes.Contains(buf.Bytes(), []byte("private")) || bytes.Contains(buf.Bytes(), []byte("fixture")) {
		t.Fatal("private review data in report")
	}
	if got.First.Train != 3 || got.First.TrainPeers != 1 || got.First.All.N != 2 || got.First.Peers == nil || got.First.Peers.N != 1 || got.First.All.Correct != 0 || got.First.All.Baseline.Mean != .8 {
		t.Fatalf("wrong first attempts, variants or grouping: %s", buf.String())
	}
	if got.Seen.All.N != 1 || got.Seen.Credits == nil || got.Seen.Credits.N != 1 || got.Reveals != 1 || got.Seen.All.Recorded.Mean <= got.Seen.All.Baseline.Mean || got.Seen.All.Recorded.LogLoss <= got.Seen.All.Baseline.LogLoss {
		t.Fatalf("expected overconfidence from actual credit on a later miss: %s", buf.String())
	}
	t.Logf("held out %d first, %d seen. Credited miss log loss %.4f vs %.4f direct-only", got.First.All.N, got.Seen.All.N, got.Seen.All.Recorded.LogLoss, got.Seen.All.Baseline.LogLoss)
	final, err := os.ReadFile(after)
	check(err)
	if !bytes.Equal(original, final) {
		t.Fatal("evaluation changed snapshot")
	}
	for _, args := range [][2]string{{after, before}, {before, before}} {
		if err := run(args[0], args[1], user.ID, io.Discard); err == nil {
			t.Fatal("accepted missing holdout")
		}
	}
	if err := run(before, after, another.ID, io.Discard); err == nil {
		t.Fatal("mixed learner histories")
	}
	check(os.WriteFile(after+"-wal", nil, 0600))
	if err := run(before, after, user.ID, io.Discard); err == nil {
		t.Fatal("read a potentially live database as immutable")
	}
}

func TestPredictShadowDecayAndExclusions(t *testing.T) {
	now := time.Unix(86400, 0)
	prior := srs.Next(srs.State{}, srs.Right, now)
	r := recent{}.push(observation{target: 1, surprise: .5, state: prior})
	soon := r.feature(2, now.Add(time.Hour))
	later := r.feature(2, now.Add(30*24*time.Hour))
	if r.feature(1, now.Add(time.Hour)) != 0 || r.feature(2, now) != 0 || !(soon > later && later > 0) {
		t.Fatal("self or simultaneous evidence, or missing decay")
	}
	history := []event{
		{item: 1, at: 86400, reps: 1, verdict: srs.Right, stability: prior.Stability},
		{item: 2, at: 90000, reps: 7, verdict: srs.Right, stability: 8},
		{item: 1, at: 172800, reps: 2, verdict: srs.Close, stability: 5},
	}
	got, err := evaluate(history, 1, nil)
	if err != nil || got.MissingHistory != 1 || got.Seen.All.N != 1 || got.Seen.All.Correct != 0 || got.First.All.Baseline != nil || got.Seen.All.Sibling.Mean != got.Seen.All.Baseline.Mean {
		t.Fatal("unexpected missing-history or no-peer forecast", got, err)
	}
}

func TestPredictShadowForecastBeforeOutcome(t *testing.T) {
	groups := make(map[int64]membership)
	var history []event
	for i := int64(1); i <= 41; i++ {
		// Each pair is a distinct concept. Pair mates share outcomes in
		// training, while the holdout can contradict that pattern.
		v := srs.Right
		if (i-1)%4 >= 2 {
			v = srs.Missed
		}
		groups[i] = membership{concept: (i + 1) / 2, target: i}
		history = append(history, event{item: i, verdict: v, at: i * 86400, reps: 1, stability: 3})
	}
	groups[42] = membership{concept: 21, target: 42}
	predict := func(v srs.Verdict) cohort {
		got, err := evaluate(append(history, event{item: 42, at: 42 * 86400, verdict: v, reps: 1, stability: 5}), len(history), groups)
		if err != nil {
			t.Fatal(err)
		}
		return got.First
	}
	correct, miss := predict(srs.Right), predict(srs.Missed)
	if correct.Beta <= 0 || correct.Beta != miss.Beta || correct.All.Sibling.Mean != miss.All.Sibling.Mean || correct.All.Sibling.Mean <= correct.All.Baseline.Mean || miss.All.Sibling.LogLoss <= correct.All.Sibling.LogLoss {
		t.Fatal("same-concept prediction should change with earlier answers only")
	}
	t.Logf("synthetic positive association coefficient %.2f, held-out B after correct A %.3f vs %.3f prior", correct.Beta, correct.All.Sibling.Mean, correct.All.Baseline.Mean)
	for i := 1; i < len(history); i += 2 {
		if history[i].verdict == srs.Right {
			history[i].verdict = srs.Missed
		} else {
			history[i].verdict = srs.Right
		}
	}
	if interference := predict(srs.Right); interference.Beta >= 0 || interference.All.Sibling.Mean >= interference.All.Baseline.Mean {
		t.Fatal("failed to learn negative association")
	}
}

func TestPredictShadowCalibration(t *testing.T) {
	var s score
	s.add(.82, 1, 1)
	s.add(.88, 0, 2)
	s.add(.2, 0, 3)
	closeTo := func(got, want float64) {
		t.Helper()
		if math.Abs(got-want) > 1e-10 {
			t.Fatalf("%v want %v", got, want)
		}
	}
	closeTo(s.ECE, (.70+.20)/3)
	closeTo(s.Brier, (.18*.18+.88*.88+.2*.2)/3)
	closeTo(s.LogLoss, -math.Log(.82*.12*.8)/3)
	if math.IsInf(loss(1, 0), 0) || math.IsInf(loss(0, 1), 0) {
		t.Fatal("unbounded loss at extremes")
	}
}
