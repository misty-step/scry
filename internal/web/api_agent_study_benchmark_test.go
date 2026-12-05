//go:build !race

package web_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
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

func BenchmarkAgentVoiceFetchHTTP600Cards(b *testing.B) {
	w, _, token := seedPerfFixture(b)
	path := batchStudyPath + "?limit=5"
	measure := func() time.Duration {
		raw, elapsed := measureVoiceHTTP(b, w, token, http.MethodGet, path, "")
		verifyVoiceBenchmarkPage(b, raw)
		return elapsed
	}
	for range 10 {
		measure()
	}
	var samples []time.Duration
	for b.Loop() {
		samples = append(samples, measure())
	}
	reportVoiceLatency(b, samples)
}

func BenchmarkAgentVoicePiggybackCommitHTTP600Cards(b *testing.B) {
	w, _, token := seedPerfFixture(b)
	// Pick the first two scheduled cards from the existing 600-card fixture.
	raw, _ := measureVoiceHTTP(b, w, token, http.MethodGet, batchStudyPath+"?limit=5", "")
	page := verifyVoiceBenchmarkPage(b, raw)
	lib := w.lib(perfEmail)
	first, err := lib.Item(ctx, page.Cards[0].ID)
	if err != nil {
		b.Fatal(err)
	}
	second, err := lib.Item(ctx, page.Cards[1].ID)
	if err != nil {
		b.Fatal(err)
	}
	body := fmt.Sprintf(`{"reviews":[{"card_id":%d,"rating":3,"client_review_id":"attempt-1","notes":"Identifies the principle."},{"card_id":%d,"rating":3,"client_review_id":"attempt-2","notes":"Explains the outcome."}],"prefetch_next":true,"exclude_card_ids":[%d,%d,%d]}`,
		first.ID, second.ID, page.Cards[2].ID, page.Cards[3].ID, page.Cards[4].ID)
	reset := func() {
		tx, err := w.store.DB().BeginTx(ctx, nil)
		if err != nil {
			b.Fatal(err)
		}
		defer tx.Rollback()
		// Deleting these reviews cascades to the retry receipts. Every
		// measured request must perform real review writes and refill.
		if _, err := tx.Exec(`DELETE FROM reviews WHERE item_id IN (?,?) AND at = ?`, first.ID, second.ID, w.now().Unix()); err != nil {
			b.Fatal(err)
		}
		for _, item := range []store.Item{first, second} {
			state := item.Sched
			if _, err := tx.Exec(`UPDATE items SET due_at=?, stability=?, difficulty=?, reps=?, lapses=?, last_review=? WHERE id=?`,
				state.Due.Unix(), state.Stability, state.Difficulty, state.Reps, state.Lapses, state.Last.Unix(), item.ID); err != nil {
				b.Fatal(err)
			}
		}
		if err := tx.Commit(); err != nil {
			b.Fatal(err)
		}
	}
	measure := func() time.Duration {
		raw, elapsed := measureVoiceHTTP(b, w, token, http.MethodPost, batchReviewPath, body)
		var out struct {
			Reviews   []struct{ Replayed bool }
			NextBatch json.RawMessage `json:"next_batch"`
		}
		if err := json.Unmarshal(raw, &out); err != nil || len(out.Reviews) != 2 || out.Reviews[0].Replayed || out.Reviews[1].Replayed {
			b.Fatalf("expected two freshly committed reviews: %s (%v)", raw, err)
		}
		verifyVoiceBenchmarkPage(b, out.NextBatch)
		return elapsed
	}
	for range 10 {
		measure()
		reset()
	}
	var samples []time.Duration
	for b.Loop() {
		samples = append(samples, measure())
		b.StopTimer()
		reset()
		b.StartTimer()
	}
	reportVoiceLatency(b, samples)
}

type voiceBenchmarkPage struct {
	Cards []struct {
		ID    int64
		Voice struct {
			SpokenPrompt string `json:"spoken_prompt"`
		}
	}
	Prefetch struct{ Cursor string }
}

func verifyVoiceBenchmarkPage(b *testing.B, raw []byte) voiceBenchmarkPage {
	b.Helper()
	var page voiceBenchmarkPage
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Cards) != 5 || page.Cards[0].Voice.SpokenPrompt == "" || page.Prefetch.Cursor == "" {
		b.Fatalf("expected five voice-ready cards and a cursor: %s (%v)", raw, err)
	}
	return page
}

func measureVoiceHTTP(b *testing.B, w *world, token, method, path, body string) ([]byte, time.Duration) {
	b.Helper()
	req, err := http.NewRequest(method, w.srv.URL+path, strings.NewReader(body))
	if err != nil {
		b.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}
	start := time.Now()
	resp, err := w.srv.Client().Do(req)
	if err != nil {
		b.Fatal(err)
	}
	raw, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	elapsed := time.Since(start)
	if err != nil || resp.StatusCode != 200 {
		b.Fatalf("%s %s: %d %s %v", method, path, resp.StatusCode, raw, err)
	}
	return raw, elapsed
}

func reportVoiceLatency(b *testing.B, samples []time.Duration) {
	b.Helper()
	slices.Sort(samples)
	p50 := samples[(50*len(samples)+99)/100-1]
	p95 := samples[(95*len(samples)+99)/100-1]
	b.ReportMetric(float64(p50)/float64(time.Millisecond), "p50-ms")
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
	if len(samples) >= 100 && p95 >= 5*time.Millisecond {
		b.Fatalf("HTTP p95 = %s across %d requests, want <5ms", p95, len(samples))
	}
}
