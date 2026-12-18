package app

import (
	"context"
	"fmt"
	"strings"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

// The teaching and transfer cases are independently authored. Only the
// latter is sent to the judge, and only after a first attempt. A changed
// problem, reference or teaching requires a new version.
type Experiment struct {
	Version, Goal, Art                     string
	Scene, Prompt, A, B                    string
	Insight, Explanation                   string
	Situation, Task, Reference, Connection string
}

var Experiments = []Experiment{
	{
		Version: "recall-1", Goal: "Predict what you’ll remember", Art: "brain",
		Scene:  "Two students learn French words. Five minutes later, each predicts which translations they’ll recall tomorrow.",
		Prompt: "Whose screen gives them a better test?",
		A:      "River · Rivière", B: "River · _____",
		Insight:     "Cover the translation.",
		Explanation: "Both waited five minutes. Seeing “rivière” can feel familiar even if you can’t produce it. The blank makes you try to bring it back, just as you’ll have to do tomorrow.",
		Situation:   "Five minutes after practice, a birding app plays a call and shows the bird’s name. Listeners predict whether they’ll be able to name it tomorrow.",
		Task:        "What would you change to improve their predictions? Why?",
		Reference:   "Hide the name until they try to identify the bird. That tests whether the call alone brings the name back. A visible label can feel familiar even when you can’t recall it.",
		Connection:  "A birdcall can do the same job as the word “river”. Both give you a cue. The question is whether you can supply the missing half.",
	},
	{
		Version: "seasons-1", Goal: "Design a planet with one global summer", Art: "telescope",
		Scene:  "Imagine a planet with no axial tilt. You want both hemispheres to receive their strongest sunlight at the same time each year.",
		Prompt: "Which orbit makes distance drive the seasons?",
		A:      "A long ellipse", B: "A perfect circle",
		Insight:     "Bring the whole planet closer.",
		Explanation: "On an elongated orbit both halves get more intense sunlight together at the closest approach. A circle keeps distance constant. On Earth, tilt makes sunlight more direct in one hemisphere as it becomes less direct in the other.",
		Situation:   "In June, Madrid has long days and high midday sun. Buenos Aires has short days and low midday sun. A friend says Earth just moved closer to the Sun.",
		Task:        "What explains the opposite changes? Why?",
		Reference:   "Earth’s tilt turns the north toward the Sun and the south away, changing daylight and sun angle in opposite directions. Moving closer alone would increase intensity in both hemispheres together.",
		Connection:  "Your imaginary planet gave both halves one summer. On Earth the opposite seasons are the clue that distance alone can’t explain them.",
	},
	{
		Version: "maps-1", Goal: "Find a panic in Go", Art: "computer",
		Scene:  "A Go program declares var hits map[string]int and never initializes it.",
		Prompt: "Which line will panic?",
		A:      `n := hits["a"]`, B: `hits["a"] = 1`,
		Insight:     "A nil map can answer a lookup.",
		Explanation: "A missing integer entry reads as zero, even in a nil map. Assigning an entry panics because there’s no map to store it in. Initialize the map with make before writing.",
		Situation:   "A Go counter starts with var counts map[string]int. Its first request runs counts[path]++.",
		Task:        "What happens on that request, and why?",
		Reference:   "It panics when it writes the incremented value back. The lookup itself can read zero from the nil map, but the map cannot accept a write.",
		Connection:  "A single ++ hides both of the operations you saw separately. The lookup works. The write fails.",
	},
}

func ExperimentByVersion(version string) (Experiment, error) {
	for _, e := range Experiments {
		if e.Version == version {
			return e, nil
		}
	}
	return Experiment{}, store.ErrNotFound
}

// SubmitApplication is first-write-wins. Collapse concurrent attempts for
// the same user and task before reserving any model allowance. Callers
// always reload the saved answer, including when another tab won.
func (a *App) SubmitApplication(ctx context.Context, learner store.User, version, answer string, assisted, repeated bool) error {
	user := learner.ID
	e, err := ExperimentByVersion(version)
	if err != nil {
		return err
	}
	answer = NormalizeAnswer(answer)
	if answer == "" || len(answer) > MaxAnswerLen {
		return &FieldError{Field: "answer", Msg: "Write a short answer before checking."}
	}
	_, err, _ = a.studioLoads.Do(fmt.Sprintf("application/%d/%s", user, version), func() (any, error) {
		us := a.Store.For(user)
		all, err := us.Applications(ctx)
		if err != nil {
			return nil, err
		}
		run := all[version]
		if !run.Answered.IsZero() {
			return nil, nil
		}
		now := a.now()
		if !run.Ready(now) || run.Opened.IsZero() {
			return nil, ErrCheckExpired
		}
		if _, err = a.Plan(ctx, user); err != nil {
			return nil, err
		}
		reservation, err := a.reserve(ctx, user, a.JudgeBudget())
		if err != nil {
			return nil, err
		}
		j, _, err := a.judge(ctx, user, 0, reservation, ai.JudgeInput{Question: e.Situation + " " + e.Task, Expected: e.Reference, Answer: answer})
		if err != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
			return nil, ErrJudgeUnavailable
		}
		run.Answered, run.Answer, run.Verdict = now, answer, string(j.Verdict)
		run.Reason = ai.Clip(ai.PlainLine(ai.ShownWhy(j.Verdict, j.Reason, answer)), 260)
		if j.Verdict != srs.Right && run.Reason == ai.PlainWhy(j.Verdict) {
			run.Reason = a.explainGap(ctx, learner, ai.ExplainInput{Question: e.Situation + " " + e.Task, Expected: e.Reference, Answer: answer, Verdict: j.Verdict})
			if run.Reason == "" {
				run.Reason = e.Reference
			}
		}
		run.Assisted, run.Repeated = assisted, repeated
		// A disconnected browser can reopen the first result without paying again.
		return nil, us.FinishApplication(context.WithoutCancel(ctx), run)
	})
	return err
}
