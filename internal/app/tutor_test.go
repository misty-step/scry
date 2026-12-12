package app_test

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/references"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

type rubricTutor struct {
	ai.FakeExplainer
	input ai.TutorInput
}

func (*rubricTutor) TutorModels() (string, string) { return "base", "card" }

func (f *rubricTutor) TeachTutor(_ context.Context, _ string, in ai.TutorInput, _ int) (studio.Tutorial, error) {
	f.input = in
	return studio.Tutorial{Explanation: "The answer gets the concept wrong, reverses cause and effect", Steps: []studio.TutorialStep{
		{Label: "Example", Body: "Test fixture: not an assessment"},
	}}, nil
}

type offTopicTutorSearch struct {
	topic studio.Topic
}

func (*offTopicTutorSearch) CanFindTutor() bool { return true }

func (*offTopicTutorSearch) Find(context.Context, studio.Topic) ([]references.Reference, error) {
	return nil, nil
}

func (f *offTopicTutorSearch) FindTutor(_ context.Context, topic studio.Topic) ([]references.Reference, error) {
	f.topic = topic
	return []references.Reference{{Title: "Dunlosky on retrieval practice and interleaving", URL: "https://example.com/dunlosky"}}, nil
}

func TestTutorRejectsRubricFromStoredReviewAndModel(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "tutor.sqlite"))
	t.Cleanup(func() { w.st.Close() })
	const front = "What does Anders Ericsson mean by deliberate practice?"
	const answer = "Target a weakness with coach-designed practice and repeat with feedback."
	const rubric = "The answer gets the concept wrong, reverses cause and effect"
	idea, err := w.us.CreateIdea(w.ctx, 0, "Learning science", "Retrieval practice and interleaving", "test", w.now())
	if err != nil {
		t.Fatal(err)
	}
	card, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: idea, Prompt: front, Answer: answer}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	review, err := w.us.RecordReview(w.ctx, store.Review{
		ItemID: card, At: w.now(), Verdict: srs.Missed, Answer: "idk", Reason: rubric, GradedPrompt: front, GradedExpected: answer,
	}, srs.State{}, false)
	if err != nil {
		t.Fatal(err)
	}
	teacher := &rubricTutor{}
	search := &offTopicTutorSearch{}
	w.app.Cfg.TestMode, w.app.Explainer, w.app.References = false, teacher, search
	result, err := w.app.Tutor(w.ctx, w.user, idea, card, review)
	if err != nil {
		t.Fatal(err)
	}
	if search.topic.Title != references.DeliberatePractice || search.topic.Parent != "" || search.topic.Prompt != front || search.topic.Answer != answer {
		t.Fatalf("incorrect reference grounding: %+v", search.topic)
	}
	in := teacher.input
	if in.Origin.Prompt != front || in.Origin.Answer != answer || in.Attempt == nil || *in.Attempt != "idk" || in.Summary != "" {
		t.Fatalf("incorrect tutor grounding: %+v", in)
	}
	input, _ := json.Marshal(in)
	output, _ := json.Marshal(result)
	for _, forbidden := range []string{rubric, "Test fixture:", "Retrieval practice", "Dunlosky"} {
		if strings.Contains(string(input), forbidden) || strings.Contains(string(output), forbidden) {
			t.Errorf("found %q in tutor input or output", forbidden)
		}
	}
	if !strings.Contains(result.Lesson.Explanation, "You skipped this one") || !strings.Contains(result.Lesson.Explanation, answer) ||
		len(result.Lesson.Steps) != 2 || len(result.Resources) != 3 {
		t.Fatalf("card-specific fallback missing: %+v", result)
	}
}

