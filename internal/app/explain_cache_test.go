package app_test

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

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
