package web

import (
	"errors"
	"net/http"
	"strconv"

	"scry/internal/store"
)

func (s *Server) studyPauseTopic(w http.ResponseWriter, r *http.Request, c *rc) error {
	from := store.SessionObserved{
		SessionID:       positiveID(r.PostFormValue("study_id")),
		PendingReviewID: positiveID(r.PostFormValue("review_id")),
		RetryItemID:     positiveID(r.PostFormValue("retry_id")),
	}
	topic, card := positiveID(r.PostFormValue("topic_id")), positiveID(r.PostFormValue("item_id"))
	event, err := c.us.PauseStudyTopic(r.Context(), from, card, topic, s.App.Now())
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrIllegalTransition) {
		return back(w, r, studyOn(""))
	}
	if err != nil {
		return err
	}
	if event == 0 {
		return back(w, r, studyOn(""))
	}
	return back(w, r, studyOn("note=paused&topic="+strconv.FormatInt(topic, 10)+"&event="+strconv.FormatInt(event, 10)))
}

func (s *Server) studyResumeTopic(w http.ResponseWriter, r *http.Request, c *rc) error {
	topic := positiveID(r.PostFormValue("topic_id"))
	if r.PostFormValue("from") == "topics" {
		if err := s.App.SetTopicPaused(r.Context(), c.user, topic, false); err != nil {
			return err
		}
		return back(w, r, "/library?paused=1")
	}
	if err := c.us.UndoStudyPause(r.Context(), topic, positiveID(r.PostFormValue("event"))); err != nil {
		return err
	}
	return back(w, r, studyOn(""))
}
