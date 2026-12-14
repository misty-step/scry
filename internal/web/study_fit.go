package web

import (
	"errors"
	"fmt"
	"net/http"

	"scry/internal/app"
	"scry/internal/store"
)

func (s *Server) studyFit(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	fit, err := c.us.StudyFit(r.Context(), id, app.EndOfDay(c.user, s.App.Now()))
	if err != nil {
		return err
	}
	return s.render(w, r, c, http.StatusOK, "progress.html", map[string]any{
		"Title": fit.Title, "Nav": "library", "Fit": fit,
	})
}

func (s *Server) apiStudyFit(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	fit, err := a.us.StudyFit(r.Context(), id, app.EndOfDay(a.user, s.App.Now()))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, fit)
	return nil
}

func checkFailure(err error) (int, string) {
	var field *app.FieldError
	switch {
	case errors.As(err, &field):
		return http.StatusUnprocessableEntity, field.Msg
	case errors.Is(err, app.ErrCheckExpired):
		return http.StatusConflict, "This check has changed. Open it again from the lesson."
	case errors.Is(err, app.ErrJudgeUnavailable):
		return http.StatusServiceUnavailable, "Couldn’t check that just now. Try again."
	case errors.Is(err, app.ErrAllowance):
		return http.StatusPaymentRequired, "You’ve used this month’s allowance."
	}
	return 0, ""
}

func (s *Server) lessonCheck(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	q := r.URL.Query()
	card, review, session := positiveID(q.Get("card")), positiveID(q.Get("review")), positiveID(q.Get("session"))
	it, err := c.us.Item(r.Context(), card)
	if err != nil {
		return err
	}
	if it.IdeaID != id {
		return store.ErrNotFound
	}
	// Resolve the return path before checking an answer. Even an expired
	// check should take the learner back to the explanation they just read.
	back, label, nav := studioPath(id)+"/progress", "Back to progress", "library"
	lesson := fmt.Sprintf("%s?from=progress&card=%d&review=%d", studioPath(id), card, review)
	switch {
	case q.Has("draft"):
		source := positiveID(q.Get("draft"))
		if source == 0 || session != 0 || review != 0 {
			return store.ErrNotFound
		}
		if _, err := c.us.KeptLesson(r.Context(), source, it); err != nil {
			return err
		}
		resume, err := c.us.HasActiveSession(r.Context())
		if err != nil {
			return err
		}
		lesson = fmt.Sprintf("/learn/%d?saved=%d", source, card)
		back, label, nav = "/learn", "Ask another", "learn"
		if resume {
			back, label = "/study?on=1", "Resume study"
		}
	case session != 0:
		origin, err := lessonOrigin(r, c, id, card, session, review)
		if err != nil {
			return err
		}
		back, label, nav = studioReviewPath(origin), "Back to review", "study"
		lesson = studyStudioPath(id, store.StudioReview{Card: card, Session: session, Review: review})
		if parent := positiveID(q.Get("return_review")); parent != 0 {
			lesson = fmt.Sprintf("%s?from=study&card=%d&session=%d&return_review=%d", studioPath(id), card, session, parent)
		}
	}
	var token, draft string
	if r.Method == http.MethodPost {
		token, draft = r.PostFormValue("check_id"), r.PostFormValue("answer")
		if token == "" {
			token = "missing"
		}
	}
	status, message := http.StatusOK, ""
	check, err := s.App.CheckLesson(r.Context(), c.user, card, review, token, draft)
	if err != nil {
		status, message = checkFailure(err)
		if status == 0 {
			return err
		}
	}
	return s.render(w, r, c, status, "lesson-check.html", map[string]any{
		"Title": "Quick check", "Nav": nav, "Check": check, "Draft": draft, "Message": message,
		"Return": back, "ReturnLabel": label, "Lesson": lesson,
	})
}

const fitHelp = "Read one concept’s card exposure, prerequisites and suggested lesson. No answers or model calls."
const checkHelp = "Request one practice check with {} or review_id. Send check_id and answer with the same review_id to get feedback. No grade or schedule changes."

func (s *Server) apiLessonCheck(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	var req struct {
		ReviewID *int64  `json:"review_id"`
		CheckID  *string `json:"check_id"`
		Answer   *string `json:"answer"`
	}
	if !apiDecode(w, r, &req, `{} or {"check_id":"…","answer":"…"}`) {
		return nil
	}
	var review int64
	if req.ReviewID != nil {
		review = *req.ReviewID
		if review < 1 {
			return &app.FieldError{Field: "review_id", Msg: "Use a positive review ID."}
		}
	}
	var token, answer string
	if req.CheckID != nil || req.Answer != nil {
		if req.CheckID == nil || req.Answer == nil || *req.CheckID == "" {
			return &app.FieldError{Field: "check_id", Msg: "Send both check_id and answer."}
		}
		token, answer = *req.CheckID, *req.Answer
	}
	check, err := s.App.CheckLesson(r.Context(), a.user, id, review, token, answer)
	if err != nil {
		if status, msg := checkFailure(err); status != 0 {
			apiError(w, status, msg)
			return nil
		}
		return err
	}
	writeJSON(w, http.StatusOK, check)
	return nil
}

var (
	checkRequest  = schema(object{"review_id": idSchema, "check_id": stringSchema, "answer": stringSchema})
	checkResponse = schema(object{"check_id": stringSchema, "question": stringSchema, "claim": stringSchema,
		"result": schema(object{"verdict": enum("right", "close", "missed"), "reason": stringSchema, "reference": stringSchema}, "verdict", "reason", "reference")}, "check_id", "question")
	fitCount = object{"type": "integer", "minimum": 0}
	fitStep  = schema(object{"kind": enum("bridge", "difficulty"), "card_id": idSchema, "question": stringSchema,
		"parent_id": idSchema, "parent_question": stringSchema, "remaining": fitCount, "review_id": idSchema,
		"close": fitCount, "missed": fitCount}, "kind", "card_id", "question")
	fitResponse = schema(object{"idea_id": idSchema, "title": stringSchema, "cards": fitCount, "answered": fitCount, "seen_only": fitCount,
		"unseen": fitCount, "written": fitCount, "blank": fitCount, "reveals": fitCount, "practice": fitCount, "held": fitCount,
		"next":          object{"oneOf": []object{fitStep, {"type": "null"}}},
		"prerequisites": array(schema(object{"idea_id": idSchema, "title": stringSchema, "cards": fitCount, "answered": fitCount}, "idea_id", "title", "cards", "answered")),
	}, "idea_id", "title", "cards", "answered", "seen_only", "unseen", "written", "blank", "reveals", "practice", "held", "next", "prerequisites")
)
