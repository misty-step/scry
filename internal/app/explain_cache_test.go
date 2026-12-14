package app_test

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/store"
)

type gatedExplainer struct {
	calls   atomic.Int32
	entered chan struct{}
	resume  chan struct{}
}

func (*gatedExplainer) Name() string { return "test" }

func (g *gatedExplainer) Explain(ctx context.Context, in ai.ExplainInput) (string, ai.Usage, error) {
	if g.calls.Add(1) == 1 {
		close(g.entered)
	}
	select {
	case <-g.resume:
		return "It holds because both answers name the same concept.", ai.Usage{Model: "test", InputTokens: 3, OutputTokens: 3}, nil
	case <-ctx.Done():
		return "", ai.Usage{}, ctx.Err()
	}
}

func TestRev2_WhyCoalescesAndSurvivesSQLiteReopen(t *testing.T) {
	db := filepath.Join(t.TempDir(), "why.db")
	w := newStudyWorld(t, db)
	t.Cleanup(func() { _ = w.st.Close() })
	id := w.addItems(t, false)[0]
	if _, err := w.app.Study(w.ctx, w.user); err != nil {
		t.Fatal(err)
	}
	r, err := w.app.Answer(w.ctx, w.user, id, "answer", "typed")
	if err != nil {
		t.Fatal(err)
	}
	before, err := w.us.Subscription(w.ctx)
	if err != nil {
		t.Fatal(err)
	}
	g := &gatedExplainer{entered: make(chan struct{}), resume: make(chan struct{})}
	w.app.Explainer = g
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			out, err := w.app.Explain(w.ctx, w.user, r.ID)
			if err != nil || out.Fallback || out.Text != "It holds because both answers name the same concept." {
				t.Errorf("Why: %+v %v", out, err)
			}
		})
	}
	<-g.entered
	close(g.resume)
	wg.Wait()
	charged, err := w.us.Subscription(w.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if g.calls.Load() != 1 || charged.UsedMicros <= before.UsedMicros {
		t.Fatalf("%d model calls, used %d → %d", g.calls.Load(), before.UsedMicros, charged.UsedMicros)
	}
	if err := w.st.Close(); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(db)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	restarted := &app.App{Store: st, Now: w.now, Cfg: w.app.Cfg, Log: w.app.Log}
	text, err := restarted.Explain(w.ctx, w.user, r.ID)
	if err != nil || text.Fallback || text.Text == "" {
		t.Fatalf("cache after reopening SQLite: %+v %v", text, err)
	}
	after, err := st.For(w.user.ID).Subscription(w.ctx)
	if err != nil || after.UsedMicros != charged.UsedMicros {
		t.Fatalf("cache hit charged again: %+v %v", after, err)
	}
	other, err := st.CreateUser(w.ctx, "other@example.com", "other", "UTC", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := restarted.Explain(w.ctx, other, r.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("cross-learner cache access: %v", err)
	}
}

func TestPR540_LeaderDisconnectDoesNotAbortSharedExplanationAndRestoreKeepsIt(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "scry.db"))
	defer w.st.Close()
	id := w.addItems(t, false)[0]
	if _, err := w.app.Study(w.ctx, w.user); err != nil {
		t.Fatal(err)
	}
	r, err := w.app.Answer(w.ctx, w.user, id, "answer", "typed")
	if err != nil {
		t.Fatal(err)
	}
	g := &gatedExplainer{entered: make(chan struct{}), resume: make(chan struct{})}
	w.app.Explainer = g
	leader, cancel := context.WithCancel(w.ctx)
	defer cancel()
	left := make(chan error, 1)
	go func() {
		_, err := w.app.Explain(leader, w.user, r.ID)
		left <- err
	}()
	<-g.entered
	cancel()
	select {
	case err := <-left:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("leader: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("leader waited for model work after disconnect")
	}
	var result app.Explanation
	var resultErr error
	var follower sync.WaitGroup
	follower.Go(func() { result, resultErr = w.app.Explain(w.ctx, w.user, r.ID) })
	close(g.resume)
	follower.Wait()
	if resultErr != nil || result.Fallback || result.Text == "" || g.calls.Load() != 1 {
		t.Fatalf("follower: %v %+v, model calls: %d", resultErr, result, g.calls.Load())
	}
	snapshot, err := w.st.Snapshot(w.ctx, t.TempDir(), w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.DB().Exec("DELETE FROM review_explanations"); err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.RestoreUser(w.ctx, snapshot, w.user.Email); err != nil {
		t.Fatal(err)
	}
	got, err := w.us.Explanation(w.ctx, r.ID)
	if err != nil || got != result.Text {
		t.Fatalf("restored explanation: %q %v", got, err)
	}
	export, err := w.us.Export(w.ctx, w.now())
	if err != nil || len(export.Tables["review_explanations"]) != 1 || export.Tables["review_explanations"][0]["body"] != got {
		t.Fatalf("missing explanation in export: %v", err)
	}
}

func TestRev2_OldExplanationsNeverChargeForRepair(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "old.db"))
	defer w.st.Close()
	id := w.addItems(t, false)[0]
	if _, err := w.app.Study(w.ctx, w.user); err != nil {
		t.Fatal(err)
	}
	r, err := w.app.Answer(w.ctx, w.user, id, "the first", "typed")
	if err != nil {
		t.Fatal(err)
	}
	ex := &ai.FakeExplainer{}
	w.app.Explainer = ex
	before, err := w.us.Subscription(w.ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ body, want string }{
		{"Only the direction was missing. Rebuild: Velocity also has…", "Only the direction was missing."},
		{"The important distinction is…", r.GradedExpected},
		{"What differed: the answers differ. Rebuild: The key.", r.GradedExpected},
	} {
		if _, err := w.st.DB().Exec(`INSERT OR REPLACE INTO review_explanations(user_id,review_id,body,prompt_version) VALUES(?,?,?,1)`, w.user.ID, r.ID, tc.body); err != nil {
			t.Fatal(err)
		}
		got, err := w.app.Explain(w.ctx, w.user, r.ID)
		if err != nil || got.Text != tc.want || got.Fallback {
			t.Fatalf("repair: %+v %v", got, err)
		}
	}
	after, err := w.us.Subscription(w.ctx)
	if err != nil || ex.Calls() != 0 || before.UsedMicros != after.UsedMicros {
		t.Fatalf("legacy cache charged twice: %v, %d calls", err, ex.Calls())
	}
}
