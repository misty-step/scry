package app

import (
	"context"
	"encoding/json"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

func AgentStudyOptions(u store.User, now time.Time, scope int64, limit int) store.AgentStudy {
	return store.AgentStudy{
		Now: now, DueBefore: EndOfDay(u, now), Day: LearnerDay(u, now),
		Scope: scope, DailyNew: DailyNewCards, WorkingCap: WorkingCap(scope), Limit: limit,
	}
}

// AgentReviews records model judgments already made by an agent. For exact
// texts Scry computes the word-for-word judgment from the supplied attempt.
func (a *App) AgentReviews(ctx context.Context, u store.User, p store.AgentStudy, inputs []store.AgentReview) ([]store.AgentReviewResult, store.AgentDue, error) {
	results, due, _, err := a.AgentReviewsWithLookahead(ctx, u, p, inputs, 0, nil)
	return results, due, err
}

func (a *App) AgentReviewsWithLookahead(ctx context.Context, u store.User, p store.AgentStudy, inputs []store.AgentReview, voiceLimit int, buffered []int64) ([]store.AgentReviewResult, store.AgentDue, store.AgentDue, error) {
	return a.Store.For(u.ID).RecordAgentReviewsWithLookahead(ctx, p, inputs, voiceLimit, buffered, func(item store.Item, in store.AgentReview, at time.Time) (store.Review, srs.State, error) {
		r := store.Review{ItemID: item.ID, At: at, Verdict: in.Verdict, Via: "spoken", Judge: "agent",
			GradedPrompt: item.Prompt, GradedExpected: item.Answer, DurationMS: in.DurationMS, Notes: in.Notes}
		if in.Response != nil {
			r.Answer = *in.Response
		}
		if item.Exact {
			if in.Response == nil {
				return r, srs.State{}, &FieldError{Field: "response_text", Msg: "Send the learner's attempt for an exact card."}
			}
			detail := exactJudgment(&r)
			if r.Verdict != in.Verdict {
				return r, srs.State{}, &FieldError{Field: "rating", Msg: "Rating disagrees with the word-for-word judgment."}
			}
			raw, _ := json.Marshal(detail)
			r.Detail = string(raw)
		} else {
			r.Reason = in.Notes
			if r.Reason == "" {
				r.Reason = "Rating supplied by the agent."
			}
		}
		next, err := a.nextSchedule(ctx, u.ID, item, r.Verdict, at)
		return r, next, err
	})
}
