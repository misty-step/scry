package app_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

type reviewTeacher struct {
	echoExplainer
	inputs []ai.LearnInput
	fail   bool
}

func (*reviewTeacher) LearnPack(context.Context, string, ai.LearnInput) (ai.LearnPack, ai.Usage, error) {
	panic("a follow-up cannot commission a new lesson")
}

func (f *reviewTeacher) LearnReply(_ context.Context, model string, in ai.LearnInput, _ string) (string, ai.Usage, error) {
	f.inputs = append(f.inputs, in)
	if f.fail {
		return "", ai.Usage{}, errors.New("offline")
	}
	return fmt.Sprintf("Example %d.", len(f.inputs)), ai.Usage{Model: model, OutputTokens: 10}, nil
}

// [REV-2] The question after Why can refer to the explanation or to the
// last response. The exchange never starts a lesson or advances the review.
func TestStory_REV2_AskReviewUsesOnlyThisAttempt(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "ask.db"))
	defer w.st.Close()
	teacher := &reviewTeacher{}
	w.app.Explainer = teacher
	ids := w.addItems(t, false, false)
	w.model.set(srs.Close)
	if _, err := w.us.StartSession(w.ctx, ids, w.now()); err != nil {
		t.Fatal(err)
	}
	r, err := w.app.Answer(w.ctx, w.user, ids[0], "My attempt", "spoken")
	if err != nil {
		t.Fatal(err)
	}
	const why = "The two examples have different starting conditions."
	if err := w.us.SaveExplanation(w.ctx, r.ID, why); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.EditCard(w.ctx, w.user, r.ItemID, "Changed question?", "Changed answer."); err != nil {
		t.Fatal(err)
	}
	if err := w.us.SaveLearnRun(w.ctx, r.ItemID, 2, []byte(`{"phase":"teach","chat":[{"ask":"Earlier","reply":"Unrelated."}]}`), false, w.now()); err != nil {
		t.Fatal(err)
	}
	before, _ := w.us.ActiveSession(w.ctx)
	run, _ := w.us.LearnRun(w.ctx, r.ItemID)
	ask := func(q string) app.LearnChat {
		t.Helper()
		turn, err := w.app.AskReview(w.ctx, w.user, r.ItemID, r.ID, q)
		if err != nil || turn.Ask != q || turn.Reply == "" {
			t.Fatalf("question %q returned %+v, %v", q, turn, err)
		}
		return turn
	}
	first := ask("How do they differ?")
	if ask(first.Ask) != first || len(teacher.inputs) != 1 {
		t.Fatal("retried question spent twice")
	}
	in := teacher.inputs[0]
	if in.Question != r.GradedPrompt || in.Expected != r.GradedExpected || in.Attempt != r.Answer ||
		in.PreviousAsk != "What did I miss?" || in.PreviousReply != why {
		t.Fatalf("lost the graded context: %+v", in)
	}
	for i := 2; i <= 7; i++ {
		ask(fmt.Sprintf("Can I see example %d?", i))
	}
	if in := teacher.inputs[1]; in.PreviousAsk != first.Ask || in.PreviousReply != first.Reply {
		t.Fatalf("lost previous exchange: %+v", in)
	}
	chat := w.app.ReviewChat(w.ctx, w.us, r.ItemID, r.ID)
	if len(chat) != 6 || chat[0].Reply != "Example 2." || chat[5].Reply != "Example 7." {
		t.Fatalf("unexpected thread: %+v", chat)
	}
	after, _ := w.us.ActiveSession(w.ctx)
	afterRun, _ := w.us.LearnRun(w.ctx, r.ItemID)
	if !reflect.DeepEqual(after, before) || !reflect.DeepEqual(afterRun, run) || w.model.calls != 1 {
		t.Fatal("a question changed the review, queue, schedule or lesson")
	}
	other, err := w.st.CreateUser(w.ctx, "other@example.com", "other", "UTC", w.now())
	if err != nil {
		t.Fatal(err)
	}
	reject := func(u store.User, item, review int64) {
		t.Helper()
		_, err := w.app.AskReview(w.ctx, u, item, review, "Another example?")
		if !errors.Is(err, app.ErrLearnClosed) || len(w.app.ReviewChat(w.ctx, w.st.For(u.ID), item, review)) != 0 {
			t.Fatalf("accepted stale or foreign thread: %v", err)
		}
	}
	reject(other, r.ItemID, r.ID)
	reject(w.user, ids[1], r.ID)
	reject(w.user, r.ItemID, 0)
	reject(w.user, r.ItemID, r.ID+1)
	if err := w.app.Next(w.ctx, w.user, false); err != nil {
		t.Fatal(err)
	}
	reject(w.user, r.ItemID, r.ID)
	if len(teacher.inputs) != 7 {
		t.Fatal("invalid request reached the teacher")
	}
}

