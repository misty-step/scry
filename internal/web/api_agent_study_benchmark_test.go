//go:build !race

package web_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"testing"
	"time"

	"scry/internal/store"
)

// Measure the production-shaped SQLite path without race instrumentation;
// the behavioral HTTP tests in api_agent_study_test.go also run under -race.
const perfEmail = "benchmark-batch@example.com"

func seedPerfFixture(tb testing.TB) (*world, *browser, string) {
	tb.Helper()
	tb.Setenv(store.DurableSQLiteEnv, "1")
	w := newWorld(tb)
	browser := w.browser()
	browser.signUp(perfEmail)
	lib, token := w.lib(perfEmail), w.token(perfEmail)
	user := w.user(perfEmail)
	now := w.now()
	for deck := range 12 {
		idea, err := lib.CreateIdea(ctx, 0, fmt.Sprintf("Recall deck %d", deck), "Seeded review and introduction cards", "agent", now)
		if err != nil {
			tb.Fatal(err)
		}
		tx, err := w.store.DB().BeginTx(ctx, nil)
		if err != nil {
			tb.Fatal(err)
		}
		for n := range 50 {
			due := now.Add(time.Duration(n-30) * time.Hour)
			args := []any{user.ID, idea, fmt.Sprintf("What principle explains the outcome of case %d.%d?", deck, n),
				"The magnitude depends on the change in the input and the sensitivity of the response.", now.AddDate(0, -2, 0).Unix(), due.Unix(),
				0, 0, 0, 0}
			if n%5 != 0 {
				args[6], args[7], args[8], args[9] = 14, 5, 4, due.AddDate(0, 0, -14).Unix()
			}
			res, err := tx.Exec(`INSERT INTO items (user_id, idea_id, prompt, answer, created_at, due_at, stability, difficulty, reps, last_review) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, args...)
			if err != nil {
				tb.Fatal(err)
			}
			if n%5 != 0 {
				id, _ := res.LastInsertId()
				for round := 3; round >= 0; round-- {
					if _, err := tx.Exec(`INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason)
						VALUES (?,?,?,'An answer from recall','right','Identifies the principle.')`, user.ID, id, due.AddDate(0, 0, -14-round*7).Unix()); err != nil {
						tb.Fatal(err)
					}
				}
			}
		}
		if err := tx.Commit(); err != nil {
			tb.Fatal(err)
		}
	}
	return w, browser, token
}

func timeAgentBatchGET(tb testing.TB, w *world, token string) time.Duration {
	tb.Helper()
	req, err := http.NewRequest(http.MethodGet, w.srv.URL+batchStudyPath+"?limit=10", nil)
	if err != nil {
		tb.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	start := time.Now()
	resp, err := w.srv.Client().Do(req)
	if err != nil {
		tb.Fatal(err)
	}
	raw, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	elapsed := time.Since(start)
	if err != nil || resp.StatusCode != 200 {
		tb.Fatalf("batch GET: %d %s %v", resp.StatusCode, raw, err)
	}
	var envelope struct {
		BatchSize int `json:"batch_size"`
		TotalDue  int `json:"total_due"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil || envelope.BatchSize != 10 || envelope.TotalDue < 200 {
		tb.Fatalf("unexpected benchmark response: %s %v", raw, err)
	}
	return elapsed
}

func TestAgentBatch_LatencyP95Under50ms(t *testing.T) {
	w, _, token := seedPerfFixture(t)
	for range 10 {
		timeAgentBatchGET(t, w, token)
	}
	samples := make([]time.Duration, 120)
	for i := range samples {
		samples[i] = timeAgentBatchGET(t, w, token)
	}
	slices.Sort(samples)
	p95 := samples[(95*len(samples)+99)/100-1]
	t.Logf("GET %s?limit=10: p95=%s across %d HTTP requests with 600 cards in durable SQLite", batchStudyPath, p95, len(samples))
	if p95 >= 50*time.Millisecond {
		t.Fatalf("batch fetch p95 = %s, want <50ms", p95)
	}
}

func BenchmarkAgentBatchDueHTTP600Cards(b *testing.B) {
	w, _, token := seedPerfFixture(b)
	for range 10 {
		timeAgentBatchGET(b, w, token)
	}
	samples := make([]time.Duration, 0, 1000)
	for b.Loop() {
		elapsed := timeAgentBatchGET(b, w, token)
		if len(samples) < cap(samples) {
			samples = append(samples, elapsed)
		}
	}
	slices.Sort(samples)
	b.ReportMetric(float64(samples[(95*len(samples)+99)/100-1])/float64(time.Millisecond), "p95-ms")
}
