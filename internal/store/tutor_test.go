package store

import (
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestTutorBudgetConcurrentAdmissionAndRecovery(t *testing.T) {
	ctx := t.Context()
	s, err := Open(filepath.Join(t.TempDir(), "tutor.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	user, err := s.CreateUser(ctx, "budget@example.com", "budget", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	us := s.For(user.ID)
	admit := func() bool {
		ok, _, err := us.AdmitTutor(ctx, now, 10, 5, 1, 100, 100)
		if err != nil {
			t.Error(err)
		}
		return ok
	}
	if !admit() {
		t.Fatal("initial call refused")
	}
	snapshot, err := s.Snapshot(ctx, t.TempDir(), now)
	if err != nil {
		t.Fatal(err)
	}
	var calls sync.WaitGroup
	var admitted atomic.Int32
	for range 24 {
		calls.Go(func() {
			if admit() {
				admitted.Add(1)
			}
		})
	}
	calls.Wait()
	if got := admitted.Load(); got != 9 {
		t.Fatalf("concurrent admission allowed %d calls, want 9", got)
	}
	if _, err := s.RestoreUser(ctx, snapshot, user.Email); err != nil {
		t.Fatal(err)
	}
	if admit() {
		t.Fatal("restoring an older snapshot reopened the exhausted budget")
	}
	if ok, downgraded, err := us.AdmitTutor(ctx, now.AddDate(0, 1, 0), 10, 5, 1, 100, 100); err != nil || !ok || downgraded {
		t.Fatalf("new month did not start with the regular tier: %v %v %v", ok, downgraded, err)
	}
}
