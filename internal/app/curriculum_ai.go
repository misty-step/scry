package app

import (
	"context"
	"errors"
	"slices"

	"scry/internal/ai"
	"scry/internal/store"
)

var ErrCurriculumUnavailable = errors.New("study suggestions unavailable")

func (a *App) curriculumProvider() ai.Explainer {
	if a.Cfg.TestMode {
		if f, ok := a.Explainer.(*ai.FakeExplainer); ok && f != nil {
			return f
		}
		return &ai.FakeExplainer{}
	}
	return a.Explainer
}

func curriculumCosts(model string) (int64, int64) {
	return BudgetMicros(model, ai.CurriculumDraftInput, ai.CurriculumDraftTokens), BudgetMicros(model, ai.CurriculumReviewInput, ai.CurriculumReviewTokens)
}

// CurriculumBudget caps both passes for one batch in micro-dollars.
func (a *App) CurriculumBudget() int64 {
	draft, review := curriculumCosts(ai.ExplainModel(a.curriculumProvider()))
	return draft + review
}

// AnalyzeCurriculum only handles a server-built batch from the learner's
// own library. Admission for both passes precedes dispatch. Separate holds
// keep a lost reply from hiding a known charge or billing an unstarted pass.
func (a *App) AnalyzeCurriculum(ctx context.Context, u store.User, in ai.CurriculumInput) (ai.CurriculumAdvice, error) {
	var none ai.CurriculumAdvice
	provider := a.curriculumProvider()
	planner, ok := provider.(ai.CurriculumPlanner)
	model := ai.ExplainModel(provider)
	if !ok || model == "" {
		return none, ErrCurriculumUnavailable
	}
	batch, err := ai.PrepareCurriculum(in)
	if err != nil {
		return none, err
	}
	if _, err := a.Plan(ctx, u.ID); err != nil {
		return none, err
	}
	first, second := curriculumCosts(model)
	draft, err := a.reserve(ctx, u.ID, first)
	if err != nil {
		return none, err
	}
	review, err := a.reserve(ctx, u.ID, second)
	if err != nil {
		a.settle(u.ID, draft, "draft", ai.Usage{}, 0)
		return none, err
	}
	reviewStarted := false
	defer func() {
		if !reviewStarted {
			a.settle(u.ID, review, "draft", ai.Usage{}, 0)
		}
	}()
	settle := func(id string, use ai.Usage, callErr error) {
		if use.Model == "" && callErr != nil && !errors.Is(callErr, ai.ErrCurriculumInput) {
			a.Log.WarnContext(ctx, "planner outcome unknown; reservation held", "user", u.ID, "reservation", id)
			return
		}
		a.settle(u.ID, id, "draft", use, 0)
	}
	p, use, err := planner.DraftCurriculum(ctx, batch)
	settle(draft, use, err)
	if err != nil {
		return none, ErrCurriculumUnavailable
	}
	if p == none {
		return none, nil
	}
	if !ai.ValidCurriculumAdvice(p) || !slices.ContainsFunc(batch.Cards, func(c ai.CurriculumCard) bool { return c.ID == p.CardID }) {
		return none, ErrCurriculumUnavailable
	}
	if err := ctx.Err(); err != nil {
		return none, err
	}
	reviewStarted = true
	pass, use, err := planner.ReviewCurriculum(ctx, batch, p)
	settle(review, use, err)
	if err != nil {
		return none, ErrCurriculumUnavailable
	}
	if !pass {
		return none, nil
	}
	return p, nil
}
