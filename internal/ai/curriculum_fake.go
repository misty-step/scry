package ai

import (
	"context"
	"errors"
	"strings"
)

// Deterministic test-mode proposals. Test mode selects authored teaching
// examples by subject and never evaluates a learner's reply.
func (f *FakeExplainer) DraftCurriculum(ctx context.Context, in CurriculumInput) (CurriculumAdvice, Usage, error) {
	use := Usage{Model: "test-explain", InputTokens: 600, OutputTokens: 170}
	if f.Mode == "fail" || ctx.Err() != nil {
		return CurriculumAdvice{}, use, errors.New("test planner unavailable")
	}
	for _, c := range in.Cards {
		subject := strings.ToLower(c.Topic + " " + c.Question)
		switch {
		case strings.Contains(subject, "opportunity cost"):
			return CurriculumAdvice{
				CardID: c.ID, Kind: "check", Title: "One free evening",
				Reason:       "A choice between activities tests whether you can apply opportunity cost.",
				Counterpoint: "You may already know the definition. The choice is a separate check.",
				Question:     "You have one free evening. You choose a film over your next best option, a concert. Both are free. What is the opportunity cost?",
				Answer:       "The value of attending the concert you gave up.",
				Lesson:       "Even free tickets cost time. Choosing the film means giving up the experience of the concert.",
				Followup:     "If the tradeoff is clear, try a choice with three options. Otherwise compare what you gain with what you give up.",
			}, use, nil
		case strings.Contains(subject, "storage strength") && strings.Contains(subject, "retrieval"):
			return CurriculumAdvice{
				CardID: c.ID, Kind: "check", Title: "A familiar song",
				Reason:       "This distinction is easier to test when learning and recall point in different directions.",
				Counterpoint: "It may be the names that are confusing.",
				Question:     "You can repeat a tune you just heard but need the first notes to sing an old favorite. Which is easier to retrieve now? Which is probably better learned?",
				Answer:       "The new tune is easier to retrieve now. The old favorite is probably better learned.",
				Lesson:       "A cue can bring back a song after years. You learned it well even though it took help to start.",
				Followup:     "Try another example later. If the names were confusing, pair storage with learning and retrieval with access now.",
			}, use, nil
		}
	}
	if len(in.Cards) == 0 {
		return CurriculumAdvice{}, use, nil
	}
	c := in.Cards[0]
	p := CurriculumAdvice{
		CardID: c.ID, Kind: "check", Title: "Explain it from memory",
		Reason:       "This question gives you a chance to explain the idea without looking at the key.",
		Counterpoint: "One practice answer cannot tell us how long you’ll remember it.",
		Question:     "Explain in your own words. " + c.Question, Answer: c.Answer,
		Lesson:   "Cover the answer and explain the idea to someone who has never studied it. Compare the key idea with your explanation.",
		Followup: "If the explanation is clear, try it later without a hint. Otherwise revisit the example first.",
	}
	if !ValidCurriculumAdvice(p) {
		return CurriculumAdvice{}, use, nil
	}
	return p, use, nil
}

func (f *FakeExplainer) ReviewCurriculum(ctx context.Context, in CurriculumInput, p CurriculumAdvice) (bool, Usage, error) {
	return ValidCurriculumAdvice(p), Usage{Model: "test-explain", InputTokens: 750, OutputTokens: 8}, ctx.Err()
}
