package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

const tutorTokenCap = 300_000
const tutorMicrosCap = 800_000
const tutorSearchMicros = 20_000
const tutorInputTokens = ai.ExplainInputChars + 1024

type ConceptTutor struct {
	Title     string                 `json:"title"`
	Lesson    studio.Tutorial        `json:"lesson"`
	Resources []references.Reference `json:"resources"`
}

type tutorFinder interface {
	FindTutor(context.Context, studio.Topic) ([]references.Reference, error)
	CanFindTutor() bool
}

// Tutor reads learner data only through the authenticated user's store. Only
// concept titles are sent to search. Review history is used in the model delta.
func (a *App) Tutor(ctx context.Context, user store.User, id, cardID, reviewID int64) (ConceptTutor, error) {
	us := a.Store.For(user.ID)
	idea, err := us.Idea(ctx, id)
	if err != nil {
		return ConceptTutor{}, err
	}
	cards, err := us.TutorCards(ctx, id)
	if err != nil {
		return ConceptTutor{}, err
	}
	line := func(text string, limit int) string { return ai.Clip(ai.PlainLine(text), limit) }
	in := ai.TutorInput{Title: line(idea.Title, 170), Summary: line(idea.Summary, 350)}
	for _, card := range cards {
		in.Cards = append(in.Cards, ai.StudioCard{Prompt: line(card.Prompt, 200), Answer: line(card.Answer, 280)})
	}

	var personalized ai.TutorInput
	personalized.Title = in.Title
	if cardID != 0 {
		card, err := us.Item(ctx, cardID)
		if err != nil {
			return ConceptTutor{}, err
		}
		if card.IdeaID != id {
			return ConceptTutor{}, store.ErrNotFound
		}
		prompt, answer := card.Prompt, card.Answer
		if reviewID != 0 {
			review, err := us.Review(ctx, reviewID)
			if err != nil {
				return ConceptTutor{}, err
			}
			if review.ItemID != cardID {
				return ConceptTutor{}, store.ErrNotFound
			}
			if review.GradedPrompt != "" {
				prompt, answer = review.GradedPrompt, review.GradedExpected
			}
			if review.Reveal || review.Verdict != srs.Right {
				personalized.Misses = append(personalized.Misses,
					ai.TutorMiss{Question: line(prompt, 145), Answer: line(review.Answer, 170), Reason: line(review.Reason, 165)})
			}
		}
		personalized.Origin = ai.StudioCard{Prompt: line(prompt, 375), Answer: line(answer, 550)}
	} else if reviewID != 0 {
		return ConceptTutor{}, store.ErrNotFound
	}

	misses, err := us.TutorMisses(ctx, id, a.now().AddDate(0, 0, -30))
	if err != nil {
		return ConceptTutor{}, err
	}
	for _, review := range misses {
		if review.ID != reviewID && len(personalized.Misses) < 3 {
			personalized.Misses = append(personalized.Misses, ai.TutorMiss{
				Question: line(review.GradedPrompt, 145), Answer: line(review.Answer, 170), Reason: line(review.Reason, 165),
			})
		}
	}
	mastered, err := us.TutorMastered(ctx, id, EndOfDay(user, a.now()))
	if err != nil {
		return ConceptTutor{}, err
	}
	for _, title := range mastered {
		personalized.Mastered = append(personalized.Mastered, line(title, 100))
	}

	topic := studio.Topic{Title: in.Title}
	if idea.ParentID != 0 {
		parent, err := us.Idea(ctx, idea.ParentID)
		if err != nil {
			return ConceptTutor{}, err
		}
		topic.Parent = line(parent.Title, 170)
	}

	model, _ := a.Explainer.(ai.TutorTeacher)
	regular, cheap := "", ""
	if model != nil && !a.Cfg.TestMode {
		regular, cheap = model.TutorModels()
	}
	base := fallbackTutorial(in)
	base = tutorCached(ctx, a, user.ID, id, "base-v1", []any{in, regular, cheap}, base,
		func(work context.Context) (studio.Tutorial, bool) {
			return a.generateTutor(work, us, model, regular, cheap, in, 550)
		})
	lesson := base
	if cardID != 0 || len(personalized.Misses)+len(personalized.Mastered) > 0 {
		if cardID != 0 {
			lesson.Steps = recallSteps(personalized.Origin)
		}
		if len(personalized.Misses) > 0 && personalized.Misses[0].Reason != "" {
			lesson.Explanation = personalized.Misses[0].Reason + " " + base.Explanation
		}
		personalized.Base = &base
		lesson = tutorCached(ctx, a, user.ID, id, "delta-v1", []any{personalized, regular, cheap}, lesson,
			func(work context.Context) (studio.Tutorial, bool) {
				return a.generateTutor(work, us, model, cheap, cheap, personalized, 340)
			})
	}
	return ConceptTutor{Title: idea.Title, Lesson: lesson, Resources: a.tutorResources(ctx, us, user.ID, id, topic)}, ctx.Err()
}

