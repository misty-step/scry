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
	ttls      []time.Duration
	endpoints []string
	gone      bool
	failure   error
}

func (*reminderSpy) PublicKey() string { return "fixture" }
func (s *reminderSpy) Send(_ context.Context, sub store.PushSubscription, b []byte, ttl time.Duration) error {
	s.ttls = append(s.ttls, ttl)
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

func TestStory_DAILY_3_DueReminderUsesLocalHoursAndCatchesUpOnlyForNewReviews(t *testing.T) {
	path := filepath.Join(t.TempDir(), "due-reminders.db")
	w := newStudyWorld(t, path)
	defer w.st.Close()
	spy := &reminderSpy{}
	w.app.Push = spy
	settings := store.ReminderSettings{WhenDue: true, Minute: 15 * 60, Timezone: "America/Los_Angeles", Threshold: 2}
	if err := w.us.SetReminderSettings(w.ctx, settings); err != nil {
		t.Fatal(err)
	}
	ids := w.addItems(t, false, false, false, false)
	schedule := func(i int, in time.Duration) {
		t.Helper()
		if _, err := w.st.DB().Exec("UPDATE items SET reps=1,due_at=? WHERE id=?", w.now().Add(in).Unix(), ids[i]); err != nil {
			t.Fatal(err)
		}
	}
	check := func(advance time.Duration, want int) {
		t.Helper()
		w.advance(advance)
		if err := w.app.RunReminders(w.ctx); err != nil {
			t.Fatal(err)
		}
		if len(spy.messages) != want {
			t.Fatalf("at %s got %v, want %d sends", w.now(), spy.messages, want)
		}
	}
	// The test clock starts at 01:00 Pacific time.
	schedule(0, 0)
	schedule(1, 0)
	check(0, 0) // timing preferences alone never enroll a device
	if err := w.app.EnablePush(w.ctx, w.user.ID, store.PushSubscription{Endpoint: "device"}); err != nil {
		t.Fatal(err)
	}
	check(7*time.Hour-time.Second, 0)
	check(time.Second, 1) // 08:00, catch up outside the old scheduled hour
	if spy.messages[0] != `{"due":2}` || spy.ttls[0] != time.Minute {
		t.Fatal(spy.messages, spy.ttls)
	}
	reopened, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	w.app.Store = reopened
	saved, err := reopened.For(w.user.ID).ReminderSettings(w.ctx)
	if err != nil || !saved.WhenDue || saved.Minute != settings.Minute || !saved.SentAt.Equal(w.now()) {
		t.Fatalf("lost reminder settings on restart: %+v, %v", saved, err)
	}
	schedule(2, time.Minute)
	check(time.Minute, 1) // cooldown survives a restart
	check(24*time.Hour-time.Minute, 2)
	check(24*time.Hour, 2)    // same backlog
	schedule(3, 13*time.Hour) // 21:00
	check(13*time.Hour, 2)
	check(11*time.Hour, 3)
	if spy.messages[2] != `{"due":4}` {
		t.Fatal(spy.messages)
	}
	next := 37*time.Hour - 30*time.Second
	schedule(0, next)
	check(next, 4) // 20:59:30 the next day
	if spy.ttls[3] > 30*time.Second || spy.ttls[3] <= 0 {
		t.Fatalf("push can outlive the local window: %s", spy.ttls[3])
	}
}

func TestStory_DAILY_3_DueReminderTracksOnlyAvailableScheduledCards(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "ready.db"))
	defer w.st.Close()
	spy := &reminderSpy{}
	w.app.Push = spy
	if err := w.app.EnablePush(w.ctx, w.user.ID, store.PushSubscription{Endpoint: "first"}); err != nil {
		t.Fatal(err)
	}
	settings := store.ReminderSettings{WhenDue: true, Minute: 9 * 60, Timezone: "UTC", Threshold: 2}
	if err := w.us.SetReminderSettings(w.ctx, settings); err != nil {
		t.Fatal(err)
	}
	w.advance(4*time.Hour + 23*time.Minute) // 13:23, outside the daily hour
	ids := w.addItems(t, false, false, false, false, false, false, false)
	parent, err := w.us.Item(w.ctx, ids[0])
	if err != nil {
		t.Fatal(err)
	}
	child, err := w.us.CreateIdea(w.ctx, parent.IdeaID, "Nested", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: child, Prompt: "Private", Answer: "Private"}, w.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.DB().Exec("UPDATE items SET reps=1,due_at=? WHERE id!=?", w.now().Unix(), ids[6]); err != nil {
		t.Fatal(err)
	}
	if err := w.us.SetTopicPaused(w.ctx, parent.IdeaID, true, w.now()); err != nil {
		t.Fatal(err)
	}
	if err := w.us.RemoveItem(w.ctx, ids[1], w.now()); err != nil {
		t.Fatal(err)
	}
	if err := w.us.SnoozeItem(w.ctx, ids[2], w.now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := w.us.AcceptBridges(w.ctx, ids[3], "preview", []store.BridgeCard{{Prompt: "First?", Answer: "First."}}, w.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.DB().Exec("UPDATE items SET due_at=? WHERE id=?", w.now().Add(time.Minute).Unix(), ids[4]); err != nil {
		t.Fatal(err)
	}
	if err := w.app.RunReminders(w.ctx); err != nil || len(spy.messages) != 0 {
		t.Fatalf("ineligible cards counted towards the threshold: %v, %v", spy.messages, err)
	}
	w.advance(time.Minute)
	if err := w.app.RunReminders(w.ctx); err != nil || len(spy.messages) != 1 || spy.messages[0] != `{"due":2}` {
		t.Fatalf("expected exactly two cards at the due instant: %v, %v", spy.messages, err)
	}
}

type pushWithPause struct {
	reminderSpy
	pause func() error
}

func (p *pushWithPause) Send(ctx context.Context, sub store.PushSubscription, payload []byte, ttl time.Duration) error {
	if err := p.reminderSpy.Send(ctx, sub, payload, ttl); err != nil {
		return err
	}
	return p.pause()
}

func TestStory_DAILY_3_ReminderRechecksAvailabilityBeforeEachDevice(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "recheck.db"))
	defer w.st.Close()
	id := w.addItems(t, false)[0]
	it, err := w.us.Item(w.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.DB().Exec("UPDATE items SET reps=1,due_at=? WHERE id=?", w.now().Unix(), id); err != nil {
		t.Fatal(err)
	}
	spy := &pushWithPause{pause: func() error { return w.us.SetTopicPaused(w.ctx, it.IdeaID, true, w.now()) }}
	w.app.Push = spy
	for _, endpoint := range []string{"first", "second"} {
		if err := w.app.EnablePush(w.ctx, w.user.ID, store.PushSubscription{Endpoint: endpoint}); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.app.RunReminders(w.ctx); err != nil || len(spy.messages) != 1 {
		t.Fatalf("a paused card was sent to the second device: %v, %v", spy.messages, err)
	}
}

func TestStory_DAILY_3_ReminderUpgradeKeepsDailyScheduleAndDeliveryHistory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "upgrade.db")
	w := newStudyWorld(t, path)
	if _, err := w.st.DB().Exec(`ALTER TABLE reminder_settings DROP COLUMN when_due`); err != nil {
		t.Fatal(err)
	}
	if _, err := w.st.DB().Exec(`INSERT INTO reminder_settings(user_id,minute,timezone,threshold,attempted_at,sent_at)
		VALUES (?, 750, 'Asia/Tokyo', 3, ?, ?)`, w.user.ID, w.now().Unix(), w.now().Unix()); err != nil {
		t.Fatal(err)
	}
	w.st.Close()
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	settings, err := st.For(w.user.ID).ReminderSettings(w.ctx)
	if err != nil || settings.WhenDue || settings.Minute != 750 || settings.Timezone != "Asia/Tokyo" ||
		settings.Threshold != 3 || !settings.AttemptedAt.Equal(w.now()) || !settings.SentAt.Equal(w.now()) {
		t.Fatalf("schedule changed during upgrade: %+v, %v", settings, err)
	}
	next := settings
	next.WhenDue = true
	us := st.For(w.user.ID)
	if err := us.SetReminderSettings(w.ctx, next); err != nil {
		t.Fatal(err)
	}
	if claimed, err := us.ClaimReminder(w.ctx, settings, w.now().Add(24*time.Hour)); err != nil || claimed {
		t.Fatalf("stale schedule claimed a batch after timing changed: %t, %v", claimed, err)
	}
}
