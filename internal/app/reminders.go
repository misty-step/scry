package app

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"scry/internal/store"
	"scry/internal/webpush"
)

type PushSender interface {
	PublicKey() string
	Send(context.Context, store.PushSubscription, []byte, time.Duration) error
}

const pushTimeout = 5 * time.Second

func (a *App) EnablePush(ctx context.Context, uid int64, sub store.PushSubscription) error {
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	return a.Store.For(uid).EnablePush(ctx, sub)
}

func (a *App) DisablePush(ctx context.Context, uid int64) error {
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	return a.Store.For(uid).DisablePush(ctx)
}

func (a *App) RevokePush(ctx context.Context, endpoint, auth string) error {
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	return a.Store.RevokePush(ctx, endpoint, auth)
}

var (
	ErrPushUnavailable = errors.New("review reminders unavailable")
	ErrPushRateLimited = errors.New("test reminder rate limited")
	ErrPushDelivery    = errors.New("review reminder delivery failed")
)

// The worker owns the copy and destination. Nothing from a card or account
// is included in this lock-screen payload.
type reviewReminder struct {
	Due  int  `json:"due"`
	Test bool `json:"test,omitempty"`
}

// Return local time and the remaining opportunity to send this batch.
func reminderHours(now time.Time, settings store.ReminderSettings) (time.Time, time.Duration) {
	loc, err := time.LoadLocation(settings.Timezone)
	if err != nil {
		if settings.WhenDue {
			return time.Time{}, 0
		}
		loc = time.UTC
	}
	local := now.In(loc)
	start, end := settings.Minute, min(settings.Minute+60, 24*60)
	if settings.WhenDue {
		// Reviews that came due overnight remain eligible in the morning.
		start, end = 8*60, 21*60
	}
	minute := local.Hour()*60 + local.Minute()
	if minute < start || minute >= end {
		return local, 0
	}
	return local, time.Duration((end-minute)*60-local.Second()) * time.Second
}

func reminderWindow(now time.Time, settings store.ReminderSettings) bool {
	local, remaining := reminderHours(now, settings)
	if remaining == 0 {
		return false
	}
	if !settings.AttemptedAt.IsZero() {
		last := settings.AttemptedAt.In(local.Location())
		if now.Sub(last) < 24*time.Hour || (local.Year() == last.Year() && local.YearDay() == last.YearDay()) {
			return false
		}
	}
	return settings.SentAt.IsZero() || now.Sub(settings.SentAt) >= 24*time.Hour
}

func (a *App) RunReminders(ctx context.Context) error {
	if a.Push == nil {
		return nil
	}
	subs, err := a.Store.PushCandidates(ctx, a.now())
	if err != nil {
		return err
	}
	var sweepErr error
	for len(subs) > 0 {
		n := 1
		for n < len(subs) && subs[n].UserID == subs[0].UserID {
			n++
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		sweepErr = errors.Join(sweepErr, a.remindAccount(ctx, subs[:n], a.now()))
		subs = subs[n:]
	}
	return sweepErr
}

func (a *App) remindAccount(ctx context.Context, subs []store.PushSubscription, now time.Time) error {
	us := a.Store.For(subs[0].UserID)
	settings, err := us.ReminderSettings(ctx)
	if err != nil || !reminderWindow(now, settings) {
		return err
	}
	plan, err := us.Subscription(ctx)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil || !a.HasAccess(plan) {
		return err
	}
	ready, err := us.ReminderReady(ctx, now, settings)
	if err != nil || !ready {
		return err
	}
	claimed, err := us.ClaimReminder(ctx, settings, now)
	if err != nil || !claimed {
		return err
	}
	var batchErr error
	for _, sub := range subs {
		batchErr = errors.Join(batchErr, a.sendScheduledReminder(ctx, us, sub, settings))
	}
	return batchErr
}

func (a *App) sendScheduledReminder(ctx context.Context, us *store.UserStore, sub store.PushSubscription, settings store.ReminderSettings) error {
	// Serialize delivery with opt-out. Recheck the device because it might
	// have been removed or replaced since the sweep enumerated it.
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	now := a.now()
	_, remaining := reminderHours(now, settings)
	if remaining == 0 {
		return nil
	}
	// A learner may have changed the schedule, paused a topic or reviewed
	// on another device while an earlier delivery was in flight. Compare
	// against the last successful batch, not a sibling device's send.
	current, err := us.ReminderSettings(ctx)
	if err != nil || current.WhenDue != settings.WhenDue || current.Minute != settings.Minute ||
		current.Timezone != settings.Timezone || current.Threshold != settings.Threshold {
		return err
	}
	due, latest, err := us.DueReviewWindow(ctx, now)
	if err != nil || due < settings.Threshold || !latest.After(settings.SentAt) {
		return err
	}
	claimed, err := us.ClaimPush(ctx, sub, now)
	if err != nil || !claimed {
		return err
	}
	// Do not leave an offline device's push queued into quiet hours.
	// A due-time reminder is fresh for at most one sweep interval.
	ttl := min(15*time.Minute, max(0, remaining-pushTimeout))
	if settings.WhenDue {
		ttl = min(ttl, time.Minute)
	}
	switch err := a.deliverReminder(ctx, us, sub, reviewReminder{Due: due}, ttl); {
	case errors.Is(err, webpush.ErrGone):
		return nil
	case errors.Is(err, ErrPushDelivery):
		a.Log.WarnContext(ctx, "scheduled review reminder delivery failed")
		return nil
	case err != nil:
		return err
	default:
		return us.MarkPushSent(ctx, sub, now)
	}
}

func (a *App) SendTestReminder(ctx context.Context, uid int64, endpoint, auth string) error {
	if a.Push == nil {
		return ErrPushUnavailable
	}
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	us := a.Store.For(uid)
	now := a.now()
	sub, claimed, err := us.ClaimTestPush(ctx, endpoint, auth, now)
	if err != nil {
		return err
	}
	if !claimed {
		return ErrPushRateLimited
	}
	due, _, err := us.DueReviewWindow(ctx, now)
	if err != nil {
		return err
	}
	return a.deliverReminder(ctx, us, sub, reviewReminder{Due: due, Test: true}, 15*time.Minute)
}

func (a *App) deliverReminder(ctx context.Context, us *store.UserStore, sub store.PushSubscription, reminder reviewReminder, ttl time.Duration) error {
	payload, err := json.Marshal(reminder)
	if err != nil {
		return err
	}
	send, cancel := context.WithTimeout(ctx, pushTimeout)
	defer cancel()
	switch err := a.Push.Send(send, sub, payload, ttl); {
	case errors.Is(err, webpush.ErrGone), errors.Is(err, webpush.ErrEndpoint):
		if err := us.RemovePush(ctx, sub); err != nil {
			return err
		}
		return webpush.ErrGone
	case err != nil:
		// Transport errors may contain the private endpoint.
		return ErrPushDelivery
	default:
		return nil
	}
}

func (a *App) reminderLoop(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for ctx.Err() == nil {
		if err := a.RunReminders(ctx); err != nil && ctx.Err() == nil {
			a.Log.WarnContext(ctx, "review reminder sweep failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