func fallbackTutorial(in ai.TutorInput) studio.Tutorial {
	curated, _ := studio.Curated(in.Title)
	if curated.Intuition != "" {
		return studio.Tutorial{Explanation: curated.Intuition, Steps: []studio.TutorialStep{
			{Label: "Follow the reasoning", Body: curated.Why},
			{Label: "Try the example", Body: curated.Example},
		}}
	}
	explanation := in.Summary
	if len(in.Cards) > 0 {
		if explanation == "" {
			explanation = in.Cards[0].Answer
		}
		return studio.Tutorial{Explanation: explanation, Steps: recallSteps(in.Cards[0])}
	}
	if explanation == "" {
		explanation = "Start with a definition of " + in.Title + " and identify the detail that distinguishes it from a similar idea."
	}
	return studio.Tutorial{Explanation: explanation, Steps: []studio.TutorialStep{
		{Label: "Find a case", Body: "Pick one instance of " + in.Title + " and name the detail that makes it an example."},
		{Label: "Change one detail", Body: "Change that detail and decide whether the example still fits."},
	}}
}

func recallSteps(card ai.StudioCard) []studio.TutorialStep {
	return []studio.TutorialStep{
		{Label: "Work from the question", Body: card.Prompt},
		{Label: "Compare with the expected answer", Body: card.Answer},
	}
}

func (a *App) generateTutor(ctx context.Context, us *store.UserStore, model ai.TutorTeacher, regular, cheap string, in ai.TutorInput, limit int) (studio.Tutorial, bool) {
	if regular == "" || a.Cfg.AIKillSwitch {
		return studio.Tutorial{}, false
	}
	tokens := int64(tutorInputTokens + limit)
	admitted, downgraded, err := us.AdmitTutor(ctx, a.now(), tokens,
		BudgetMicros(regular, tutorInputTokens, int64(limit)), BudgetMicros(cheap, tutorInputTokens, int64(limit)), tutorTokenCap, tutorMicrosCap)
	if err != nil {
		a.Log.WarnContext(ctx, "tutor budget unavailable", "err", err)
	}
	if err != nil || !admitted {
		return studio.Tutorial{}, false
	}
	if downgraded {
		regular = cheap
	}
	lesson, err := model.TeachTutor(ctx, regular, in, limit)
	if err != nil {
		a.Log.WarnContext(ctx, "tutor provider unavailable")
	}
	return lesson, err == nil
}

func (a *App) tutorResources(ctx context.Context, us *store.UserStore, uid, id int64, topic studio.Topic) []references.Reference {
	editorial := references.Clean(references.Editorial(topic))
	fallback := editorial
	if len(fallback) == 0 {
		fallback = []references.Reference{{
			Title: "Retrieval practice", URL: "https://www.learningscientists.org/retrieval-practice", Source: "The Learning Scientists",
			Summary: "Use these practice techniques with the worked example above.",
		}}
	}
	finder, enabled := a.References.(tutorFinder)
	if !enabled || !finder.CanFindTutor() {
		return fallback
	}
	return tutorCached(ctx, a, uid, id, "resources-v1", topic, fallback,
		func(work context.Context) ([]references.Reference, bool) {
			if a.Cfg.AIKillSwitch {
				return nil, false
			}
			ok, _, err := us.AdmitTutor(work, a.now(), 0, tutorSearchMicros, tutorSearchMicros, tutorTokenCap, tutorMicrosCap)
			if !ok || err != nil {
				return nil, false
			}
			results, err := finder.FindTutor(work, topic)
			if err != nil {
				a.Log.WarnContext(work, "tutor reference search unavailable")
				return nil, false
			}
			if combined := references.Clean(append(results, editorial...)); len(combined) > 0 {
				return combined, true
			}
			return fallback, true
		})
}

func tutorCached[T any](ctx context.Context, a *App, uid, id int64, kind string, input any, fallback T, load func(context.Context) (T, bool)) T {
	raw, _ := json.Marshal(input)
	hash := fmt.Sprintf("%x", sha256.Sum256(append([]byte(kind+"\x00"), raw...)))
	us := a.Store.For(uid)
	read := func(work context.Context) (T, bool) {
		var result T
		body, err := us.TutorCache(work, id, hash, a.now())
		if err != nil {
			a.Log.WarnContext(work, "tutor cache read failed", "err", err)
		}
		ok := len(body) != 0 && json.Unmarshal(body, &result) == nil
		return result, ok
	}
	if value, ok := read(ctx); ok {
		return value
	}
	job := a.studioLoads.DoChan(fmt.Sprintf("tutor/%d/%d/%s", uid, id, hash), func() (any, error) {
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), ai.ExplainTimeout)
		defer cancel()
		if value, ok := read(work); ok {
			return value, nil
		}
		value, ok := load(work)
		if !ok {
			return fallback, nil
		}
		body, err := json.Marshal(value)
		now := a.now()
		if err == nil {
			err = us.SaveTutorCache(work, id, hash, body, now, now.Add(7*24*time.Hour))
		}
		if err != nil {
			a.Log.WarnContext(work, "tutor cache write failed", "err", err)
		}
		return value, nil
	})
	select {
	case response := <-job:
		return response.Val.(T)
	case <-ctx.Done():
		return fallback
	}
}
