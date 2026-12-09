package app

import (
	"context"

	"scry/internal/srs"
	"scry/internal/store"
)

// The diagnostic is the short first pass over a new Topic ([LADDER-1]):
// one card from each of a few Queued Concepts, asked directly, so Scry
// learns what the learner already knows before it teaches anything.
const (
	DiagnosticMin = 3
	DiagnosticMax = 5
)

// StudyDiagnostic starts, or goes on with, the diagnostic over one Topic.
// It is a scheduled session in every other respect: the same admission
// limits apply, the model judges every answer, and each answer is the
// card's first graded review. With fewer than DiagnosticMin Queued
// Concepts admissible today it returns nil and leaves the open session as
// it was. Another learner's Topic is store.ErrNotFound.
func (a *App) StudyDiagnostic(ctx context.Context, u store.User, topic int64) (*store.StudySession, error) {
	if _, err := a.Store.For(u.ID).Idea(ctx, topic); err != nil {
		return nil, err
	}
	return a.study(ctx, u, topic, true, store.StudyDiagnostic)
}

// diagnosticPlan picks the first new concept card of each Queued Concept
// in scope, in Library order, up to DiagnosticMax and today's room for
// new cards. Exact texts are recited, not diagnosed, so they are left out.
func (a *App) diagnosticPlan(ctx context.Context, u store.User, scope int64, _ store.StudyMode) (store.SessionPlan, error) {
	us := a.Store.For(u.ID)
	now := a.now()
	p := store.SessionPlan{Scope: scope, Mode: store.StudyDiagnostic, Now: now, RequireOne: true}
	_, fresh, err := us.StudyCandidates(ctx, EndOfDay(u, now), scope, 0, newCandidates)
	if err != nil {
		return p, err
	}
	facts, err := a.admission(ctx, u, scope)
	if err != nil {
		return p, err
	}
	first := map[int64]int64{}
	var concepts []int64
	for _, c := range fresh {
		if _, seen := first[c.IdeaID]; c.Exact || seen {
			continue
		}
		first[c.IdeaID] = c.ID
		concepts = append(concepts, c.IdeaID)
	}
	if len(concepts) < DiagnosticMin {
		return p, nil
	}
	rungs, err := us.ConceptRungs(ctx, concepts...)
	if err != nil {
		return p, err
	}
	room := min(DiagnosticMax, facts.room(store.StudyScheduled))
	var items []int64
	for _, concept := range concepts {
		if len(items) < room && srs.ConceptLevel(rungs[concept]) == 0 {
			items = append(items, first[concept])
		}
	}
	if len(items) < DiagnosticMin {
		return p, nil
	}
	p.Items = items
	p.Day, p.DailyNew, p.WorkingCap, p.DueBefore = LearnerDay(u, now), DailyNewCards, facts.Cap, EndOfDay(u, now)
	return p, nil
}
