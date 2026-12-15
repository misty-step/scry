package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

// A check belongs to a lesson, never to a Study session. There is deliberately
// no reference answer in this type until the learner has submitted a reply.
type LessonCheck struct {
	ID       string         `json:"check_id"`
	Claim    string         `json:"claim,omitempty"`
	Question string         `json:"question"`
	Result   *CheckFeedback `json:"result,omitempty"`
}

type CheckFeedback struct {
	Assisted  bool        `json:"assisted,omitempty"`
	Lesson    string      `json:"lesson,omitempty"`
	Followup  string      `json:"followup,omitempty"`
	Verdict   srs.Verdict `json:"verdict"`
	Reason    string      `json:"reason"`
	Reference string      `json:"reference"`
}

type lessonProbe struct {
	ID string
	ai.LearnProbe
}

var ErrCheckExpired = errors.New("this check has changed or expired")

// CheckLesson reuses the card's lesson pack without creating or advancing a
// Learn run. Re-read the owned card on every request. Edits invalidate an
// outstanding check, and a saved review always teaches its original wording.
func (a *App) CheckLesson(ctx context.Context, u store.User, cardID, reviewID int64, checkID, answer string) (LessonCheck, error) {
	us := a.Store.For(u.ID)
	card, err := us.Item(ctx, cardID)
	if err != nil {
		return LessonCheck{}, err
	}
	binding := []any{u.ID, card.ID, card.IdeaID, card.Prompt, card.Answer, reviewID}
	if reviewID != 0 {
		rv, err := us.Review(ctx, reviewID)
		if err != nil {
			return LessonCheck{}, err
		}
		if rv.ItemID != card.ID {
			return LessonCheck{}, store.ErrNotFound
		}
		if rv.GradedPrompt != "" && rv.GradedExpected != "" {
			card.Prompt, card.Answer = rv.GradedPrompt, rv.GradedExpected
		}
	}
	images, err := us.VisualAids(ctx, card.ID, false)
	if err != nil {
		return LessonCheck{}, err
	}
	if card.Exact || strings.Contains(card.Prompt, "[…]") || images.Front.ID != 0 {
		return LessonCheck{}, &FieldError{Field: "item_id", Msg: "This card needs its original Study format."}
	}
	const kind = "lesson-check-v1"
	var probe lessonProbe
	if checkID == "" {
		if answer != "" {
			return LessonCheck{}, ErrCheckExpired
		}
		probe = tutorCached(ctx, a, u.ID, card.IdeaID, kind, binding, lessonProbe{}, ai.ExplainTimeout+time.Second,
			func(work context.Context) (lessonProbe, bool) {
				in, _ := a.learnInput(work, us, card)
				// A topic-wide exercise may be about a different skill.
				pack, _ := a.learnPack(work, u.ID, card, in, store.IdeaPlace{})
				q := ai.LearnProbe{Question: card.Prompt, Answer: card.Answer}
				if len(pack.Checks) > 0 && ai.SafeLearnPack(pack) {
					q = pack.Checks[0]
				}
				return lessonProbe{randomToken(24), q}, true
			})
		if probe.ID == "" {
			return LessonCheck{}, ErrJudgeUnavailable
		}
	} else {
		// A stale submit must never generate a replacement question.
		raw, err := us.TutorCache(ctx, card.IdeaID, tutorCacheKey(kind, binding), a.now())
		if err != nil {
			return LessonCheck{}, err
		}
		if json.Unmarshal(raw, &probe) != nil || checkID != probe.ID {
			return LessonCheck{}, ErrCheckExpired
		}
	}
	out := LessonCheck{ID: probe.ID, Claim: probe.Claim, Question: probe.Question}
	if checkID == "" {
		return out, nil
	}
	if len(answer) > MaxAnswerLen {
		return out, &FieldError{Field: "answer", Msg: "Shorten your answer and try again."}
	}
	answer = NormalizeAnswer(answer)
	if answer == "" {
		return out, &FieldError{Field: "answer", Msg: "Add an answer to check it."}
	}
	// Share a double click, and replay an identical submission without
	// spending again. Only the digest of the reply is used as a cache key.
	key := tutorCacheKey("lesson-feedback-v1", []any{u.ID, probe.ID, answer})
	result, err, _ := a.studioLoads.Do(key, func() (any, error) {
		raw, err := us.TutorCache(ctx, card.IdeaID, key, a.now())
		if err != nil {
			return nil, err
		}
		var saved CheckFeedback
		if json.Unmarshal(raw, &saved) == nil && saved.Verdict.Valid() {
			return &saved, nil
		}
		if _, err := a.Plan(ctx, u.ID); err != nil {
			return nil, err
		}
		reservation, err := a.reserve(ctx, u.ID, a.JudgeBudget())
		if err != nil {
			return nil, err
		}
		prompt := strings.TrimSpace(probe.Claim + " " + probe.Question)
		j, _, err := a.judge(ctx, u.ID, card.ID, reservation, ai.JudgeInput{Question: prompt, Expected: probe.Answer, Answer: answer})
		if err != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
			return nil, ErrJudgeUnavailable
		}
		feedback := &CheckFeedback{Verdict: j.Verdict, Reason: ai.Clip(ai.PlainLine(ai.ShownWhy(j.Verdict, j.Reason, answer)), 260), Reference: probe.Answer}
		if j.Verdict != srs.Right && feedback.Reason == ai.PlainWhy(j.Verdict) {
			// This probe has its own question and attempt. Never explain
			// the earlier study answer or charge twice on a replay.
			detail := a.explainGap(ctx, u, ai.ExplainInput{
				Question: prompt, Expected: probe.Answer, Answer: answer, Verdict: j.Verdict,
			})
			if detail != "" {
				feedback.Reason = detail
			} else {
				feedback.Reason = probe.Answer
			}
		}
		raw, _ = json.Marshal(feedback)
		now := a.now()
		if err := us.SaveLessonCheck(ctx, card.IdeaID, key, raw, now, now.Add(24*time.Hour), store.LessonAttempt{
			ItemID: card.ID, Question: prompt, Answer: answer, Verdict: j.Verdict,
		}); err != nil {
			a.Log.WarnContext(ctx, "lesson check feedback cache unavailable")
		}
		return feedback, nil
	})
	if err == nil {
		out.Result = result.(*CheckFeedback)
	}
	return out, err
}
