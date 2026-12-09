package app

import (
	"context"
	"time"

	"scry/internal/srs"
)

// Reserve exposes the app's reservation step to the external tests.
func (a *App) Reserve(ctx context.Context, userID, amount int64) (string, error) {
	return a.reserve(ctx, userID, amount)
}

// SetScheduleStep swaps the FSRS step of the review write path (nextSchedule)
// so external tests can inject a drifted scheduler; nil restores srs.NextChecked.
func (a *App) SetScheduleStep(step func(srs.State, srs.Verdict, time.Time) (srs.State, error)) {
	a.scheduleStep = step
}
