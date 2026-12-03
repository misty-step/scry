package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"scry/internal/store"
)

// [FB-1] Feedback reaches Chimera as a signed webhook event. Saving feedback
// writes a feedback.created event to the SQLite outbox in the same
// transaction (store.UserStore.AddFeedback); this file delivers it after the
// learner's request has been answered. Nothing here can fail, slow or change
// a submission.

// Outbound delivery bounds: a capped number of attempts with growing,
// capped waits between them (30s, 1m, 2m … 1h; about three hours in all).
const (
	FeedbackEventMaxAttempts = 10
	FeedbackEventBaseDelay   = 30 * time.Second
	FeedbackEventMaxDelay    = time.Hour
	FeedbackEventTimeout     = 10 * time.Second
	feedbackEventPoll        = 15 * time.Second
)

// Request headers on every delivery. The signature is
// "sha256=" + hex(HMAC-SHA256(secret, exact request body)).
const (
	FeedbackSignatureHeader = "X-Scry-Signature"
	FeedbackEventIDHeader   = "X-Scry-Event-Id"
	FeedbackEventTypeHeader = "X-Scry-Event"
)

// FeedbackHook is the configured webhook target. Both fields are required;
// with either unset the hook is nil and no event is ever queued. The secret
// is unexported and has no String form, so it is never logged or shown.
type FeedbackHook struct {
	target *url.URL
	secret []byte
	Client *http.Client
	// Timeout bounds one attempt (FeedbackEventTimeout by default).
	Timeout time.Duration

	kick chan struct{}
	mu   sync.Mutex // one delivery pass at a time
}

// ErrFeedbackHookConfig explains a half or malformed configuration without
// repeating either value.
var ErrFeedbackHookConfig = errors.New("feedback webhook needs both an absolute http(s) target URL and a signing secret")

