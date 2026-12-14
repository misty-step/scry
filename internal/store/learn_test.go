package store

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

// [LEARN-1] Tutor runs and paused topics are private: a learner can read,
// write and pause only their own live cards and ideas; learned_at is set
// once and never moved back.
func TestLearnRunsAndPausedTopicsArePrivate(t *testing.T) {
	ctx, now := t.Context(), time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	s, err := Open(filepath.Join(t.TempDir(), "learn.db"))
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
	idea, err := alice.CreateIdea(ctx, 0, "Spoons and cups", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	item, err := alice.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "Teaspoons in a tablespoon?", Answer: "3"}, now)
	if err != nil {
		t.Fatal(err)
	}
	if run, err := alice.LearnRun(ctx, item); err != nil || run.Level != 0 || len(run.Body) != 0 || !run.LearnedAt.IsZero() {
		t.Fatalf("fresh run: %+v %v", run, err)
	}
	if err := alice.SaveLearnRun(ctx, item, 9, []byte(`{"phase":"teach"}`), false, now); err != nil {
		t.Fatal(err)
	}
	if err := alice.SaveLearnRun(ctx, item, 2, []byte(`{"phase":"done"}`), true, now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := alice.SaveLearnRun(ctx, item, 3, []byte(`{"phase":"done"}`), true, now.Add(48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	run, err := alice.LearnRun(ctx, item)
	if err != nil || run.Level != 3 || string(run.Body) != `{"phase":"done"}` || !run.LearnedAt.Equal(now.Add(time.Hour)) {
		t.Fatalf("run: %+v %v", run, err)
	}
	if err := bob.SaveLearnRun(ctx, item, 1, []byte(`{}`), true, now); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another learner wrote a run: %v", err)
	}
	if run, _ := bob.LearnRun(ctx, item); len(run.Body) != 0 {
		t.Fatal("another learner read a run")
	}
	if err := bob.SetTopicPaused(ctx, idea, true, now); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another learner paused a topic: %v", err)
	}
	if err := alice.SetTopicPaused(ctx, idea, true, now); err != nil {
		t.Fatal(err)
	}
	if err := alice.SetTopicPaused(ctx, idea, true, now); err != nil {
		t.Fatal("pausing twice must be idempotent")
	}
	if p, _ := alice.PausedTopics(ctx); !p[idea] {
		t.Fatal("pause not stored")
	}
	if p, _ := bob.PausedTopics(ctx); len(p) != 0 {
		t.Fatal("pauses leaked across learners")
	}
	cards, err := alice.CardStandings(ctx)
	if err != nil || len(cards) != 1 || cards[0].ItemID != item || cards[0].Reps != 0 || cards[0].LastVerdict != "" {
		t.Fatalf("standings: %+v %v", cards, err)
	}
	levels, _ := alice.LearnLevels(ctx)
	if levels[item].Level != 3 {
		t.Fatalf("levels: %+v", levels)
	}
	other, err := alice.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "Cups in a pint?", Answer: "2"}, now)
	if err != nil {
		t.Fatal(err)
	}
	if err := alice.SaveLearnRun(ctx, other, 2, nil, false, now); err != nil {
		t.Fatal(err)
	}
	candidates := []StudyCandidate{{Item: Item{ID: item}}}
	got, err := alice.CandidateLearnLevels(ctx, candidates)
	if err != nil || len(got) != 1 || got[item].Level != 3 || !got[item].LearnedAt.Equal(run.LearnedAt) {
		t.Fatalf("candidate levels: %+v %v", got, err)
	}
	if got, err := alice.CandidateLearnLevels(ctx, nil); err != nil || len(got) != 0 {
		t.Fatalf("empty candidates: %+v %v", got, err)
	}
	if got, err := bob.CandidateLearnLevels(ctx, candidates); err != nil || len(got) != 0 {
		t.Fatalf("foreign candidates: %+v %v", got, err)
	}
}

// [FOCUS-1] A judge returning after Teach me must not change the schedule.
// The next session must start clean and the transient draft must be gone.
func TestLearn_AssistanceBlocksLateJudgmentsAndExpires(t *testing.T) {
	s, us, _, item, now := historyFixture(t)
	ctx := t.Context()
	session, err := us.StartSession(ctx, []int64{item}, now)
	if err != nil {
		t.Fatal(err)
	}
	if err := us.BeginAssistance(ctx, session, item, false, "Only a draft", 1, []byte(`{"phase":"teach"}`), now); err != nil {
		t.Fatal(err)
	}
	before, err := us.Item(ctx, item)
	if err != nil {
		t.Fatal(err)
	}
	late := Review{SessionID: session, ItemID: item, Answer: before.Answer, At: now}
	if _, err := us.RecordReview(ctx, late, before.Sched, true); !errors.Is(err, ErrIllegalTransition) {
		t.Fatalf("recorded a review over an assisted turn: %v", err)
	}
	if _, err := us.StartSession(ctx, []int64{item}, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	var drafts int
	if err := s.db.QueryRowContext(ctx, "SELECT count(*) FROM session_items WHERE help_draft IS NOT NULL").Scan(&drafts); err != nil || drafts != 0 {
		t.Fatalf("drafts remained after the session closed: %d, %v", drafts, err)
	}
	if err := us.FinishAssistance(ctx, session, item); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stale finish affected the new session: %v", err)
	}
}
