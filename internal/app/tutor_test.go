package app_test

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"scry/internal/ai"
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
		for _, field := range []*string{&safe.Title, &safe.Why, &safe.Explanation, &safe.Steps[0].Label, &safe.Steps[0].Body} {
			original := *field
			*field = unsafe
			if ai.SafeTutorLesson(safe) {
				t.Errorf("guard accepted %q", unsafe)
			}
			*field = original
		}
	}
}
