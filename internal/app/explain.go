package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/store"
)

// ErrNotExplainable is a review that has nothing to explain on demand: an
// exact text, whose word-by-word diff already says what differed.
var ErrNotExplainable = errors.New("only model-judged answers can be explained")

// Explanation is what the learner sees after asking "Why".
type Explanation struct {
	Text     string
	Fallback bool // the explainer was unavailable; Text is a local fallback
}

// A running Scry process shares one in-flight explanation per review across
// web and API callers. Only successful results go in the durable cache.
type explanationKey struct{ user, review int64 }
type explanationFlight struct {
	done   chan struct{}
	result Explanation
	err    error
}

// CachedExplanation is shared by the page and API. A paid legacy result
// still occupies its cache slot. Salvage the complete correction before an
// old rubric suffix, or fall back to the original key without a new charge.
func CachedExplanation(ctx context.Context, us *store.UserStore, r store.Review) (string, error) {
	body, err := us.Explanation(ctx, r.ID)
	if err != nil || body == "" {
		return "", err
	}
	before, _, _ := strings.Cut(body, "Rebuild:")
	if text := ai.ClampExplanation(before); text != "" && (r.Answer != "" || !ai.MissingAnswerOnly(text)) {
		return text, nil
	}
	return ai.ConceptWhy(r.GradedExpected), nil
}

// Explain writes the explanation of one of the learner's own
// model-judged answers: what differed for a close or missed answer, why it
// holds for a right one. It runs strictly after the verdict on a separate
// request. It reads the review and never writes it or its item, so the
// recorded grade, review row and scheduling cannot change. It explains the
// question and expected answer snapshotted on the review when it was
// graded, never the item's current text, which may have been edited since. It is
// bounded (reserved budget, timeout, output length) and falls back to the
// review's one-line why or the revealed concept whenever the explainer
// is missing, slow, failing or out of allowance.
func (a *App) Explain(ctx context.Context, u store.User, reviewID int64) (Explanation, error) {
	us := a.Store.For(u.ID)
	r, err := us.Review(ctx, reviewID) // scoped: another learner's review is not found
	if err != nil {
		return Explanation{}, err
	}
	if !r.Explainable() {
		return Explanation{}, ErrNotExplainable
	}
	// A revealed card can still show its recorded concept if the explainer
	// is unavailable. For a submission, reuse the plain review reason.
	fallback := Explanation{Text: ai.ShownWhy(r.Verdict, r.Reason, r.Answer), Fallback: true}
	if strings.TrimSpace(r.Answer) == "" {
		fallback.Text = ai.ConceptWhy(r.GradedExpected)
	}
	if text, err := CachedExplanation(ctx, us, r); err != nil || text != "" {
		return Explanation{Text: text}, err
	}
	key := explanationKey{u.ID, reviewID}
	flight := &explanationFlight{done: make(chan struct{})}
	actual, waiting := a.explaining.LoadOrStore(key, flight)
	if waiting {
		flight = actual.(*explanationFlight)
	} else {
		// The model work belongs to the flight, not the first HTTP request.
		// Each caller can leave independently; the shared work has its own deadline.
		timeout := a.Cfg.ExplainTimeout
		if timeout <= 0 {
			timeout = ai.ExplainTimeout
		}
		go func(f *explanationFlight) {
			defer func() {
				// This worker is outside the HTTP panic boundary.
				if recover() != nil {
					a.Log.Error("explanation worker panicked")
					f.result, f.err = fallback, nil
				}
				close(f.done)
				a.explaining.Delete(key)
			}()
			work, cancel := context.WithTimeout(context.WithoutCancel(ctx), timeout+5*time.Second)
			defer cancel()
			// Another leader may have written between our first read and claim.
			if text, err := CachedExplanation(work, us, r); err != nil || text != "" {
				f.result, f.err = Explanation{Text: text}, err
				return
			}
			f.result, f.err = a.generateExplanation(work, u, us, r, fallback)
		}(flight)
	}
	select {
	case <-flight.done:
		return flight.result, flight.err
	case <-ctx.Done():
		return Explanation{}, ctx.Err()
	}
}

func (a *App) generateExplanation(ctx context.Context, u store.User, us *store.UserStore, r store.Review, fallback Explanation) (Explanation, error) {
	if r.GradedPrompt == "" && r.GradedExpected == "" {
		// Recorded before graded inputs were kept: the item may have been
		// edited since, so only the verdict's own sentence is certain.
		return fallback, nil
	}
	text := a.explainGap(ctx, u, ai.ExplainInput{Question: r.GradedPrompt, Expected: r.GradedExpected, Answer: r.Answer, Verdict: r.Verdict})
	if text == "" {
		return fallback, nil
	}
	// Keep a successful result even if the original client disconnected.
	saveCtx, cancelSave := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancelSave()
	if err := us.SaveExplanation(saveCtx, r.ID, text); err != nil {
		return Explanation{}, err
	}
	return Explanation{Text: text}, nil
}

// explainGap is shared by scheduled reviews and voluntary lesson checks.
// Each caller owns its cache and fallback. Never rejudge the attempt.
func (a *App) explainGap(ctx context.Context, u store.User, in ai.ExplainInput) string {
	if a.Explainer == nil {
		return ""
	}
	reservation, err := a.reserve(ctx, u.ID, a.ExplainBudget())
	if err != nil {
		if !errors.Is(err, ErrAllowance) && !errors.Is(err, ErrPlanEnded) {
			a.Log.ErrorContext(ctx, "explanation reservation failed", "err", err, "user", u.ID)
		}
		return ""
	}
	timeout := a.Cfg.ExplainTimeout
	if timeout <= 0 {
		timeout = ai.ExplainTimeout
	}
	ectx, cancel := context.WithTimeout(ctx, timeout)
	if contrast := ReviewDistinction(in.Question, in.Expected); contrast != nil {
		for _, term := range contrast.Terms {
			in.Illustration += term.Label + " — " + term.Body + "\n"
		}
	}
	text, use, err := a.Explainer.Explain(ectx, in)
	cancel()
	// Metered with judging, which it belongs to; an unused reservation is
	// released. Unlike drafting and judging (G2), a failed explanation with
	// no usage reported (use.Model empty, see the adapters) releases its
	// small, bounded reservation rather than holding it: the learner sees
	// the fallback and TestExplain_FallsBackToTheCriterionSentence pins it.
	a.settle(u.ID, reservation, "judge", use, 0)
	text = ai.ClampExplanation(text)
	if err != nil || text == "" || (strings.TrimSpace(in.Answer) == "" && ai.MissingAnswerOnly(text)) {
		a.Log.WarnContext(ctx, "explanation unavailable; using fallback", "err", err, "user", u.ID)
		return ""
	}
	return text
}
