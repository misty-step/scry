package store

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
)

func readFit(t *testing.T, u *UserStore, concept int64, before time.Time) StudyFit {
	t.Helper()
	f, err := u.StudyFit(t.Context(), concept, before)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// [FIT-1] Exposure counts cards once. A lesson, a reveal, a blank and
// practice can establish exposure but none is a written graded response.
func TestStory_FIT1_ExposureAndPrivatePrerequisites(t *testing.T) {
	ctx := t.Context()
	s, u, now, concept, _ := slice75World(t)
	before := now.Add(time.Hour)
	child, err := u.CreateIdea(ctx, concept, "Smaller idea", "", "", now)
	if err != nil {
		t.Fatal(err)
	}
	if f := readFit(t, u, child, before); f.Cards != 0 || f.Next != nil {
		t.Fatalf("empty idea = %+v", f)
	}
	add := func(idea int64, question string) int64 {
		t.Helper()
		id, err := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: question, Answer: "private key"}, now)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	record := func(id int64, answer string, reveal, practice bool) {
		t.Helper()
		_, err := u.RecordReview(ctx, Review{ItemID: id, At: now, Answer: answer, Reveal: reveal, Practice: practice, Verdict: srs.Missed, Reason: "private judgment"},
			srs.State{Reps: 1, Last: now, Due: before}, false)
		if err != nil {
			t.Fatal(err)
		}
	}
	record(add(child, "Child question"), "private reply", false, false)
	add(child, "No history")
	if err := u.SetConceptEdge(ctx, child, concept, Prerequisite, 1); err != nil {
		t.Fatal(err)
	}
	reveal := add(concept, "Reveal")
	record(reveal, "", true, false)
	record(reveal, "hidden", true, false)
	record(add(concept, "Blank"), " \t\n", false, false)
	record(add(concept, "Practice"), "private reply", false, true)
	if err := u.SaveLearnRun(ctx, add(concept, "Lesson"), 1, []byte("{}"), false, now); err != nil {
		t.Fatal(err)
	}
	shown, reserved := add(concept, "Shown"), add(concept, "Reserved")
	if _, err := s.db.Exec(`INSERT INTO first_presentations(user_id,item_id,day,at,shown)
		VALUES(?1,?2,'2026-11-24',?4,1),(?1,?3,'2026-11-24',?4,0)`, u.uid, shown, reserved, ts(now)); err != nil {
		t.Fatal(err)
	}
	removed := add(concept, "Deleted")
	record(removed, "removed", false, false)
	if err := u.RemoveItem(ctx, removed, now); err != nil {
		t.Fatal(err)
	}
	f := readFit(t, u, concept, before)
	if f.Cards != 7 || f.Answered != 1 || f.SeenOnly != 5 || f.Unseen != 1 || f.Written != 1 || f.Blank != 1 || f.Reveals != 2 || f.Practice != 1 || f.Next != nil {
		t.Fatalf("exposure = %+v", f)
	}
	if len(f.Prerequisites) != 1 || f.Prerequisites[0] != (FitPrerequisite{IdeaID: child, Title: "Smaller idea", Cards: 2, Answered: 1}) {
		t.Fatalf("prerequisites = %+v", f.Prerequisites)
	}
	other, err := s.CreateUser(ctx, "other@example.com", "other", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.For(other.ID).StudyFit(ctx, concept, before); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign fit: %v", err)
	}
	if err := u.RemoveIdea(ctx, child, now); err != nil {
		t.Fatal(err)
	}
	if _, err := u.StudyFit(ctx, child, before); !errors.Is(err, ErrNotFound) {
		t.Fatalf("trashed fit: %v", err)
	}
	if f := readFit(t, u, concept, before); len(f.Prerequisites) != 0 {
		t.Fatalf("trashed prerequisite = %+v", f)
	}
}

