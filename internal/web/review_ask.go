package web

import (
	"errors"
	"net/http"
	"strings"

	"scry/internal/app"
)

func reviewAskFailure(err error) (int, string) {
	if errors.Is(err, app.ErrLearnClosed) || errors.Is(err, app.ErrStale) {
		return http.StatusConflict, "This review is no longer open."
	}
	if errors.Is(err, app.ErrJudgeUnavailable) {
		return http.StatusServiceUnavailable, "Couldn't answer that just now. Try again."
	}
	return checkFailure(err)
}

// A form submission without JavaScript and a fragment update render the
// same bounded conversation. Neither action submits another study answer.
func (s *Server) studyAsk(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	ctx := r.Context()
	id, ask := positiveID(r.FormValue("review_id")), strings.TrimSpace(r.FormValue("ask"))
	status, message := http.StatusOK, ""
	if _, err := s.App.AskReview(ctx, c.user, learnItem(r), id, ask); err != nil {
		if status, message = reviewAskFailure(err); status == 0 {
			return err
		}
	}
	sess, err := c.us.ActiveSession(ctx)
	if err != nil || sess == nil || sess.PendingReviewID != id {
		return staleLesson(w, r, err)
	}
	data := s.studyData(ctx, c, sess)
	data["ExplainOpen"] = true
	if message != "" {
		data["AskError"], data["AskDraft"] = message, ask
	}
	return s.render(w, r, c, status, "study.html", data)
}

func (s *Server) apiReviewAsk(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var body struct {
		Ask string `json:"ask"`
	}
	if !apiDecode(w, r, &body, `{"ask":"What would change if I hid the answer?"}`) {
		return nil
	}
	rv, err := a.us.Review(r.Context(), id)
	if err != nil {
		return err
	}
	turn, err := s.App.AskReview(r.Context(), a.user, rv.ItemID, id, body.Ask)
	if err != nil {
		if status, message := reviewAskFailure(err); status != 0 {
			apiError(w, status, message)
			return nil
		}
		return err
	}
	writeJSON(w, http.StatusOK, object{"review_id": id, "ask": turn.Ask, "reply": turn.Reply})
	return nil
}
