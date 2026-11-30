package app_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/store"
	"scry/internal/webpush"
)

type reminderSpy struct {
	messages []string
	gone     bool
}

func (*reminderSpy) PublicKey() string { return "fixture" }
func (s *reminderSpy) Send(_ context.Context, _ store.PushSubscription, b []byte) error {
	s.messages = append(s.messages, string(b))
	if s.gone {
		return webpush.ErrGone
	}
	return nil
}

func TestFB1_RemindersSendOnlyDueReviewCountsAndTearDownDisabledOrRevokedDevices(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "reminders.db"))
	defer w.st.Close()
	spy := &reminderSpy{}
	w.app.Push = spy
	ids := w.addItems(t, false, false, false)
	device := store.PushSubscription{Endpoint: "device-a", Auth: "test-device"}
	enable := func(sub store.PushSubscription) {
		t.Helper()
		if err := w.app.EnablePush(w.ctx, w.user.ID, sub); err != nil {
			t.Fatal(err)
		}
	}
	db := w.st.DB()
	schedule := func(index int, when time.Time) {
		t.Helper()
		if _, err := db.Exec("UPDATE items SET reps=1,due_at=? WHERE id=?", when.Unix(), ids[index]); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want int) {
		t.Helper()
		if err := w.app.RunReminders(w.ctx); err != nil {
			t.Fatal(err)
		}
		if got := len(spy.messages); got != want {
			t.Fatalf("sent %d, want %d", got, want)
		}
	}
	schedule(0, w.now().Add(time.Minute))
	schedule(1, w.now().Add(time.Hour))
	check(0) // opted out
	enable(device)
	check(0) // no review due; new cards do not count
	w.advance(time.Minute)
	check(1) // exact due boundary
	if spy.messages[0] != `{"due":1}` {
		t.Fatalf("unexpected payload: %s", spy.messages[0])
	}
	check(1) // no duplicate
	w.advance(23 * time.Hour)
	check(1) // new due window, still cooling down
	w.advance(time.Hour)
	check(2) // new review due and cooldown elapsed
	if spy.messages[1] != `{"due":2}` {
		t.Fatalf("unexpected payload: %s", spy.messages[1])
	}
	w.advance(25 * time.Hour)
	check(2)             // no new due reviews, no daily nag
	schedule(2, w.now()) // new due window would be eligible
	if err := w.app.DisablePush(w.ctx, w.user.ID); err != nil {
		t.Fatal(err)
	}
	check(2)
	enable(device)
	if err := w.app.RevokePush(w.ctx, device.Endpoint, device.Auth); err != nil {
		t.Fatal(err)
	}
	check(2)
	enable(device)
	spy.gone = true
	check(3) // provider expired it while the app was closed
	on, err := w.us.PushEnabled(w.ctx)
	if err != nil || on {
		t.Fatalf("expired subscription still active: %v %v", on, err)
	}
	check(3)
}