// [FIT-1] Only two recent written reviews of this exact version can
// suggest a check. Neither the answer key nor private attempts leave storage.
func TestStory_FIT1_CurrentEvidenceAndOneAcceptedStep(t *testing.T) {
	ctx := t.Context()
	s, u, now, idea, parent := slice75World(t)
	before := now.Add(time.Hour)
	card, err := u.AddItem(ctx, NewItem{IdeaID: idea, Prompt: "Why?", Answer: "private key"}, now.AddDate(0, 0, -50))
	if err != nil {
		t.Fatal(err)
	}
	record := func(at time.Time, q, key string, verdict srs.Verdict) int64 {
		t.Helper()
		id, err := u.RecordReview(ctx, Review{ItemID: card, At: at, Answer: "private attempt", GradedPrompt: q, GradedExpected: key, Verdict: verdict, Reason: "private judgment"},
			srs.State{Reps: 2, Last: at, Due: before}, false)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	none := func() {
		t.Helper()
		if f := readFit(t, u, idea, before); f.Next != nil {
			t.Fatalf("unsupported step = %+v", f.Next)
		}
	}
	record(now.AddDate(0, 0, -36), "Why?", "private key", srs.Missed)
	record(now, "Why?", "private key", srs.Missed)
	none()
	for _, old := range [][2]string{{"Old question", "private key"}, {"Why?", "old key"}, {"", ""}} {
		record(now, old[0], old[1], srs.Missed)
		record(now, "Why?", "private key", srs.Missed)
		none()
	}
	latest := record(now, "Why?", "private key", srs.Close)
	f := readFit(t, u, idea, before)
	if f.Next == nil || *f.Next != (FitStep{Kind: "difficulty", CardID: card, ReviewID: latest, Question: "Why?", Close: 1, Missed: 1}) {
		t.Fatalf("last two written judgments = %+v", f.Next)
	}
	if raw, err := json.Marshal(f); err != nil || strings.Contains(string(raw), "private") {
		t.Fatalf("private evidence escaped: %s, %v", raw, err)
	}
	bridges, err := u.AcceptBridges(ctx, parent, "fit", twoBridges, now)
	if err != nil {
		t.Fatal(err)
	}
	prior, err := u.Item(ctx, parent)
	if err != nil {
		t.Fatal(err)
	}
	f = readFit(t, u, idea, before)
	if f.Held != 1 || f.Next == nil || *f.Next != (FitStep{Kind: "bridge", CardID: bridges.Bridges[0], Question: "bridge one q", ParentID: parent, ParentQuestion: "parent q", Remaining: 2}) {
		t.Fatalf("bridge = %+v, held = %d", f.Next, f.Held)
	}
	if next, err := u.Item(ctx, parent); err != nil || prior.Sched != next.Sched {
		t.Fatal("progress changed the schedule")
	}
	if err := u.SnoozeItem(ctx, bridges.Bridges[0], before); err != nil {
		t.Fatal(err)
	}
	if f := readFit(t, u, idea, before); f.Next == nil || f.Next.CardID != bridges.Bridges[1] || f.Next.Remaining != 2 {
		t.Fatalf("after snooze = %+v", f.Next)
	}
	if err := u.SetTopicPaused(ctx, idea, true, now); err != nil {
		t.Fatal(err)
	}
	none()
	if err := u.SetTopicPaused(ctx, idea, false, now); err != nil {
		t.Fatal(err)
	}
	if n, err := u.ReleaseHold(ctx, parent, now); err != nil || n != 2 {
		t.Fatalf("remaining bridges = %d, %v", n, err)
	}
	if f := readFit(t, u, idea, before); f.Held != 0 || f.Next == nil || f.Next.ReviewID != latest {
		t.Fatalf("released bridge still has priority: %+v", f)
	}
	if err := u.UpdateItem(ctx, card, "Why?", "private key", true); err != nil {
		t.Fatal(err)
	}
	none()
	if err := u.UpdateItem(ctx, card, "Why?", "private key", false); err != nil {
		t.Fatal(err)
	}
	record(now, "Why?", "private key", srs.Right)
	none()
	plan := strings.Join(explainStudy(t, s.db, perfQuery{"fit", fitCountsSQL, []any{u.uid, idea}}), "\n")
	if !strings.Contains(plan, "items_idea") || !strings.Contains(plan, "reviews_study_history") || strings.Contains(plan, "SCAN r ") {
		t.Fatalf("exposure must use direct card and history indexes: %s", plan)
	}
}