func TestStory_REV2_AskReviewRejectsInvalidTurnsAndRetriesFailures(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "retry.db"))
	defer w.st.Close()
	teacher := &reviewTeacher{fail: true}
	w.app.Explainer = teacher
	ids := w.addItems(t, false, false, false, true, false)
	if _, err := w.us.StartSession(w.ctx, ids, w.now()); err != nil {
		t.Fatal(err)
	}
	for i, c := range []struct {
		answer, via string
		verdict     srs.Verdict
	}{
		{"Correct", "typed", srs.Right},
		{"", "typed", srs.Missed},
		{"A draft", "reveal", srs.Missed},
		{"An exact text", "typed", srs.Missed},
	} {
		w.model.set(c.verdict)
		r, err := w.app.Answer(w.ctx, w.user, ids[i], c.answer, c.via)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.app.AskReview(w.ctx, w.user, r.ItemID, r.ID, "Example?"); !errors.Is(err, app.ErrLearnClosed) {
			t.Fatalf("accepted %+v: %v", c, err)
		}
		if err := w.app.Next(w.ctx, w.user, false); err != nil {
			t.Fatal(err)
		}
	}
	r, err := w.app.Answer(w.ctx, w.user, ids[4], "My answer", "typed")
	if err != nil {
		t.Fatal(err)
	}
	for _, ask := range []string{"  ", strings.Repeat("é", 301)} {
		var field *app.FieldError
		if _, err := w.app.AskReview(w.ctx, w.user, r.ItemID, r.ID, ask); !errors.As(err, &field) || field.Field != "ask" {
			t.Fatalf("expected a field error, got %v", err)
		}
	}
	ask := strings.Repeat("é", 300)
	if _, err := w.app.AskReview(w.ctx, w.user, r.ItemID, r.ID, ask); !errors.Is(err, app.ErrJudgeUnavailable) ||
		len(w.app.ReviewChat(w.ctx, w.us, r.ItemID, r.ID)) != 0 {
		t.Fatalf("failed response entered thread: %v", err)
	}
	teacher.fail = false
	if _, err := w.app.AskReview(w.ctx, w.user, r.ItemID, r.ID, ask); err != nil || len(teacher.inputs) != 2 || teacher.inputs[1].PreviousReply != "" {
		t.Fatalf("failed turn leaked into retry: %+v %v", teacher.inputs, err)
	}
}

// [LEARN-2] Every card sits on the 0–5 ladder: Queued (0) until studied,
// Learning (1–3) while the tutor and short intervals hold it, Mastering
// (4–5) once FSRS stability is long.
func TestLearnMastery_LadderMapsFSRSAndTutorRuns(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name  string
		s     srs.State
		last  srs.Verdict
		run   store.LearnRun
		level int
		state string
	}{
		{"never studied", srs.State{}, "", store.LearnRun{}, 0, app.Queued},
		{"tutor started", srs.State{}, "", store.LearnRun{Level: 0, Body: []byte(`{"phase":"diagnose"}`)}, 0, app.Queued},
		{"tutor placed it", srs.State{}, "", store.LearnRun{Level: 3, LearnedAt: at}, 3, app.Learning},
		{"one day", srs.State{Reps: 1, Stability: 1, Last: at}, srs.Right, store.LearnRun{}, 1, app.Learning},
		{"ten days", srs.State{Reps: 3, Stability: 10, Last: at}, srs.Right, store.LearnRun{}, 3, app.Learning},
		{"just below mastering", srs.State{Reps: 4, Stability: 20.9, Last: at}, srs.Right, store.LearnRun{}, 3, app.Learning},
		{"first day of mastering", srs.State{Reps: 4, Stability: 21, Last: at}, srs.Right, store.LearnRun{}, 4, app.Mastering},
		{"a month", srs.State{Reps: 5, Stability: 30, Last: at}, srs.Right, store.LearnRun{}, 4, app.Mastering},
		{"a season", srs.State{Reps: 8, Stability: 120, Last: at}, srs.Right, store.LearnRun{}, 5, app.Mastering},
		{"missed while long", srs.State{Reps: 8, Stability: 120, Last: at}, srs.Missed, store.LearnRun{}, 2, app.Learning},
		{"relearned after a miss", srs.State{Reps: 4, Stability: 1.5, Last: at}, srs.Missed, store.LearnRun{Level: 3, LearnedAt: at.Add(time.Hour)}, 1, app.Learning},
	} {
		if got := app.MasteryOf(c.s, c.last, c.run); got.Level != c.level || got.State != c.state {
			t.Errorf("%s: %+v, want %d %s", c.name, got, c.level, c.state)
		}
	}
}

