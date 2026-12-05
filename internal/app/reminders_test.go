package app_test

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/store"
	"scry/internal/webpush"
)

type reminderSpy struct {
	messages  []string
	endpoints []string
	gone      bool
	failure   error
}

func (*reminderSpy) PublicKey() string { return "fixture" }
func (s *reminderSpy) Send(_ context.Context, sub store.PushSubscription, b []byte) error {
	s.messages = append(s.messages, string(b))
	s.endpoints = append(s.endpoints, sub.Endpoint)
	if s.gone {
		return webpush.ErrGone
	}
	return s.failure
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
	w.advance(24 * time.Hour)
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

func TestS5_ReminderWindowThresholdAndDurableDeduplication(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scheduled.db")
	w := newStudyWorld(t, path)
	defer w.st.Close()
	spy := &reminderSpy{}
	w.app.Push = spy
	settings := store.ReminderSettings{Minute: 4 * 60, Timezone: "America/New_York", Threshold: 2}
	if err := w.us.SetReminderSettings(w.ctx, settings); err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []string{"device-a", "device-b"} {
		if err := w.app.EnablePush(w.ctx, w.user.ID, store.PushSubscription{Endpoint: endpoint}); err != nil {
			t.Fatal(err)
		}
	}
	ids := w.addItems(t, false, false, false)
	setDue := func(i int) {
		t.Helper()
		if _, err := w.st.DB().Exec("UPDATE items SET reps=1,due_at=? WHERE id=?", w.now().Unix(), ids[i]); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want int) {
		t.Helper()
		if err := w.app.RunReminders(w.ctx); err != nil {
			t.Fatal(err)
		}
		if len(spy.messages) != want {
			t.Fatalf("at %s: got %d deliveries, want %d", w.now(), len(spy.messages), want)
		}
	}
	setDue(0)
	check(0) // 04:00 in the learner's zone, but only one review due.
	w.advance(time.Hour)
	setDue(1)
	check(0) // Exactly at the beginning of quiet hours.
	w.advance(23 * time.Hour)
	spy.failure = errors.New("ambiguous provider response")
	var passes sync.WaitGroup
	for range 8 {
		passes.Go(func() {
			if err := w.app.RunReminders(w.ctx); err != nil {
				t.Errorf("concurrent sweep: %v", err)
			}
		})
	}
	passes.Wait()
	if len(spy.messages) != 2 || spy.messages[0] != `{"due":2}` || spy.messages[1] != `{"due":2}` {
		t.Fatalf("want one attempt per opted-in device, got %v", spy.messages)
	}

	reopened, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	w.app.Store = reopened
	us := reopened.For(w.user.ID)
	stored, err := us.ReminderSettings(w.ctx)
	if err != nil || stored.Timezone != settings.Timezone || stored.Threshold != 2 || !stored.AttemptedAt.Equal(w.now()) {
		t.Fatalf("schedule or claim lost on reopen: %+v, %v", stored, err)
	}
	if err := w.app.DisablePush(w.ctx, w.user.ID); err != nil {
		t.Fatal(err)
	}
	if err := w.app.EnablePush(w.ctx, w.user.ID, store.PushSubscription{Endpoint: "device-c"}); err != nil {
		t.Fatal(err)
	}
	spy.failure = nil
	w.advance(30 * time.Minute)
	check(2) // Restart and replacement endpoint do not retry an uncertain batch.
	w.advance(24*time.Hour - 30*time.Minute)
	check(3) // The next daily window can deliver after a failed batch.
	w.advance(24 * time.Hour)
	check(3) // An unchanged backlog after successful delivery stays quiet.
	setDue(2)
	check(4)
}

func TestS5_AnExplicitTestReminderUsesOnlyItsDeviceAndLeavesScheduledDispatchUntouched(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "test-reminder.db"))
	defer w.st.Close()
	spy := &reminderSpy{}
	w.app.Push = spy
	id := w.addItems(t, false)[0]
	device := store.PushSubscription{Endpoint: "this-device", Auth: "device-auth"}
	for _, sub := range []store.PushSubscription{device, {Endpoint: "other-device"}} {
		if err := w.app.EnablePush(w.ctx, w.user.ID, sub); err != nil {
			t.Fatal(err)
		}
	}
	send := func(auth string) error { return w.app.SendTestReminder(w.ctx, w.user.ID, device.Endpoint, auth) }
	if err := send("wrong-auth"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("test sent with wrong device capability: %v", err)
	}
	if err := send(device.Auth); err != nil {
		t.Fatal(err)
	}
	if len(spy.messages) != 1 || spy.messages[0] != `{"due":0,"test":true}` || spy.endpoints[0] != device.Endpoint {
		t.Fatalf("unexpected test delivery: %v %v", spy.messages, spy.endpoints)
	}
	if err := send(device.Auth); !errors.Is(err, app.ErrPushRateLimited) {
		t.Fatalf("repeated manual test: %v", err)
	}
	if _, err := w.st.DB().Exec("UPDATE items SET reps=1,due_at=? WHERE id=?", w.now().Unix(), id); err != nil {
		t.Fatal(err)
	}
	if err := w.app.RunReminders(w.ctx); err != nil {
		t.Fatal(err)
	}
	if len(spy.messages) != 3 || spy.messages[1] != `{"due":1}` || spy.messages[2] != `{"due":1}` {
		t.Fatalf("manual test interfered with scheduled delivery: %v", spy.messages)
	}
	w.advance(time.Minute)
	spy.gone = true
	if err := send(device.Auth); !errors.Is(err, webpush.ErrGone) {
		t.Fatalf("manual test provider expiry: %v", err)
	}
	enabled, active, err := w.us.PushDeviceStatus(w.ctx, device.Endpoint, device.Auth)
	if err != nil || !enabled || active {
		t.Fatalf("provider expiry must remove only the rejected device: enabled=%t active=%t err=%v", enabled, active, err)
	}
}
