//go:build !race

package web_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestPerfBenchmarkServer exposes the real HTTP handler to the local driver.
// It is opt-in and listens only on loopback via httptest.
func TestPerfBenchmarkServer(t *testing.T) {
	dir := os.Getenv("SCRY_PERF_DIR")
	if dir == "" {
		t.Skip("run scripts/bench-perf.mjs to drive the benchmark")
	}
	w, b, token := seedPerfFixture(t)
	body := b.mustGet("/study")
	item, ok := b.current(body)
	if !ok {
		t.Fatal("fixture did not open a due card")
	}
	if _, ok := b.reviewed(b.answer(item, item.Answer)); !ok {
		t.Fatal("fixture did not enter Review")
	}
	user := w.user(perfEmail)
	sess, err := w.lib(perfEmail).ActiveSession(ctx)
	if err != nil || sess == nil {
		t.Fatalf("fixture session: %v", err)
	}
	state := struct {
		URL, Cookie, Token, DB      string
		User, Session, Item, Before int64
	}{
		w.srv.URL, b.cookie(), token, w.store.Path(),
		user.ID, sess.ID, item.ID, w.now().AddDate(0, 0, 1).Truncate(24 * time.Hour).Unix(),
	}
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, "server.json")
	if err := os.WriteFile(p+".tmp", raw, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(p+".tmp", p); err != nil {
		t.Fatal(err)
	}
	// The driver keeps stdin open for the duration of the benchmark.
	var stop [1]byte
	_, _ = os.Stdin.Read(stop[:])
}
