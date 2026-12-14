package app_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"scry/internal/ai"
	"scry/internal/app"
)

type plannerProbe struct {
	ai.FakeExplainer
	script          string
	drafts, reviews int
	beforeDispatch  func()
}

func (*plannerProbe) ModelName() string { return "test-explain" }

func (p *plannerProbe) DraftCurriculum(ctx context.Context, in ai.CurriculumInput) (ai.CurriculumAdvice, ai.Usage, error) {
	p.drafts++
	p.beforeDispatch()
	v, u, err := p.FakeExplainer.DraftCurriculum(ctx, in)
	switch p.script {
	case "lost draft":
		return ai.CurriculumAdvice{}, ai.Usage{}, errors.New("provider unreachable")
	case "abstain":
		return ai.CurriculumAdvice{}, u, nil
	case "wrong card":
		v.CardID++
	}
	return v, u, err
}

func (p *plannerProbe) ReviewCurriculum(ctx context.Context, in ai.CurriculumInput, v ai.CurriculumAdvice) (bool, ai.Usage, error) {
	p.reviews++
	if p.script == "lost review" {
		return false, ai.Usage{}, errors.New("provider unreachable")
	}
	pass, u, err := p.FakeExplainer.ReviewCurriculum(ctx, in, v)
	return pass && p.script != "reject", u, err
}

func TestStory_PLAN1_CurriculumBudget(t *testing.T) {
	in := ai.CurriculumInput{Cards: []ai.CurriculumCard{{ID: 5, Question: "What is opportunity cost?", Answer: "The value of the best alternative forgone."}}}
	fake := &ai.FakeExplainer{}
	proposal, usage1, _ := fake.DraftCurriculum(t.Context(), in)
	_, usage2, _ := fake.ReviewCurriculum(t.Context(), in, proposal)
	cost1, cost2 := app.Cost(usage1), app.Cost(usage2)
	hold1 := app.BudgetMicros("test-explain", ai.CurriculumDraftInput, ai.CurriculumDraftTokens)
	hold2 := app.BudgetMicros("test-explain", ai.CurriculumReviewInput, ai.CurriculumReviewTokens)
	for _, tc := range []struct {
		script          string
		drafts, reviews int
		spent, held     int64
		want            error
		published       bool
	}{
		{"approve", 1, 1, cost1 + cost2, 0, nil, true},
		{"test mode", 0, 0, cost1 + cost2, 0, nil, true},
		{"reject", 1, 1, cost1 + cost2, 0, nil, false},
		{"lost draft", 1, 0, 0, hold1, app.ErrCurriculumUnavailable, false},
		{"lost review", 1, 1, cost1, hold2, app.ErrCurriculumUnavailable, false},
		{"abstain", 1, 0, cost1, 0, nil, false},
		{"wrong card", 1, 0, cost1, 0, app.ErrCurriculumUnavailable, false},
		{"no budget", 0, 0, 0, 0, app.ErrAllowance, false},
		{"no cards", 0, 0, 0, 0, ai.ErrCurriculumInput, false},
	} {
		t.Run(tc.script, func(t *testing.T) {
			w := newBillingWorld(t, filepath.Join(t.TempDir(), "planner.db"))
			defer w.st.Close()
			batch := in
			if tc.script == "no cards" {
				batch.Cards = nil
			}
			held := func() int64 {
				n, err := w.us.ReservedMicros(w.ctx)
				if err != nil {
					t.Fatal(err)
				}
				return n
			}
			provider := &plannerProbe{script: tc.script, beforeDispatch: func() {
				if n := held(); n != hold1+hold2 {
					t.Fatalf("only %d micros held before draft", n)
				}
			}}
			w.app.Cfg.TestMode = tc.script == "test mode"
			w.app.Explainer = provider
			budget := w.app.CurriculumBudget()
			if budget != hold1+hold2 {
				t.Fatalf("quoted %d, expected %d", budget, hold1+hold2)
			}
			if tc.script == "no budget" {
				sub, err := w.us.Subscription(w.ctx)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := w.app.Reserve(w.ctx, w.user.ID, sub.AllowanceMicros-budget+1); err != nil {
					t.Fatal(err)
				}
			}
			prior := held()
			got, err := w.app.AnalyzeCurriculum(w.ctx, w.user, batch)
			if !errors.Is(err, tc.want) {
				t.Fatalf("returned %v, want %v", err, tc.want)
			}
			if tc.published && got != proposal || !tc.published && got != (ai.CurriculumAdvice{}) {
				t.Fatalf("unexpected proposal %+v", got)
			}
			if provider.drafts != tc.drafts || provider.reviews != tc.reviews {
				t.Fatalf("drafts %d, reviews %d", provider.drafts, provider.reviews)
			}
			sub, err := w.us.Subscription(w.ctx)
			if err != nil || sub.UsedMicros != tc.spent || held()-prior != tc.held {
				t.Fatalf("spent %d held %d, want %d and %d: %v", sub.UsedMicros, held()-prior, tc.spent, tc.held, err)
			}
		})
	}
}
