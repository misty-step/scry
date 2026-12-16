package web_test

import (
	"net/http"
	"testing"
)

func TestStory_DAILY_3_ReminderTimingIsOptInAndPrivate(t *testing.T) {
	w := newWorld(t)
	a, b := w.browser(), w.browser()
	a.signUpNoCard("timing@example.com")
	b.signUpNoCard("another@example.com")
	const schedule = "/settings/reminders/schedule"
	has(t, a.mustGet("/settings"), `value="daily" selected`, "When reviews are due")
	if code, _ := a.post(schedule, "time", "17:20", "timezone", "America/New_York", "threshold", "3"); code != http.StatusOK {
		t.Fatalf("save daily time: %d", code)
	}
	if code, _ := a.post(schedule, "mode", "auto", "time", "08:00", "timezone", "UTC", "threshold", "1"); code != http.StatusUnprocessableEntity {
		t.Fatalf("invalid mode accepted: %d", code)
	}
	if code, _ := a.post(schedule, "mode", "due", "timezone", "Local", "threshold", "1"); code != http.StatusUnprocessableEntity {
		t.Fatalf("unknown local zone accepted: %d", code)
	}
	code, body := a.post(schedule, "mode", "due", "timezone", "America/Los_Angeles", "threshold", "2")
	if code != http.StatusOK {
		t.Fatalf("save due-based timing: %d", code)
	}
	has(t, body, "Reminder schedule saved.", `value="due" selected`, `value="17:20"`, "8 am to 9 pm", "24 hours", `value="America/Los_Angeles"`)
	hasNot(t, body, `aria-describedby="reminders-help reminders-state" checked`)
	has(t, b.mustGet("/settings"), `value="daily" selected`, `value="09:00"`)
	code, body = a.post(schedule, "mode", "daily", "time", "17:20", "timezone", "America/New_York", "threshold", "3")
	if code != http.StatusOK {
		t.Fatalf("switch back to daily: %d", code)
	}
	has(t, body, `value="daily" selected`, `value="17:20"`)
}
