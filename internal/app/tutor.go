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
	Question  string                 `json:"-"` // Saved card context for the lesson page only.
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

	return a.teachTutor(ctx, user.ID, id, cardID != 0, in, topic, fallbackTutorial(in))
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
	fallback := fallbackTutorial(in)
	// The agent tutor returns explicit recall steps even when there is
	// no worked example to show in a browser lesson.
	if len(fallback.Steps) == 0 {
		prompt := card.Prompt
		if !ai.SafeTutorText(prompt) {
			prompt = "Recall what the card asks you to explain."
		}
		fallback.Why = "Use the core idea to answer this card in your own words."
		fallback.Steps = []studio.TutorialStep{
			{Label: "Start with the question", Body: prompt},
			{Label: "Connect it to the core idea", Body: fallback.Explanation},
		}
	}
	if in.Title != references.DeliberatePractice {
		if tutorAttemptSkipped(answer) {
			fallback.Explanation = "You skipped this one. Here’s the core idea. " + fallback.Explanation
		} else {
			fallback.Explanation = "Compare your answer with the core idea. " + fallback.Explanation
		}
	}
	return a.teachTutor(ctx, user.ID, card.IdeaID, true, in, topic, fallback)
}

func (a *App) teachTutor(ctx context.Context, uid, id int64, cardScoped bool, in ai.TutorInput, topic studio.Topic, fallback studio.Tutorial) (ConceptTutor, error) {
	model, _ := a.Explainer.(ai.TutorTeacher)
	modelName := ""
	if model != nil && !a.Cfg.TestMode {
		regular, cheap := model.TutorModels()
		modelName = regular
		if cardScoped {
			modelName = cheap
		}
	}
	lesson := tutorCached(ctx, a, uid, id, "lesson-v7", []any{in, modelName}, studio.Tutorial{}, ai.ExplainTimeout,
		func(work context.Context) (studio.Tutorial, bool) {
			return a.generateTutor(work, model, modelName, in, 550)
		})
	if !groundedTutorLesson(in, lesson) {
		lesson = fallback
		if !ai.SafeTutorLesson(lesson) {
			lesson = studio.Tutorial{Explanation: "Open the card to revisit the core idea."}
		}
	} else if lesson.Simpler == "" && fallback.Simpler != lesson.Explanation {
		lesson.Simpler = fallback.Simpler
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
	result := ConceptTutor{Title: title, Lesson: lesson, Resources: resources}
	if question := ai.PlainLine(in.Origin.Prompt); question != title && ai.SafeTutorText(question) {
		result.Question = question
	}
	return result, ctx.Err()
}

// ReviewExample returns the same reviewed example as the lesson without
// requesting a model, reading a learner's history, or changing their session.
func ReviewExample(prompt, answer, concept string) []studio.TutorialStep {
	topic := references.TutorCardTopic(prompt, answer, concept)
	lesson := fallbackTutorial(ai.TutorInput{
		Title: topic.Title, Origin: ai.StudioCard{Prompt: prompt, Answer: answer},
	})
	if !ai.SafeTutorLesson(lesson) {
		return nil
	}
	return lesson.Steps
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
	if title == references.SpacingEffect {
		return "An easy practice round can hide what you’ll struggle to recall later.", []studio.TutorialStep{
			{Label: "Cram", Body: "Learn manzana (apple). Test yourself three times in one sitting. The word is still fresh."},
			{Label: "Space it out", Body: "Test yourself on Monday, Wednesday and Friday. Finding manzana again takes effort. That helps it stick until next week."},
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
		lesson := studio.Tutorial{Explanation: answer}
		switch in.Title {
		case references.SpacingEffect:
			lesson.Explanation = "You forget a little between sessions. The effort of recalling the answer helps you remember it longer."
			lesson.Simpler = "Wait until the word starts to slip away. Finding it again is the part that helps you remember."
		case references.DeliberatePractice:
			lesson.Simpler = "Pick one thing you keep getting wrong. Have someone show you how to fix it. Try that part again."
		case "NATO phonetic alphabet":
			lesson.Simpler = "A single letter is easy to mishear. Say a whole word that starts with it."
		}
		if why, steps := cardExample(in.Title, in.Origin.Prompt, answer); len(steps) > 0 {
			lesson.Why, lesson.Steps = why, steps
		} else if copy, ok := studio.CuratedLearn(in.Title, ""); ok {
			lesson.Why = copy.Why
			if copy.Plate != nil {
				lesson.Simpler = copy.Plate.Caption
			}
			lesson.Steps = []studio.TutorialStep{
				{Label: "Picture the situation", Body: copy.Like},
				{Label: "Apply the idea", Body: copy.Example},
			}
		}
		if in.Attempt != nil && in.Title == references.DeliberatePractice {
			if tutorAttemptSkipped(*in.Attempt) {
				lesson.Explanation = "You skipped this one. Here’s the core idea. " + answer
			} else {
				lesson.Explanation = "Repeating a task gives you more attempts. In deliberate practice, feedback tells you what to change on the next attempt. " + answer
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

func tutorAttemptSkipped(attempt string) bool {
	switch strings.Trim(strings.ToLower(strings.TrimSpace(attempt)), ".!?") {
	case "", "idk", "i don't know", "i don’t know":
		return true
	}
	return false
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
	text.WriteString(lesson.Title + " " + lesson.Why + " " + lesson.Explanation + " " + lesson.Simpler)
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
