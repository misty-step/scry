package app

import (
	"context"
	"errors"
	"time"

	"scry/internal/ai"
	"scry/internal/repair"
	"scry/internal/store"
)

// Reserve only the passes actually started. Each has its own upper bound.
// A lost provider response must never trigger a second dispatch.
func (a *App) SplitBudget() int64 {
	m := ai.ExplainModel(a.curriculumProvider())
	return BudgetMicros(m, ai.SplitDraftInput, ai.SplitDraftTokens) + BudgetMicros(m, ai.SplitReviewInput, ai.SplitReviewTokens)
}
func (a *App) splitLoop(ctx context.Context) {
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := a.WorkSplit(ctx); err != nil && ctx.Err() == nil {
				a.Log.WarnContext(ctx, "question repair could not complete")
			}
		}
	}
}
func (a *App) WorkSplit(ctx context.Context) error {
	job, err := a.Store.ClaimSplit(ctx, a.now())
	if err != nil || job.ID == 0 {
		return err
	}
	us := a.Store.For(job.Owner)
	if job.State == "waiting" {
		return us.AutoSplit(ctx, job.ID, a.now())
	}
	p, v, err := a.inspectSplit(ctx, job)
	if err != nil {
		v = "failed"
	}
	if save := us.FinishSplit(ctx, job, p, v, a.now()); save != nil {
		return save
	}
	return err
}

func (a *App) inspectSplit(ctx context.Context, job store.QuestionSplit) (repair.Split, string, error) {
	var none repair.Split
	provider := a.curriculumProvider()
	model := ai.ExplainModel(provider)
	splitter, ok := provider.(ai.Splitter)
	if !ok || model == "" || job.Ceiling < a.SplitBudget() {
		return none, "", ErrCurriculumUnavailable
	}
	run := func(in, out int64, call func() (ai.Usage, error)) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		current, err := a.Store.For(job.Owner).SplitChecking(ctx, job.ID)
		if err != nil {
			return err
		}
		if !current {
			return store.ErrPlanChanged
		}
		id, err := a.reserve(ctx, job.Owner, BudgetMicros(model, in, out))
		if err != nil {
			return err
		}
		usage, err := call()
		if usage.Model != "" || err == nil || errors.Is(err, ai.ErrCurriculumInput) {
			a.settle(job.Owner, id, "draft", usage, 0)
		}
		return err
	}
	var p repair.Split
	err := run(ai.SplitDraftInput, ai.SplitDraftTokens, func() (ai.Usage, error) {
		proposal, u, e := splitter.DraftSplit(ctx, job.Original)
		p = proposal
		return u, e
	})
	if err != nil {
		return none, "", err
	}
	if !p.Valid(job.Original) {
		return none, "reject", nil
	}
	var verdict string
	err = run(ai.SplitReviewInput, ai.SplitReviewTokens, func() (ai.Usage, error) {
		v, u, e := splitter.CheckSplit(ctx, job.Original, p)
		verdict = v
		return u, e
	})
	return p, verdict, err
}
