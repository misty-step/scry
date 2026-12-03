package web

import (
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

func TestREV1_ReviewLeadNeverStopsAtAbbreviationInitialOrDecimal(t *testing.T) {
	for _, lead := range []string{
		"Dr. Rivera compared the results.",
		"J. R. Lee found a change of 2.5 percent.",
		"The U.S. estimate was unchanged.",
		"Did Prof. D. Patel agree?",
	} {
		got, full := reviewLead(lead+" "+strings.Repeat("More detail follows. ", 10), 80)
		if got != lead || !full {
			t.Errorf("lead = %q (full: %v), want %q", got, full, lead)
		}
	}
	fallback, full := reviewLead("Dr. Rivera "+strings.Repeat("compared every result ", 20)+".", 60)
	if fallback != "" || !full {
		t.Errorf("nonfitting lead must link to the intact text, got %q", fallback)
	}
}

func TestSCHED2_ReviewStripSeparatesNowFromLastScoredReview(t *testing.T) {
	due := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	it := store.Item{Sched: srs.State{Last: due.Add(-24 * time.Hour), Due: due, Reps: 1}}
	counts := store.ReviewCounts{Total: 1, Practice: 1}
	for offset, expected := range map[time.Duration]string{
		-21*time.Hour - 30*time.Minute: "Next in 1 day", -21*time.Hour - 29*time.Minute: "Next in 21 hours",
		-6 * time.Hour: "Next in 6 hours", -12 * time.Minute: "Next in 12 minutes", 0: "Due now",
	} {
		s := telemetry(store.User{}, it, counts, nil, true, due.Add(offset))
		if s.NextShort != expected || s.IntervalShort != "1d interval" || s.NextISO != due.Format(time.RFC3339) {
			t.Errorf("at due %+v: %+v", offset, s)
		}
	}
	unknown := telemetry(store.User{}, store.Item{}, store.ReviewCounts{}, nil, false, due)
	if unknown.NextISO != "" || unknown.NextDate != "" || unknown.IntervalShort != "" || unknown.NextShort != "Next review unavailable" || unknown.NextRel != "next review unavailable" {
		t.Errorf("rendered invented schedule: %+v", unknown)
	}
}
