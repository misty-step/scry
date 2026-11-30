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
	Send(context.Context, store.PushSubscription, []byte) error
}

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

// The wire shape has no place for question, answer, account or deck text.
// The worker owns the final copy and routes only to Study.
type reviewReminder struct {
	Due int `json:"due"`
}

func reminderEligible(now, sent, latest time.Time, due int) bool {
	return due > 0 && (sent.IsZero() || (now.Sub(sent) >= 24*time.Hour && latest.After(sent)))
}

func (a *App) RunReminders(ctx context.Context) error {
	if a.Push == nil {
		return nil
	}
	subs, err := a.Store.PushCandidates(ctx, a.now())
	if err != nil {
		return err
	}
	for _, sub := range subs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := a.sendReminder(ctx, sub); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) sendReminder(ctx context.Context, sub store.PushSubscription) error {
	now := a.now()
	us := a.Store.For(sub.UserID)
	plan, err := us.Subscription(ctx)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if !a.HasAccess(plan) {
		return nil
	}
	due, latest, err := us.DueReviewWindow(ctx, now)
	if err != nil || !reminderEligible(now, sub.SentAt, latest, due) {
		return err
	}
	// Serialize the final claim and bounded delivery with disable/revoke.
	// Once teardown returns no candidate from this pass can still send.
	a.pushChange.Lock()
	defer a.pushChange.Unlock()
	claimed, err := us.ClaimPush(ctx, sub, now)
	if err != nil || !claimed {
		return err
	}
	payload, err := json.Marshal(reviewReminder{Due: due})
	if err != nil {
		return err
	}
	send, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	switch err := a.Push.Send(send, sub, payload); {
	case errors.Is(err, webpush.ErrGone), errors.Is(err, webpush.ErrEndpoint):
		return us.RemovePush(ctx, sub)
	case err != nil:
		// Deliberately omit transport errors (they may hold the endpoint).
		a.Log.WarnContext(ctx, "review reminder delivery failed")
		return nil
	default:
		return us.MarkPushSent(ctx, sub, now)
	}
}

func (a *App) reminderLoop(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := a.RunReminders(ctx); err != nil && ctx.Err() == nil {
				a.Log.WarnContext(ctx, "review reminder sweep failed")
			}
		}
	}
}
