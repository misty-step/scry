package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

// S5: the reminder schedule defaults to 09:00 in the stored zone with a
// minimum of one due review, is part of the export and restores with the
// account, while a restored account must opt in again on each device and
// no device capability is exported.
func TestS5_ReminderSettingsDefaultExportAndRestoreRequireFreshOptIn(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s, err := Open(filepath.Join(dir, "s5.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	u, err := s.CreateUser(ctx, "s5@example.com", "s5", "Europe/Berlin", now)
	if err != nil {
		t.Fatal(err)
	}
	us := s.For(u.ID)
	def, err := us.ReminderSettings(ctx)
	if err != nil || def.Minute != 9*60 || def.Timezone != "Europe/Berlin" || def.Threshold != 1 {
		t.Fatalf("default schedule: %+v %v", def, err)
	}
	saved := ReminderSettings{Minute: 18*60 + 30, Timezone: "America/New_York", Threshold: 3}
	if err := us.SetReminderSettings(ctx, saved); err != nil {
		t.Fatal(err)
	}
	const endpoint, auth = "https://web.push.apple.com/s5-private", "s5-device-auth"
	if err := us.EnablePush(ctx, PushSubscription{Endpoint: endpoint, P256DH: "s5-key", Auth: auth}); err != nil {
		t.Fatal(err)
	}

	exp, err := us.Export(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	rows := exp.Tables["reminder_settings"]
	if len(rows) != 1 || rows[0]["minute"] != int64(saved.Minute) || rows[0]["timezone"] != saved.Timezone || rows[0]["threshold"] != int64(saved.Threshold) {
		t.Fatalf("reminder schedule missing from export: %v", rows)
	}
	for _, row := range exp.Tables["push_subscriptions"] {
		for _, secret := range []string{"endpoint", "auth_secret", "p256dh"} {
			if _, ok := row[secret]; ok {
				t.Fatalf("export leaked device %s", secret)
			}
		}
	}

	snap, err := s.Snapshot(ctx, filepath.Join(dir, "snaps"), now)
	if err != nil {
		t.Fatal(err)
	}
	if err := us.SetReminderSettings(ctx, ReminderSettings{Minute: 0, Timezone: "UTC", Threshold: 9}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestoreUser(ctx, snap, "s5@example.com"); err != nil {
		t.Fatal(err)
	}
	got, err := us.ReminderSettings(ctx)
	if err != nil || got.Minute != saved.Minute || got.Timezone != saved.Timezone || got.Threshold != saved.Threshold {
		t.Fatalf("restored schedule: %+v %v", got, err)
	}
	if on, err := us.PushEnabled(ctx); err != nil || on {
		t.Fatalf("restore re-enabled a device without fresh consent: %t %v", on, err)
	}
}
