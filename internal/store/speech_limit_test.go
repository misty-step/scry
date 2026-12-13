package store

import (
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestVOICE1SpeechLimitUpgradeAndRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "existing.db")
	f := newBillingFixture(t, path)
	now := time.Now().UTC()
	start, next := MonthBounds(now)
	// Recreate the pre-voice schema, including calls on either side of
	// this month's boundary. Keep the original billing and usage rows.
	if _, err := f.s.DB().Exec("DROP TABLE speech_months"); err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{start.Add(-time.Second), start} {
		if err := f.us.Spend(f.ctx, Usage{Kind: "speech", Seconds: 30.5, CostMicros: 1525}, at); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AdmitSpeech(f.ctx, now, 29500*time.Millisecond, time.Minute); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if !errors.Is(s.AdmitSpeech(f.ctx, next.Add(-time.Nanosecond), time.Nanosecond, time.Minute), ErrSpeechLimit) {
		t.Fatal("lost this month's admitted time on restart")
	}
	if err := s.AdmitSpeech(f.ctx, next.In(time.FixedZone("West", -8*3600)), time.Minute, time.Minute); err != nil {
		t.Fatalf("monthly limit did not roll over at UTC midnight: %v", err)
	}
	var months, rows, cost int64
	if err := s.DB().QueryRow("SELECT (SELECT COUNT(*) FROM speech_months), COUNT(*), SUM(cost_micros) FROM usage").Scan(&months, &rows, &cost); err != nil {
		t.Fatal(err)
	}
	if months != 2 || rows != 2 || cost != 3050 || slices.Contains(UserTables(), "speech_months") {
		t.Fatalf("monthly counters %d usage rows %d cost %d", months, rows, cost)
	}
}
