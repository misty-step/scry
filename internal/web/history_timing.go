package web

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"scry/internal/store"
)

// A prefetched form can be generated long before it is painted. Bound
// browser-reported intervals by server elapsed time. Missing and malformed
// timings are unknown, never evidence of a fast answer.
func timedAnswer(r *http.Request, received time.Time) context.Context {
	ctx := r.Context()
	issued, err := strconv.ParseInt(r.FormValue("issued_ms"), 10, 64)
	if err != nil || issued <= 0 {
		return ctx
	}
	elapsed := received.UnixMilli() - issued
	var m store.AnswerTiming
	for k, v := range map[string]*int64{"visible_ms": &m.Visible, "hidden_ms": &m.Hidden, "typing_ms": &m.Typing} {
		value, e := strconv.ParseInt(r.FormValue(k), 10, 64)
		if e != nil || value < 0 || value > 86_400_000 {
			return ctx
		}
		*v = value
	}
	if elapsed < 0 || elapsed > 86_400_000 || m.Visible+m.Hidden > elapsed+50 || m.Typing > m.Visible {
		return ctx
	}
	m.Elapsed = elapsed
	return store.WithAnswerTiming(ctx, m)
}
