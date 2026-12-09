package app

import (
	"context"
	"errors"
	"strings"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

// Learn first ([LEARN-1]). A learner who meets a card they do not know yet
// asks to be taught in place: three plain lines and a plate, short
// follow-up questions, then one light check. None of it is a review. The
// session stays in PhaseAsking on the same card, nothing is written to the
// card's history or schedule, and the learner goes back to the waiting card
// to recall it, which is what FSRS grades and schedules.

var (
	// ErrNotTeachable is an exact text: it is learned word for word, so a
	// concept lesson has nothing to ground.
	ErrNotTeachable = errors.New("only concept cards have a lesson")
	// ErrTutorUnavailable means a follow-up could not be answered just now.
	ErrTutorUnavailable = errors.New("the tutor is unavailable")
)

// Where a lesson's words came from.
const (
	TeachCurated = "curated" // reviewed text and a local plate
	TeachTutor   = "tutor"   // written by the tutor model
	TeachCard    = "card"    // the card's own answer: no tutor was available
)

// Teach is the lesson for one card.
type Teach struct {
	Card      store.Item
	Grounding studio.Grounding
	Source    string
	// Aid is the card's own supplemental visual, served by the media proxy.
	Aid store.VisualAid
	// CanDraw reports that a plate can be generated for this lesson.
	CanDraw bool
	// CanAsk reports that follow-up questions can be answered.
	CanAsk bool
	// Level is the Concept's rung on the mastery ladder ([LADDER-1]).
	Level srs.Level
	Steps []TeachStep
}

// The tutor's questions, in the order they are asked.
const (
	StepProbe = "probe" // a leading question before any explanation
	StepApply = "apply" // use the idea in a fresh case
	StepDevil = "devil" // rebut a plausible wrong claim
)

// TeachStep is one question of the lesson. Exactly one is on stage at a time.
type TeachStep struct {
	Kind     string
	Question string
	Expected string
}

func teachSteps(card store.Item, g studio.Grounding) []TeachStep {
	var steps []TeachStep
	add := func(kind string, c studio.GroundingCheck) {
		if c.Question != "" && c.Expected != "" {
			steps = append(steps, TeachStep{kind, c.Question, c.Expected})
		}
	}
	add(StepProbe, g.Probe)
	if g.Check.Question != "" && g.Check.Expected != "" {
		add(StepApply, g.Check)
	} else {
		// No tutor wrote a question: ask for the card's own answer, in
		// the learner's words.
		steps = append(steps, TeachStep{StepApply, ai.FallbackCheckQuestion, card.Answer})
	}
	add(StepDevil, g.Devil)
	return steps
}

// TeachReply is one answered follow-up.
type TeachReply struct {
	Ask   string `json:"ask"`
	Reply string `json:"reply"`
}

// TeachVerdict is the model's judgment of the light check. It is practice:
// no review is recorded and no schedule moves.
type TeachVerdict struct {
	Verdict  srs.Verdict
	Reason   string
	Expected string
}

// Teach reads the lesson for one of the learner's own concept cards.
func (a *App) Teach(ctx context.Context, u store.User, cardID int64) (Teach, error) {
	us := a.Store.For(u.ID)
	card, err := us.Item(ctx, cardID) // scoped: another learner's card is not found
	if err != nil {
		return Teach{}, err
	}
	if card.Exact {
		return Teach{}, ErrNotTeachable
	}
	t := Teach{Card: card}
	t.Grounding, t.Source = a.grounding(ctx, u, card)
	t.Steps = teachSteps(card, t.Grounding)
	_, grounder := a.Explainer.(ai.Grounder)
	t.CanAsk = grounder || t.Source == TeachCurated
	if t.Level, err = us.ConceptLevel(ctx, card.IdeaID); err != nil {
		a.Log.WarnContext(ctx, "lesson: reading mastery level", "err", err)
	}
	if t.Grounding.Plate != nil {
		return t, nil
	}
	aids, err := us.VisualAids(ctx, card.ID, false)
	if err != nil {
		a.Log.WarnContext(ctx, "lesson: reading card visuals", "err", err)
	}
	t.Aid = aids.Supplemental
	t.CanDraw = t.Aid.ID == 0 && t.Grounding.Plate == nil && a.canDrawPlates() && platePrompt(t.Grounding) != ""
	return t, nil
}

func (a *App) grounding(ctx context.Context, u store.User, card store.Item) (studio.Grounding, string) {
	if g, ok := studio.CuratedGrounding(card.Prompt); ok {
		return g, TeachCurated
	}
	fallback := studio.Grounding{What: ai.Clip(ai.PlainLine(card.Answer), ai.GroundLineChars)}
	if idea, err := a.Store.For(u.ID).Idea(ctx, card.IdeaID); err == nil {
		fallback.Why = ai.Clip(ai.PlainLine(idea.Summary), ai.GroundLineChars)
	}
	if !ai.SafeGrounding(fallback) {
		fallback = studio.Grounding{What: "Open the card to read its answer."}
	}
	grounder, ok := a.Explainer.(ai.Grounder)
	if !ok {
		return fallback, TeachCard
	}
	in := ai.GroundInput{Topic: card.IdeaTitle, Question: card.Prompt, Expected: card.Answer}
	g := tutorCached(ctx, a, u.ID, card.IdeaID, "ground-v1", []any{in, ai.ExplainModel(a.Explainer)}, fallback,
		func(work context.Context) (studio.Grounding, bool) {
			reservation, err := a.reserve(work, u.ID, a.ExplainBudget())
			if err != nil {
				if !errors.Is(err, ErrAllowance) && !errors.Is(err, ErrPlanEnded) {
					a.Log.ErrorContext(work, "grounding reservation failed", "err", err, "user", u.ID)
				}
				return studio.Grounding{}, false
			}
			out, use, err := grounder.Ground(work, in)
			a.settle(u.ID, reservation, "judge", use, 0)
			if err != nil || out.What == "" || !ai.SafeGrounding(out) {
				a.Log.WarnContext(work, "grounding unavailable; using the card", "err", err, "user", u.ID, "item", card.ID)
				return studio.Grounding{}, false
			}
			return out, true
		})
	// A tutor's grounding always has its analogy; the card fallback never does.
	if g.Analogy != "" {
		return g, TeachTutor
	}
	return g, TeachCard
}

// TeachAsk answers one follow-up about a card's concept. A quick follow-up
// on a curated lesson has a reviewed reply and needs no model. Anything
// else is one bounded, metered tutor call.
func (a *App) TeachAsk(ctx context.Context, u store.User, cardID int64, kind, ask string, thread []ai.FollowTurn) (TeachReply, error) {
	t, err := a.Teach(ctx, u, cardID)
	if err != nil {
		return TeachReply{}, err
	}
	ask = strings.Join(strings.Fields(ask), " ")
	switch kind {
	case ai.FollowWhy, ai.FollowExample, ai.FollowCompare:
		ask = ai.FollowAsk(kind, t.Grounding.Contrast)
	default:
		kind = ""
	}
	if ask == "" {
		return TeachReply{}, fieldErr("ask", "Type a question first.")
	}
	if len([]rune(ask)) > ai.FollowAskChars {
		return TeachReply{}, fieldErr("ask", "Keep the question under 300 characters.")
	}
	if len(thread) >= ai.FollowMaxTurns {
		return TeachReply{}, fieldErr("ask", "That's the most follow-ups for one lesson. Try the check below.")
	}
	g := t.Grounding
	if reviewed := map[string]string{ai.FollowWhy: g.WhyMore, ai.FollowExample: g.Example, ai.FollowCompare: g.Compare}[kind]; reviewed != "" {
		return TeachReply{Ask: ask, Reply: reviewed}, nil
	}
	grounder, ok := a.Explainer.(ai.Grounder)
	if !ok {
		return TeachReply{}, ErrTutorUnavailable
	}
	in := ai.FollowUpInput{Question: t.Card.Prompt, Expected: t.Card.Answer, What: g.What, Why: g.Why, Analogy: g.Analogy, Kind: kind, Ask: ask}
	for _, turn := range thread {
		in.Thread = append(in.Thread, ai.FollowTurn{Ask: ai.Clip(ai.PlainLine(turn.Ask), ai.FollowAskChars), Reply: ai.Clip(ai.PlainLine(turn.Reply), ai.FollowReplyChars)})
	}
	reservation, err := a.reserve(ctx, u.ID, a.ExplainBudget())
	if err != nil {
		return TeachReply{}, err
	}
	timeout := a.Cfg.ExplainTimeout
	if timeout <= 0 {
		timeout = ai.ExplainTimeout
	}
	work, cancel := context.WithTimeout(ctx, timeout)
	reply, use, err := grounder.FollowUp(work, in)
	cancel()
	a.settle(u.ID, reservation, "judge", use, 0)
	reply = ai.ClampFollowUp(reply)
	if err != nil || reply == "" {
		a.Log.WarnContext(ctx, "follow-up unavailable", "err", err, "user", u.ID, "item", cardID)
		return TeachReply{}, ErrTutorUnavailable
	}
	return TeachReply{Ask: ask, Reply: reply}, nil
}

// TeachCheck judges the learner's answer to one of the lesson's questions.
// The model decides, with its one-line reason: there is no self-rating and
// no matcher. It is practice only: nothing is recorded against the card and
// the session does not move.
func (a *App) TeachCheck(ctx context.Context, u store.User, cardID int64, kind, answer string) (TeachVerdict, error) {
	t, err := a.Teach(ctx, u, cardID)
	if err != nil {
		return TeachVerdict{}, err
	}
	step, ok := t.Step(kind)
	if !ok {
		return TeachVerdict{}, store.ErrNotFound
	}
	answer = NormalizeAnswer(answer)
	if strings.TrimSpace(answer) == "" {
		return TeachVerdict{}, fieldErr("answer", "Write a line first, or choose Just tell me.")
	}
	if len([]rune(answer)) > 1000 {
		return TeachVerdict{}, fieldErr("answer", "Keep it to a few lines.")
	}
	in := ai.JudgeInput{Question: step.Question, Expected: step.Expected, Answer: answer}
	if step.Question == ai.FallbackCheckQuestion {
		in.Question = t.Card.Prompt
	}
	reservation, err := a.reserve(ctx, u.ID, a.JudgeBudget())
	if err != nil {
		return TeachVerdict{}, err
	}
	j, _, err := a.judge(ctx, u.ID, cardID, reservation, in)
	if err != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
		a.Log.WarnContext(ctx, "lesson answer could not be judged", "err", err, "user", u.ID, "item", cardID)
		return TeachVerdict{}, ErrJudgeUnavailable
	}
	return TeachVerdict{Verdict: j.Verdict, Reason: strings.Join(strings.Fields(j.Reason), " "), Expected: step.Expected}, nil
}

