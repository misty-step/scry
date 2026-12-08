package store

import (
	"bytes"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"scry/internal/ai"
)

func TestVisualJobsD187CapInFlightGlobalAndSettled(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	s, err := Open(filepath.Join(t.TempDir(), "visual.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	learner := func(email string) *UserStore {
		t.Helper()
		u, err := s.CreateUser(ctx, email, email, "UTC", now)
		if err != nil {
			t.Fatal(err)
		}
		return s.For(u.ID)
	}
	alice, bob := learner("a@example.com"), learner("b@example.com")
	front, reveal := VisualJob{Hash: "front", EstimateCents: 4}, VisualJob{Hash: "reveal", EstimateCents: 4}
	if _, err := alice.ReserveVisualJobs(ctx, []VisualJob{front, reveal}, 7, now); !errors.Is(err, ErrVisualBudget) {
		t.Fatalf("pair at 8 cents under a 7-cent cap: %v", err)
	}
	claims, err := alice.ReserveVisualJobs(ctx, []VisualJob{front}, 7, now)
	if err != nil || len(claims) != 1 {
		t.Fatalf("reserve single image: %v, %v", claims, err)
	}
	if _, err := alice.ReserveVisualJobs(ctx, []VisualJob{front}, 7, now); !errors.Is(err, ErrVisualPending) {
		t.Fatalf("duplicate hold: %v", err)
	}
	if _, err := bob.ReserveVisualJobs(ctx, []VisualJob{front}, 7, now); !errors.Is(err, ErrVisualBudget) {
		t.Fatalf("global cap ignored: %v", err)
	}
	if err := alice.DispatchVisualJob(ctx, claims[0], 7); err != nil {
		t.Fatal(err)
	}
	actual := int64(30000)
	data := []byte{0x89, 'P', 'N', 'G'}
	if err := alice.SettleVisualJob(ctx, claims[0], data, &actual); err != nil {
		t.Fatal(err)
	}
	if claims, err := alice.ReserveVisualJobs(ctx, []VisualJob{front}, 0, now); err != nil || len(claims) != 0 {
		t.Fatalf("cached image charged again: %v, %v", claims, err)
	}
	if got, err := alice.VisualJobImage(ctx, front.Hash); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("cache: %v, %v", got, err)
	}
	if _, err := bob.VisualJobImage(ctx, front.Hash); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cache isolation: %v", err)
	}
	if claims, err := bob.ReserveVisualJobs(ctx, []VisualJob{front}, 7, now); err != nil || len(claims) != 1 {
		t.Fatalf("unused hold was not released on settlement: %v, %v", claims, err)
	}
}

func TestVisualJobsRecoveryDoesNotReplayUncertainDispatch(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	s, err := Open(filepath.Join(t.TempDir(), "visual.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	u, err := s.CreateUser(ctx, "recovery@example.com", "recovery", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	us := s.For(u.ID)
	sent, unsent := VisualJob{Hash: "sent", EstimateCents: 4}, VisualJob{Hash: "unsent", EstimateCents: 4}
	claims, err := us.ReserveVisualJobs(ctx, []VisualJob{sent, unsent}, 8, now)
	if err != nil {
		t.Fatal(err)
	}
	if err := us.DispatchVisualJob(ctx, claims[0], 8); err != nil {
		t.Fatal(err)
	}
	later := now.Add(3 * time.Minute)
	if _, err := us.ReserveVisualJobs(ctx, []VisualJob{sent}, 8, later); !errors.Is(err, ErrVisualFailed) {
		t.Fatalf("uncertain request was offered for replay: %v", err)
	}
	if got, err := us.ReserveVisualJobs(ctx, []VisualJob{unsent}, 8, later); err != nil || len(got) != 1 {
		t.Fatalf("undispatched job could not be reclaimed: %v, %v", got, err)
	}
}

func TestVisualBackupRestoresPrivateAssetAndSpend(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	s, err := Open(filepath.Join(t.TempDir(), "visual.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	u, err := s.CreateUser(ctx, "backup@example.com", "backup", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	us := s.For(u.ID)
	cards, err := us.AddFromAgent(ctx, []Suggestion{{IdeaTitle: "Diagrams", Prompt: "Which method?", Answer: "An example"}}, now)
	if err != nil {
		t.Fatal(err)
	}
	job := VisualJob{Hash: "private-png", EstimateCents: 4}
	claims, err := us.ReserveVisualJobs(ctx, []VisualJob{job}, 4, now)
	if err != nil || len(claims) != 1 {
		t.Fatalf("reserve: %v, %v", claims, err)
	}
	if err := us.DispatchVisualJob(ctx, claims[0], 4); err != nil {
		t.Fatal(err)
	}
	generated, err := (ai.FakeImageGenerator{}).Generate(ctx, ai.ImageRequest{Prompt: "Draw an example."})
	if err != nil {
		t.Fatal(err)
	}
	if err := us.SettleVisualJob(ctx, claims[0], generated.PNG, nil); err != nil {
		t.Fatal(err)
	}
	aids, err := us.AttachVisualAids(ctx, cards[0], []VisualAid{{Role: VisualSupplemental, RequestHash: job.Hash,
		Model: ai.NanoBananaModel, Prompt: "Draw an example.", AltText: "Three boxes joined by a line."}}, now)
	if err != nil {
		t.Fatal(err)
	}
	path, err := s.Snapshot(ctx, t.TempDir(), now)
	if err != nil {
		t.Fatal(err)
	}
	dest, err := Open(filepath.Join(t.TempDir(), "restored.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer dest.Close()
	if _, err := dest.RestoreUser(ctx, path, u.Email); err != nil {
		t.Fatal(err)
	}
	recovered := dest.For(u.ID)
	data, err := recovered.VisualAidImage(ctx, aids[0].ID)
	if err != nil || !bytes.Equal(data, generated.PNG) {
		t.Fatalf("PNG round trip: %v", err)
	}
	other, err := dest.CreateUser(ctx, "other@example.com", "other", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dest.For(other.ID).VisualAidImage(ctx, aids[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("restored image exposed to another account: %v", err)
	}
	if _, err := recovered.ReserveVisualJobs(ctx, []VisualJob{{Hash: "new", EstimateCents: 1}}, 4, now); !errors.Is(err, ErrVisualBudget) {
		t.Fatalf("restored spend did not count toward cap: %v", err)
	}
}