// NewFeedbackHook validates the target and secret. It returns (nil, nil)
// when both are empty: events are simply off.
func NewFeedbackHook(target, secret string) (*FeedbackHook, error) {
	if target == "" && secret == "" {
		return nil, nil
	}
	if target == "" || secret == "" {
		return nil, ErrFeedbackHookConfig
	}
	u, err := url.Parse(target)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
		return nil, ErrFeedbackHookConfig
	}
	return &FeedbackHook{target: u, secret: []byte(secret), kick: make(chan struct{}, 1), Timeout: FeedbackEventTimeout,
		Client: &http.Client{
			// A redirect is not an answer from the target; it is retried.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}}, nil
}

// TargetHost is the configured host, for /healthz and logs (never the
// path or query, which may carry a routing key).
func (h *FeedbackHook) TargetHost() string { return h.target.Host }

// SignFeedbackEvent is the signature header value for body.
func SignFeedbackEvent(secret, body []byte) string {
	m := hmac.New(sha256.New, secret)
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

// FeedbackEventsEnabled reports whether a submission queues an event.
func (a *App) FeedbackEventsEnabled() bool { return a.FeedbackHook != nil }

// KickFeedbackEvents asks the delivery loop to run now. It never blocks.
func (a *App) KickFeedbackEvents() {
	if h := a.FeedbackHook; h != nil {
		select {
		case h.kick <- struct{}{}:
		default:
		}
	}
}

// FeedbackEventBackoff is the wait after the given failed attempt (1-based).
func FeedbackEventBackoff(attempt int) time.Duration {
	d := FeedbackEventBaseDelay
	for i := 1; i < attempt && d < FeedbackEventMaxDelay; i++ {
		d *= 2
	}
	return min(d, FeedbackEventMaxDelay)
}

// DeliverFeedbackEvents sends every due pending event once and reports how
// many it tried. Unsent events wait in the outbox across restarts.
func (a *App) DeliverFeedbackEvents(ctx context.Context) (int, error) {
	h := a.FeedbackHook
	if h == nil {
		return 0, nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	tried := 0
	for {
		due, err := a.Store.DueFeedbackEvents(ctx, a.now(), 25)
		if err != nil || len(due) == 0 {
			return tried, err
		}
		for _, ev := range due {
			if ctx.Err() != nil {
				return tried, ctx.Err()
			}
			if err := a.deliverFeedbackEvent(ctx, h, ev); err != nil {
				return tried, err
			}
			tried++
		}
	}
}

func (a *App) deliverFeedbackEvent(ctx context.Context, h *FeedbackHook, ev store.FeedbackEvent) error {
	reason := h.post(ctx, ev)
	if ctx.Err() != nil {
		return ctx.Err() // shutting down: the attempt is not counted
	}
	now := a.now()
	attempt := ev.Attempts + 1
	if reason == "" {
		a.Log.InfoContext(ctx, "feedback event delivered", "event_id", ev.ID, "feedback_id", ev.FeedbackID, "attempt", attempt)
		return ignoreSettled(a.Store.MarkFeedbackEventDelivered(ctx, ev.ID, now))
	}
	if attempt >= FeedbackEventMaxAttempts {
		a.Log.ErrorContext(ctx, "feedback event failed after every attempt; kept in the outbox",
			"event_id", ev.ID, "feedback_id", ev.FeedbackID, "attempts", attempt, "reason", reason)
		return ignoreSettled(a.Store.RetryFeedbackEvent(ctx, ev.ID, reason, time.Time{}))
	}
	wait := FeedbackEventBackoff(attempt)
	a.Log.WarnContext(ctx, "feedback event delivery failed; will retry",
		"event_id", ev.ID, "feedback_id", ev.FeedbackID, "attempt", attempt, "reason", reason, "retry_in", wait.String())
	return ignoreSettled(a.Store.RetryFeedbackEvent(ctx, ev.ID, reason, now.Add(wait)))
}

func ignoreSettled(err error) error {
	if errors.Is(err, store.ErrEventSettled) {
		return nil
	}
	return err
}

// post sends one signed attempt and returns "" on any 2xx, else a short
// reason that never includes the URL, the secret or the response body.
func (h *FeedbackHook) post(ctx context.Context, ev store.FeedbackEvent) string {
	ctx, cancel := context.WithTimeout(ctx, h.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.target.String(), bytes.NewReader(ev.Body))
	if err != nil {
		return "request could not be built"
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Scry-Webhook/1")
	req.Header.Set(FeedbackEventTypeHeader, ev.Type)
	req.Header.Set(FeedbackEventIDHeader, ev.ID)
	req.Header.Set(FeedbackSignatureHeader, SignFeedbackEvent(h.secret, ev.Body))
	res, err := h.Client.Do(req)
	if err != nil {
		var ne net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
			return "timeout"
		}
		return "network error"
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	res.Body.Close()
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return ""
	}
	return "HTTP " + strconv.Itoa(res.StatusCode)
}

// FeedbackEventsStatus is /healthz's view of the outbox: whether it is
// configured, the target host, and counts. No URL path, query or secret.
func (a *App) FeedbackEventsStatus(ctx context.Context) map[string]any {
	out := map[string]any{"configured": a.FeedbackHook != nil}
	if a.FeedbackHook == nil {
		return out
	}
	out["target_host"] = a.FeedbackHook.TargetHost()
	if c, err := a.Store.FeedbackEventCounts(ctx); err == nil {
		out["pending"], out["delivered"], out["failed"] = c.Pending, c.Delivered, c.Failed
	}
	return out
}

func (a *App) feedbackEventLoop(ctx context.Context) {
	h := a.FeedbackHook
	tick := time.NewTicker(feedbackEventPoll)
	defer tick.Stop()
	run := func() {
		if _, err := a.DeliverFeedbackEvents(ctx); err != nil && ctx.Err() == nil {
			a.Log.WarnContext(ctx, "feedback event pass failed", "err", fmt.Sprint(err))
		}
	}
	run() // events left by a previous process
	for {
		select {
		case <-ctx.Done():
			return
		case <-h.kick:
			run()
		case <-tick.C:
			run()
		}
	}
}
