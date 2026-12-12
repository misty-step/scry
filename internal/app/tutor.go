package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/store"
	"scry/internal/studio"
)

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
// card or concept text is sent to search. Review history goes only to the tutor.
func (a *App) Tutor(ctx context.Context, user store.User, id, cardID, reviewID int64) (ConceptTutor, error) {
	us := a.Store.For(user.ID)
	idea, err := us.Idea(ctx, id)
	if err != nil {
		return ConceptTutor{}, err
	}
	in := ai.TutorInput{Title: idea.Title, Summary: idea.Summary}
	topic := studio.Topic{Title: idea.Title}
	if cardID != 0 {
		card, err := us.Item(ctx, cardID)
		if err != nil {
			return ConceptTutor{}, err
		}
		if card.IdeaID != id {
			return ConceptTutor{}, store.ErrNotFound
		}
		in.Origin = ai.StudioCard{Prompt: card.Prompt, Answer: card.Answer}
		if reviewID != 0 {
			review, err := us.Review(ctx, reviewID)
			if err != nil {
				return ConceptTutor{}, err
			}
			if review.ItemID != cardID {
				return ConceptTutor{}, store.ErrNotFound
			}
			if review.GradedPrompt != "" {
				in.Origin = ai.StudioCard{Prompt: review.GradedPrompt, Answer: review.GradedExpected}
			}
			in.Attempt = &review.Answer
		}
		topic = references.TutorCardTopic(in.Origin.Prompt, in.Origin.Answer, idea.Title)
		in.Title, in.Summary = topic.Title, ""
	} else {
		if reviewID != 0 {
			return ConceptTutor{}, store.ErrNotFound
		}
		cards, err := us.TutorCards(ctx, id)
		if err != nil {
			return ConceptTutor{}, err
		}
		for _, card := range cards {
			in.Cards = append(in.Cards, ai.StudioCard{Prompt: ai.Clip(ai.PlainLine(card.Prompt), 200), Answer: ai.Clip(ai.PlainLine(card.Answer), 280)})
		}
	}

	misses, err := us.TutorMisses(ctx, id, a.now().AddDate(0, 0, -30))
	if err != nil {
		return ConceptTutor{}, err
	}
	for _, review := range misses {
		if review.ID != reviewID {
			in.Misses = append(in.Misses, ai.TutorMiss{
				Question: ai.Clip(ai.PlainLine(review.GradedPrompt), 145),
				Answer:   ai.Clip(ai.PlainLine(review.Answer), 170),
			})
		}
	}
	in.Mastered, err = us.TutorMastered(ctx, id, EndOfDay(user, a.now()))
	if err != nil {
		return ConceptTutor{}, err
	}

	return a.teachTutor(ctx, user.ID, id, cardID != 0, in, topic)
}

// CardTutor teaches the current card using only its question, expected answer
// and this attempt. It can be called without starting or changing Study.
func (a *App) CardTutor(ctx context.Context, user store.User, cardID int64, answer string) (ConceptTutor, error) {
	card, err := a.Store.For(user.ID).Item(ctx, cardID)
	if err != nil {
		return ConceptTutor{}, err
	}
	topic := references.TutorCardTopic(card.Prompt, card.Answer, card.IdeaTitle)
	in := ai.TutorInput{
		Title: topic.Title, Origin: ai.StudioCard{Prompt: card.Prompt, Answer: card.Answer}, Attempt: &answer,
	}
	return a.teachTutor(ctx, user.ID, card.IdeaID, true, in, topic)
}

func (a *App) teachTutor(ctx context.Context, uid, id int64, cardScoped bool, in ai.TutorInput, topic studio.Topic) (ConceptTutor, error) {
	model, _ := a.Explainer.(ai.TutorTeacher)
	modelName := ""
	if model != nil && !a.Cfg.TestMode {
		regular, cheap := model.TutorModels()
		modelName = regular
		if cardScoped {
			modelName = cheap
		}
	}
	fallback := fallbackTutorial(in)
	if !ai.SafeTutorLesson(fallback) {
		fallback = studio.Tutorial{Explanation: "Open the card to revisit the core idea."}
	}
	lesson := tutorCached(ctx, a, uid, id, "lesson-v5", []any{in, modelName}, fallback, ai.ExplainTimeout,
		func(work context.Context) (studio.Tutorial, bool) {
			return a.generateTutor(work, model, modelName, in, 550)
		})
	if !groundedTutorLesson(in, lesson) {
		lesson = fallback
	}
	title := in.Title
	if (!cardScoped || title == "") && lesson.Title != "" {
		title = lesson.Title
	}
	if title == "" {
		title = ai.PlainLine(in.Origin.Prompt)
	}
	if !ai.SafeTutorText(title) {
		title = "Card tutor"
	}
	lesson.Title = "" // The card tutor envelope owns the visible title.
	var resources []references.Reference
	for _, ref := range a.tutorResources(ctx, uid, id, topic) {
		if ai.SafeTutorText(ref.Title) && ai.SafeTutorText(ref.Summary) && ai.SafeTutorText(ref.Source) && ai.SafeTutorText(ref.URL) {
			resources = append(resources, ref)
		}
	}
	return ConceptTutor{Title: title, Lesson: lesson, Resources: resources}, ctx.Err()
}