// [LEARN-2] Missing a review automatically pulls a Mastering card back
// to Learning: FSRS shortens its stability and the miss caps the level.
func TestLearnMastery_MissedReviewPullsMasteringBackToLearning(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	s := srs.State{}
	for i, v := range []srs.Verdict{srs.Right, srs.Right, srs.Right, srs.Right, srs.Right} {
		at = at.AddDate(0, 0, 1+i*int(s.Stability))
		s = srs.Next(s, v, at)
	}
	if m := app.MasteryOf(s, srs.Right, store.LearnRun{}); m.State != app.Mastering {
		t.Fatalf("five spaced right answers should be Mastering: stability %.1f → %+v", s.Stability, m)
	}
	s = srs.Next(s, srs.Missed, at.AddDate(0, 0, int(s.Stability)))
	if m := app.MasteryOf(s, srs.Missed, store.LearnRun{}); m.State != app.Learning || m.Level > 2 {
		t.Fatalf("a missed review must pull it back to Learning: %+v", m)
	}
}

// [LEARN-2] A concept is Queued only when none of its cards has been
// studied and Mastering only when all of them are.
func TestLearnMastery_ConceptRollup(t *testing.T) {
	q, l, m := app.Mastery{Level: 0, State: app.Queued}, app.Mastery{Level: 2, State: app.Learning}, app.Mastery{Level: 5, State: app.Mastering}
	for _, c := range []struct {
		cards []app.Mastery
		want  app.Mastery
	}{
		{nil, app.Mastery{Level: 0, State: app.Queued}},
		{[]app.Mastery{q, q}, app.Mastery{Level: 0, State: app.Queued}},
		{[]app.Mastery{q, l}, app.Mastery{Level: 1, State: app.Learning}},
		{[]app.Mastery{m, l}, app.Mastery{Level: 3, State: app.Learning}},
		{[]app.Mastery{q, {Level: 1, State: app.Learning}}, app.Mastery{Level: 0, State: app.Learning}},
		{[]app.Mastery{m, {Level: 3, State: app.Learning}}, app.Mastery{Level: 4, State: app.Learning}},
		{[]app.Mastery{m, m}, app.Mastery{Level: 5, State: app.Mastering}},
	} {
		if got := app.ConceptMastery(c.cards); got != c.want {
			t.Errorf("%v → %+v, want %+v", c.cards, got, c.want)
		}
	}
}

// [LEARN-2] Mastering (levels 4–5) replaced the "Maintaining" label on
// 2026-12-09. The state is derived from the FSRS schedule and the Learn
// run on every read and never stored, so a run saved before the rename,
// in the exact body shape #596 shipped, still places its card: the three
// words are Queued, Learning and Mastering, and nothing reads the old one.
func TestLearnMastery_RenamedMasteringNeedsNoMigration(t *testing.T) {
	if got := []string{app.Queued, app.Learning, app.Mastering}; strings.Join(got, " · ") != "Queued · Learning · Mastering" {
		t.Fatalf("ladder words = %v", got)
	}
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	legacy := store.LearnRun{Level: 3, LearnedAt: at.AddDate(0, 0, -40),
		Body: []byte(`{"phase":"done","step":0,"level":3,"turns":[{"phase":"diagnose","question":"q","answer":"a","verdict":"right","feedback":"f"}]}`)}
	cases := []struct {
		sched srs.State
		want  app.Mastery
	}{
		{srs.State{}, app.Mastery{Level: 3, State: app.Learning}},
		{srs.State{Reps: 5, Stability: 30, Last: at}, app.Mastery{Level: 4, State: app.Mastering}},
		{srs.State{Reps: 9, Stability: 120, Last: at}, app.Mastery{Level: 5, State: app.Mastering}},
	}
	for _, c := range cases {
		if got := app.MasteryOf(c.sched, srs.Right, legacy); got != c.want {
			t.Errorf("legacy run with %+v → %+v, want %+v", c.sched, got, c.want)
		}
	}
}
