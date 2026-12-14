package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

func planInsight(p ai.CurriculumAdvice) store.Insight {
	return store.Insight{Kind: p.Kind, Title: p.Title, Reason: p.Reason, Counterpoint: p.Counterpoint, Question: p.Question, Answer: p.Answer, Lesson: p.Lesson, Followup: p.Followup}
}
func (a *App) Propose(ctx context.Context, u store.User, revision string, p ai.CurriculumAdvice, actor string) (store.Proposal, error) {
	if !ai.ValidCurriculumAdvice(p) || strings.Contains(p.Question, "[…]") || len(p.Answer) > MaxAnswerLen || len(p.Question) > MaxPromptLen {
		return store.Proposal{}, &FieldError{Field: "proposal", Msg: "Give one clear exercise or edit with evidence, an alternative explanation and a follow-up."}
	}
	return a.Store.For(u.ID).Propose(ctx, p.CardID, revision, planInsight(p), actor, a.now())
}

func (a *App) curriculumLoop(ctx context.Context) {
	t := time.NewTicker(4 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := a.WorkCurriculum(ctx); err != nil && ctx.Err() == nil {
				a.Log.WarnContext(ctx, "practice analysis stopped", "failed", true)
			}
		}
	}
}
func (a *App) WorkCurriculum(ctx context.Context) error {
	job, err := a.Store.ClaimAnalysis(ctx, a.now())
	if err != nil || job.UID == 0 {
		return err
	}
	us := a.Store.For(job.UID)
	p, err := a.analyzeJob(ctx, &job)
	if e := us.FinishAnalysis(ctx, job, p.CardID, planInsight(p), err != nil, a.now()); e != nil {
		return e
	}
	return err
}
func (a *App) analyzeJob(ctx context.Context, job *store.AnalysisJob) (ai.CurriculumAdvice, error) {
	var none ai.CurriculumAdvice
	u, err := a.Store.UserByID(ctx, job.UID)
	if err != nil {
		return none, err
	}
	if a.CurriculumBudget() > job.Ceiling {
		return none, ErrAllowance
	}
	us := a.Store.For(job.UID)
	in := ai.CurriculumInput{Goal: strings.TrimSpace(job.Focus + " " + job.Goal)}
	for i, c := range job.Cards {
		evidence, e := us.PlanEvidence(ctx, c.ID, u.Location())
		if e != nil {
			return none, e
		}
		signals, e := us.CardSignals(ctx, c.ID)
		if e != nil {
			return none, e
		}
		totals := &ai.CurriculumHistory{Events: signals.Events, Answers: c.Attempts, Correct: c.Correct, Help: signals.Help, Revisions: signals.Revisions, Practice: signals.Practice, PracticeRight: signals.PracticeRight}
		card := ai.CurriculumCard{History: totals, ID: c.ID, Topic: c.Topic, Question: c.Prompt, Answer: c.Reference, Source: c.Source}
		for _, v := range evidence[:min(3, len(evidence))] {
			card.Attempts = append(card.Attempts, ai.CurriculumAttempt{Day: v.Day, Verdict: v.Verdict, Answer: v.Answer, Assisted: v.Assisted, Previous: v.Previous})
		}
		in.Cards = append(in.Cards, card)
		if _, e = ai.PrepareCurriculum(in); e != nil {
			if i == 0 {
				return none, e
			}
			in.Cards = in.Cards[:i]
			job.Cards = job.Cards[:i]
			break
		}
	}
	return a.AnalyzeCurriculum(ctx, u, in)
}

// PlanCheck never creates a Study review. The only state transition is
// planned -> practiced. A lost response replays without a second charge.
func (a *App) PlanCheck(ctx context.Context, u store.User, id, checkID, answer, actor string) (LessonCheck, error) {
	return a.practiceCheck(ctx, u, id, checkID, answer, actor, nil)
}

// AnswerPractice judges the question already shown in Study. In particular,
// Library offers use the card itself without generating a new lesson check.
func (a *App) AnswerPractice(ctx context.Context, u store.User, id string, revision int64, answer, actor string) (LessonCheck, error) {
	if id == "" {
		return LessonCheck{}, ErrCheckExpired
	}
	return a.practiceCheck(ctx, u, id, id, answer, actor, &revision)
}

type practiceKey struct {
	userID   int64
	proposal string
}