// Reuse the same worked example in the short lesson and the review tutor.
// Match a specific card before consulting its broader library grouping.
func cardExample(title, prompt, answer string) (string, []studio.TutorialStep) {
	if title == references.DeliberatePractice {
		return "A specific target and feedback make each repetition a chance to improve.", []studio.TutorialStep{
			{Label: "Isolate the hard part", Body: "A violin teacher notices an uneven shift and assigns a two-note drill at a slower tempo."},
			{Label: "Use feedback and repeat", Body: "The player listens for a clean landing, adjusts finger placement, and repeats the shift before returning to the phrase."},
		}
	}
	if letter, ok := strings.CutPrefix(prompt, "NATO alphabet: "); ok && len(letter) == 1 {
		return "A shared code word helps listeners distinguish letters that sound alike.", []studio.TutorialStep{
			{Label: "Read a code over a noisy phone line", Body: "You need to pass on the code " + letter + "7. The letter alone can be hard to hear."},
			{Label: "Substitute the agreed word", Body: "Say “" + answer + " Seven”. The listener can recover " + letter + " even if part of the word drops out."},
		}
	}
	return "", nil
}

func fallbackTutorial(in ai.TutorInput) studio.Tutorial {
	if in.Origin.Prompt != "" {
		answer := in.Origin.Answer
		if !ai.SafeTutorText(answer) {
			answer = "Open the card to read its expected answer."
		}
		lesson := studio.Tutorial{
			Why:         "Use the core idea to answer this card in your own words.",
			Explanation: answer,
			Steps: []studio.TutorialStep{
				{Label: "Start with the question", Body: in.Origin.Prompt},
				{Label: "Connect it to the core idea", Body: answer},
			},
		}
		if !ai.SafeTutorText(lesson.Steps[0].Body) {
			lesson.Steps[0].Body = "Recall what the card asks you to explain."
		}
		if copy, ok := studio.CuratedLearn(in.Title, ""); ok {
			lesson.Why = copy.Why
			lesson.Steps = []studio.TutorialStep{
				{Label: "Picture the situation", Body: copy.Like},
				{Label: "Apply the idea", Body: copy.Example},
			}
		}
		if why, steps := cardExample(in.Title, in.Origin.Prompt, answer); len(steps) > 0 {
			lesson.Why, lesson.Steps = why, steps
		}
		if in.Attempt != nil {
			attempt := strings.TrimSpace(*in.Attempt)
			switch strings.Trim(strings.ToLower(attempt), ".!?") {
			case "", "idk", "i don't know", "i don’t know":
				lesson.Explanation = "You skipped this one. Here’s the core idea. " + answer
			default:
				lesson.Explanation = "Compare your answer with the core idea. " + answer
				if in.Title == references.DeliberatePractice {
					lesson.Explanation = "Repeating a task gives you more attempts. In deliberate practice, feedback tells you what to change on the next attempt. " + answer
				}
			}
		}
		return lesson
	}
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

func (a *App) generateTutor(ctx context.Context, model ai.TutorTeacher, modelName string, in ai.TutorInput, limit int) (studio.Tutorial, bool) {
	if modelName == "" {
		return studio.Tutorial{}, false
	}
	lesson, err := model.TeachTutor(ctx, modelName, in, limit)
	if err != nil {
		a.Log.WarnContext(ctx, "tutor provider unavailable")
	}
	return lesson, err == nil && groundedTutorLesson(in, lesson)
}

// Keep the known mixed-deck regression out of generated lessons as well as
// search results. The card may legitimately mention these ideas in a contrast.
func groundedTutorLesson(in ai.TutorInput, lesson studio.Tutorial) bool {
	if !ai.SafeTutorLesson(lesson) || strings.TrimSpace(lesson.Explanation) == "" || len(lesson.Steps) < 2 {
		return false
	}
	if in.Title != references.DeliberatePractice {
		return true
	}
	card := strings.ToLower(in.Origin.Prompt + " " + in.Origin.Answer)
	explanation := strings.ToLower(lesson.Explanation)
	if !strings.Contains(explanation, "deliberate practice") && !strings.Contains(explanation, "ericsson") && !strings.Contains(explanation, "feedback") {
		return false
	}
	var text strings.Builder
	text.WriteString(lesson.Title + " " + lesson.Why + " " + lesson.Explanation)
	for _, step := range lesson.Steps {
		text.WriteString(" " + step.Label + " " + step.Body)
	}
	output := strings.ToLower(text.String())
	for _, topic := range []string{"dunlosky", "retrieval practice", "interleaving"} {
		if strings.Contains(output, topic) && !strings.Contains(card, topic) {
			return false
		}
	}
	return true
}

func (a *App) tutorResources(ctx context.Context, uid, id int64, topic studio.Topic) []references.Reference {
	editorial := references.TutorEditorial(topic)
	finder, enabled := a.References.(tutorFinder)
	if !enabled || !finder.CanFindTutor() {
		return references.SelectTutor(topic, editorial)
	}
	return tutorCached(ctx, a, uid, id, "resources-v2", topic, references.SelectTutor(topic, editorial), ai.ExplainTimeout,
		func(work context.Context) ([]references.Reference, bool) {
			results, err := finder.FindTutor(work, topic)
			if err != nil {
				a.Log.WarnContext(work, "tutor reference search unavailable")
				return nil, false
			}
			return references.SelectTutor(topic, append(editorial, results...)), true
		})
}

func tutorCached[T any](ctx context.Context, a *App, uid, id int64, kind string, input any, fallback T, timeout time.Duration, load func(context.Context) (T, bool)) T {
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
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), timeout)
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