func TestTutorSpacingReviewUsesAConcreteWorkedExample(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "spacing.sqlite"))
	t.Cleanup(func() { w.st.Close() })
	const question = "Why does the spacing effect (distributed practice) beat massed cramming for long-term retention?"
	const expected = "Spreading study across time allows partial forgetting between sessions, so each retrieval takes more effort and builds a more durable memory than back-to-back repetition."
	idea, err := w.us.CreateIdea(w.ctx, 0, "Learning Science", "", "test", w.now())
	if err != nil {
		t.Fatal(err)
	}
	card, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: idea, Prompt: question, Answer: expected}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	review, err := w.us.RecordReview(w.ctx, store.Review{
		ItemID: card, At: w.now(), Verdict: srs.Missed,
		Answer: "It gives your brain time to rest.", GradedPrompt: question, GradedExpected: expected,
	}, srs.State{}, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.us.EditItemIdea(w.ctx, card, question, "An unrelated edited answer.", "Learning Science", w.now()); err != nil {
		t.Fatal(err)
	}
	got, err := w.app.Tutor(w.ctx, w.user, idea, card, review)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.Lesson.Explanation, "effort of recalling") || len(got.Lesson.Explanation) >= len(expected) || len(got.Lesson.Steps) != 2 {
		t.Fatalf("expected a short explanation of the graded snapshot and one worked example: %+v", got.Lesson)
	}
	if got.Title != references.SpacingEffect || !strings.Contains(got.Lesson.Simpler, "Finding it again") ||
		len(got.Resources) != 2 || got.Resources[0].Format() != "Video" || got.Resources[1].Format() != "Article" {
		t.Fatalf("missing alternate explanation or sources: %+v", got)
	}
	if steps := app.ReviewExample(question, expected, "Learning Science"); len(steps) != 2 ||
		steps[0] != got.Lesson.Steps[0] || steps[1] != got.Lesson.Steps[1] {
		t.Fatalf("review example differs from lesson: %+v", steps)
	}
	massed, spaced := got.Lesson.Steps[0].Body, got.Lesson.Steps[1].Body
	if !strings.Contains(massed, "manzana") || !strings.Contains(massed, "one sitting") ||
		!strings.Contains(spaced, "Monday, Wednesday and Friday") || !strings.Contains(spaced, "next week") {
		t.Fatalf("expected a worked comparison of cramming and spacing: %+v", got.Lesson.Steps)
	}
	live, err := w.app.Tutor(w.ctx, w.user, idea, card, 0)
	if err != nil || len(live.Lesson.Steps) != 0 {
		t.Fatalf("the edited answer should not get the snapshot's curated example: %+v, %v", live, err)
	}
}

func TestTutorGenericBrowserFallbackShowsTheAnswerOnce(t *testing.T) {
	w := newStudyWorld(t, filepath.Join(t.TempDir(), "generic.sqlite"))
	t.Cleanup(func() { w.st.Close() })
	const question, expected = "What did the sign beside the trail say?", "Stay on the marked path."
	idea, err := w.us.CreateIdea(w.ctx, 0, "Walk notes", "", "test", w.now())
	if err != nil {
		t.Fatal(err)
	}
	card, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: idea, Prompt: question, Answer: expected}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	review, err := w.us.RecordReview(w.ctx, store.Review{
		ItemID: card, At: w.now(), Verdict: srs.Missed,
		Answer: "The path was closed.", GradedPrompt: question, GradedExpected: expected,
	}, srs.State{}, false)
	if err != nil {
		t.Fatal(err)
	}
	browser, err := w.app.Tutor(w.ctx, w.user, idea, card, review)
	if err != nil || browser.Lesson.Explanation != expected || browser.Lesson.Why != "" || len(browser.Lesson.Steps) != 0 {
		t.Fatalf("browser fallback should stick to the answer: %+v, %v", browser, err)
	}
	for _, tc := range []struct{ answer, intro string }{
		{"The path was closed.", "Compare your answer with the core idea. "},
		{"?", "You skipped this one. Here’s the core idea. "},
	} {
		agent, err := w.app.CardTutor(w.ctx, w.user, card, tc.answer)
		if err != nil || agent.Lesson.Explanation != tc.intro+expected || len(agent.Lesson.Steps) != 2 ||
			agent.Lesson.Steps[0].Body != question || agent.Lesson.Steps[1].Body != expected {
			t.Fatalf("agent fallback should keep its response to %q: %+v, %v", tc.answer, agent, err)
		}
	}
}

func TestTutorOutputGuardRejectsGradingCopyInEveryLessonField(t *testing.T) {
	for _, unsafe := range []string{
		"The answer gets the concept wrong, reverses cause and effect",
		"Test fixture: right",
		"Grade demonstrated understanding of the concept the card asks for.",
	} {
		safe := studio.Tutorial{Title: "A concept", Why: "Its purpose", Explanation: "Its meaning",
			Steps: []studio.TutorialStep{{Label: "An example", Body: "A concrete case"}}}
		if !ai.SafeTutorLesson(safe) {
			t.Fatal("safe lesson was rejected")
		}
		for _, field := range []*string{&safe.Title, &safe.Why, &safe.Explanation, &safe.Simpler, &safe.Steps[0].Label, &safe.Steps[0].Body} {
			original := *field
			*field = unsafe
			if ai.SafeTutorLesson(safe) {
				t.Errorf("guard accepted %q", unsafe)
			}
			*field = original
		}
	}
}