// Step finds one of the lesson's questions by kind.
func (t Teach) Step(kind string) (TeachStep, bool) {
	for _, step := range t.Steps {
		if step.Kind == kind {
			return step, true
		}
	}
	return TeachStep{}, false
}

// canDrawPlates reports whether a real image generator is configured. The
// test generator draws a placeholder, which teaches nothing.
func (a *App) canDrawPlates() bool {
	if a.ImageGenerator == nil {
		return false
	}
	_, fake := a.ImageGenerator.(ai.FakeImageGenerator)
	return !fake
}

const plateStyle = " Style: hand-drawn graphite ink line with a flat, restrained wash on warm off-white paper. One cobalt blue accent on the single most important element. Uncluttered, generous margins, subject centred. No text, letters, numerals, labels, signature or watermark anywhere."

func platePrompt(g studio.Grounding) string {
	scene := g.Visual
	if scene == "" {
		scene = g.Analogy
	}
	if scene == "" {
		return ""
	}
	return "A calm conceptual plate that pictures this idea for a learner: " + scene + plateStyle
}

// TeachPlate draws the lesson's plate once and attaches it to the card as
// its supplemental visual. Generation goes through GenerateVisualAid, so
// the budget cap, the content-addressed cache and single charging all
// apply, and the image is only ever served from Scry's own origin.
func (a *App) TeachPlate(ctx context.Context, u store.User, cardID int64) (store.VisualAid, error) {
	t, err := a.Teach(ctx, u, cardID)
	if err != nil {
		return store.VisualAid{}, err
	}
	if t.Aid.ID != 0 {
		return t.Aid, nil
	}
	if !t.CanDraw {
		return store.VisualAid{}, ErrVisualUnavailable
	}
	alt := t.Grounding.Analogy
	if alt == "" {
		alt = t.Grounding.Visual
	}
	set, err := a.GenerateVisualAid(ctx, u, cardID, VisualAidInput{
		Role: store.VisualSupplemental, Prompt: platePrompt(t.Grounding),
		AltText: ai.Clip("Illustration: "+alt, 480), Size: ai.ImageSize1K,
	})
	if err != nil {
		return store.VisualAid{}, err
	}
	return set.Supplemental, nil
}

// TeachInvite says whether Study should invite a lesson before the learner
// asks: the card has never been reviewed, or its last graded answer missed.
func (a *App) TeachInvite(ctx context.Context, u store.User, card store.Item) string {
	if card.Exact {
		return ""
	}
	if card.Sched.New() {
		return "new"
	}
	history, err := a.Store.For(u.ID).History(ctx, card.ID)
	if err != nil {
		return ""
	}
	for _, r := range history { // newest first
		if r.Practice || !r.Verdict.Valid() {
			continue
		}
		if r.Verdict == srs.Missed {
			return "missed"
		}
		break
	}
	return ""
}