// Different answers and entry points must each validate their own request.
// Serialize them before reading the receipt so only one can pay for a grade.
func (a *App) claimPractice(ctx context.Context, key practiceKey) (func(), error) {
	done := make(chan struct{})
	for {
		held, busy := a.practiceInFlight.LoadOrStore(key, done)
		if !busy {
			return func() { a.practiceInFlight.Delete(key); close(done) }, nil
		}
		select {
		case <-held.(chan struct{}):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (a *App) practiceCheck(ctx context.Context, u store.User, id, checkID, answer, actor string, revision *int64) (LessonCheck, error) {
	us := a.Store.For(u.ID)
	var out LessonCheck
	if checkID != "" {
		answer = NormalizeAnswer(answer)
		if answer == "" || len(answer) > MaxAnswerLen {
			return out, &FieldError{Field: "answer", Msg: "Give a short answer to check."}
		}
	} else if answer != "" {
		return out, ErrCheckExpired
	}
	v, err, _ := a.studioLoads.Do(tutorCacheKey("plan-check", []any{u.ID, id, checkID, answer, revision}), func() (any, error) {
		release, err := a.claimPractice(ctx, practiceKey{u.ID, id})
		if err != nil {
			return nil, err
		}
		defer release()
		if checkID != "" {
			result, e := us.PracticeResult(ctx, id)
			if e == nil {
				if result.Reply != answer || result.CheckID != checkID {
					return nil, ErrCheckExpired
				}
				return practiceOutput(result), nil
			}
			if !errors.Is(e, store.ErrNotFound) {
				return nil, e
			}
		}
		var p store.Proposal
		var e error
		if revision != nil {
			p, e = us.PracticeExercise(ctx, id, *revision, a.now())
		} else {
			p, e = us.CurrentPractice(ctx, id, a.now())
		}
		if e != nil {
			return nil, e
		}
		if p.From == "Library" && revision == nil {
			c, e := a.CheckLesson(ctx, u, p.Card.ID, 0, checkID, answer)
			if e != nil {
				return nil, e
			}
			if c.Result == nil {
				return c, nil
			}
			r := store.PracticeResult{Question: c.Question, Claim: c.Claim, CheckID: c.ID, Verdict: string(c.Result.Verdict), Reply: answer, Reference: c.Result.Reference, Reason: c.Result.Reason}
			if e = us.FinishPractice(ctx, p, r, actor, a.now()); e != nil {
				return nil, e
			}
			return loadedPracticeOutput(ctx, us, id)
		}
		if p.From == "Library" {
			p.Question, p.Answer = p.Card.Prompt, p.Card.Reference
		}
		if checkID == "" {
			return LessonCheck{ID: id, Question: p.Question}, nil
		}
		if checkID != id {
			return nil, ErrCheckExpired
		}
		if _, e = a.Plan(ctx, u.ID); e != nil {
			return nil, e
		}
		reservation, e := a.reserve(ctx, u.ID, a.JudgeBudget())
		if e != nil {
			return nil, e
		}
		j, _, e := a.judge(ctx, u.ID, p.Card.ID, reservation, ai.JudgeInput{Question: p.Question, Expected: p.Answer, Answer: answer})
		if e != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
			return nil, ErrJudgeUnavailable
		}
		r := store.PracticeResult{Question: p.Question, CheckID: id, Verdict: string(j.Verdict), Reply: answer, Reason: ai.ShownWhy(j.Verdict, j.Reason, answer), Reference: p.Answer, Lesson: p.Lesson, Followup: p.Followup}
		if revision != nil {
			e = us.FinishExercise(ctx, *revision, r, actor, a.now())
		} else {
			e = us.FinishPractice(ctx, p, r, actor, a.now())
		}
		if e != nil {
			return nil, e
		}
		return loadedPracticeOutput(ctx, us, id)
	})
	if err != nil {
		return out, err
	}
	return v.(LessonCheck), nil
}
func loadedPracticeOutput(ctx context.Context, us *store.UserStore, id string) (LessonCheck, error) {
	r, err := us.PracticeResult(ctx, id)
	if err != nil {
		return LessonCheck{}, err
	}
	return practiceOutput(r), nil
}

func practiceOutput(r store.PracticeResult) LessonCheck {
	return LessonCheck{ID: r.CheckID, Question: r.Question, Claim: r.Claim, Result: &CheckFeedback{Verdict: srs.Verdict(r.Verdict), Reason: r.Reason, Reference: r.Reference, Lesson: r.Lesson, Followup: r.Followup, Assisted: r.Assisted}}
}
