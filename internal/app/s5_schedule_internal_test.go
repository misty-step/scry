package app

import (
	"testing"
	"time"

	"scry/internal/store"
)

// S5 reminder schedule: the window opens at the selected local minute
// (09:00 by default) in the learner's stored time zone, falls back to UTC,
// lasts one local hour clipped to midnight, skips a day whose window daylight
// saving time removes, and a repeated hour or a short day still obeys the
// rolling 24-hour limit.
func TestS5_ReminderScheduleLocalHourUTCFallbackMidnightAndDaylightSaving(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	at := func(loc *time.Location, y int, m time.Month, d, h, min int) time.Time {
		return time.Date(y, m, d, h, min, 0, 0, loc)
	}
	nine := store.ReminderSettings{Minute: 9 * 60, Timezone: "America/New_York", Threshold: 1}

	// One local hour from the selected minute; quiet otherwise.
	for _, c := range []struct {
		when time.Time
		want bool
	}{
		{at(ny, 2026, 12, 7, 8, 59), false},
		{at(ny, 2026, 12, 7, 9, 0), true},
		{at(ny, 2026, 12, 7, 9, 59), true},
		{at(ny, 2026, 12, 7, 10, 0), false},
		{at(ny, 2026, 12, 7, 21, 0), false},
	} {
		if got := reminderWindow(c.when, nine); got != c.want {
			t.Errorf("09:00 New York at %s: got %t, want %t", c.when, got, c.want)
		}
	}

	// An unknown or empty stored zone falls back to UTC.
	for _, zone := range []string{"", "Not/AZone"} {
		s := store.ReminderSettings{Minute: 9 * 60, Timezone: zone, Threshold: 1}
		if !reminderWindow(at(time.UTC, 2026, 12, 7, 9, 30), s) || reminderWindow(at(ny, 2026, 12, 7, 9, 30), s) {
			t.Errorf("zone %q does not fall back to UTC", zone)
		}
	}

	// A late window is clipped to midnight rather than spilling into the next day.
	late := store.ReminderSettings{Minute: 23*60 + 30, Timezone: "America/New_York", Threshold: 1}
	if !reminderWindow(at(ny, 2026, 12, 7, 23, 59), late) {
		t.Error("23:59 should be inside a 23:30 window")
	}
	for _, m := range []int{0, 15, 29} {
		if reminderWindow(at(ny, 2026, 12, 8, 0, m), late) {
			t.Errorf("00:%02d is past midnight and must be quiet", m)
		}
	}

	// Spring forward on 2026-03-08: New York has no 02:00–02:59, so a 02:00
	// window never opens that day and the next day's does.
	gap := store.ReminderSettings{Minute: 2 * 60, Timezone: "America/New_York", Threshold: 1}
	for now := at(ny, 2026, 3, 8, 0, 0); now.Before(at(ny, 2026, 3, 9, 0, 0)); now = now.Add(time.Minute) {
		if reminderWindow(now, gap) {
			t.Fatalf("daylight saving removed the window but %s is open", now)
		}
	}
	if !reminderWindow(at(ny, 2026, 3, 9, 2, 0), gap) {
		t.Error("the window should reopen the day after the gap")
	}

	// Fall back on 2026-11-01: 01:00–01:59 happens twice. After an attempt
	// in the first 01:00 the repeated hour stays quiet.
	repeated := store.ReminderSettings{Minute: 60, Timezone: "America/New_York", Threshold: 1}
	first := time.Date(2026, 11, 1, 5, 0, 0, 0, time.UTC) // 01:00 EDT
	second := first.Add(time.Hour)                        // 01:00 EST
	if !reminderWindow(first, repeated) {
		t.Fatal("first 01:00 should be open")
	}
	if _, inside := reminderHour(second, repeated); !inside {
		t.Fatal("the repeated 01:00 is still inside the local hour")
	}
	repeated.AttemptedAt = first
	if reminderWindow(second, repeated) {
		t.Error("the repeated hour must not open a second batch")
	}
	repeated.AttemptedAt, repeated.SentAt = time.Time{}, first
	if reminderWindow(second, repeated) {
		t.Error("the repeated hour must not resend within 24 hours of a delivery")
	}

	// The 23-hour day of 2026-03-08: yesterday's 09:00 EST attempt is less
	// than 24 hours before any minute of today's 09:00 EDT window.
	short := nine
	short.AttemptedAt = at(ny, 2026, 3, 7, 9, 0)
	for now := at(ny, 2026, 3, 8, 9, 0); now.Before(at(ny, 2026, 3, 8, 10, 0)); now = now.Add(time.Minute) {
		if reminderWindow(now, short) {
			t.Fatalf("short day opened at %s, inside the rolling 24-hour limit", now)
		}
	}
	short.AttemptedAt, short.SentAt = time.Time{}, at(ny, 2026, 3, 7, 9, 0)
	if reminderWindow(at(ny, 2026, 3, 8, 9, 59), short) {
		t.Error("short day resent within 24 hours of a delivery")
	}
	if !reminderWindow(at(ny, 2026, 3, 9, 9, 0), short) {
		t.Error("the following day's window should open")
	}
}
