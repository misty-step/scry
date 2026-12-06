package app

import (
	"context"
	"errors"

	"scry/internal/store"
)

// StudyStudio applies ordinary due-first admission, then offers supplemental
// recall of reviewed cards if no scheduled card is eligible.
func (a *App) StudyStudio(ctx context.Context, u store.User, scope, origin int64) (*store.StudySession, error) {
	us := a.Store.For(u.ID)
	if _, err := us.Idea(ctx, scope); err != nil {
		return nil, err
	}
	for range 2 {
		active, err := us.ActiveSession(ctx)
		if err != nil {
			return nil, err
		}
		var activeID int64
		if active != nil {
			activeID = active.ID
			if active.Scope == scope && active.ID != origin && (active.Current() != nil || active.Phase() != store.PhaseAsking) {
				resumed, err := a.presentCurrent(ctx, u, active, true)
				if err != nil || (resumed != nil && (resumed.Current() != nil || resumed.Phase() != store.PhaseAsking)) {
					return resumed, err
				}
			}
		}
		plan, err := a.scheduledPlan(ctx, u, scope, store.StudyScheduled)
		if err != nil {
			return nil, err
		}
		if len(plan.Items) == 0 {
			cards, err := us.StudioPracticeCards(ctx, scope, plan.Now)
			if err != nil {
				return nil, err
			}
			plan.Mode, plan.Items = store.StudyStudioPractice, a.practicePlan(cards)
		}
		if len(plan.Items) == 0 {
			return nil, nil
		}
		plan.FromStudio, plan.ActiveID = true, activeID
		if _, err := us.StartStudy(ctx, plan); err != nil {
			switch {
			case errors.Is(err, store.ErrStudioSessionChanged), errors.Is(err, store.ErrNothingToStudy):
				continue
			default:
				return nil, err
			}
		}
		return a.ResumeStudy(ctx, u)
	}
	return nil, nil
}
