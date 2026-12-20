package app_test

import (
	"errors"

	"testing"

	"scry/internal/app"
	"scry/internal/speech"
	"scry/internal/store"
)

func TestVOICE1SpeechLimitIsGlobalAtomicAndBasedOnAudio(t *testing.T) {
	w := newTrialWorld(t)
	other, err := w.app.CreateUser(w.ctx, "second@example.com", "second-subject", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	w.app.Cfg.SpeechMonthlyMinutes = 1
	// Neither silence nor a failed personal allowance hold uses any of
	// the shared minute. A supplied short duration cannot bypass the cap.
	clip := speech.Audio{Data: wav16k(16000 * 15), Seconds: 0.01}
	silent := wav16k(16000)
	clear(silent[44:])
	if got, err := w.app.Transcribe(w.ctx, w.user, speech.Audio{Data: silent}); err != nil || got != "" {
		t.Fatalf("silence: %q, %v", got, err)
	}
	if _, err := w.us.ChangeSubscription(w.ctx, func(s *store.Subscription) { s.UsedMicros = s.AllowanceMicros }); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.Transcribe(w.ctx, w.user, clip); !errors.Is(err, app.ErrAllowance) {
		t.Fatalf("personal cap: %v", err)
	}
	if _, err := w.us.ChangeSubscription(w.ctx, func(s *store.Subscription) { s.UsedMicros = 0 }); err != nil {
		t.Fatal(err)
	}
	w.app.Speech = failingSpeech{}
	if _, err := w.app.Transcribe(w.ctx, w.user, clip); !errors.Is(err, app.ErrSpeechUnavailable) {
		t.Fatalf("provider error: %v", err)
	}
	w.app.Speech = speech.Fake{}
	results := make(chan error, 12)
	for i := range cap(results) {
		user := []store.User{w.user, other}[i%2]
		go func() { _, err := w.app.Transcribe(w.ctx, user, clip); results <- err }()
	}
	admitted := 0
	for range cap(results) {
		switch err := <-results; {
		case err == nil:
			admitted++
		case !errors.Is(err, app.ErrSpeechLimit):
			t.Fatal(err)
		}
	}
	if admitted != 3 {
		t.Fatalf("admitted %d after a 15 second failed call, want 3", admitted)
	}
	var held, seconds int64
	if err := w.st.DB().QueryRow("SELECT (SELECT COUNT(*) FROM reservations), SUM(seconds) FROM usage WHERE kind='speech'").Scan(&held, &seconds); err != nil || held != 0 || seconds != 60 {
		t.Fatalf("held %d seconds %d err %v", held, seconds, err)
	}
}
