package web

import (
	"bytes"
	"errors"
	"net/http"
	"strings"

	"scry/internal/store"
)

func (s *Server) conceptTutor(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	query := r.URL.Query()
	tutor, err := s.App.Tutor(r.Context(), c.user, id, positiveID(query.Get("card")), positiveID(query.Get("review")))
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if strings.HasSuffix(r.URL.Path, "/tutor") {
		w.Header().Add("Vary", "Accept")
		if r.Header.Get("Accept") != "text/html" {
			writeJSON(w, http.StatusOK, tutor)
			return nil
		}
		var fragment bytes.Buffer
		if err := s.pages["tutor.html"].ExecuteTemplate(&fragment, "tutor-content", tutor); err != nil {
			return err
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, err = fragment.WriteTo(w)
		return err
	}
	back := "/library"
	origin, err := c.us.StudioReturn(r.Context(), id, positiveID(query.Get("card")), positiveID(query.Get("session")), positiveID(query.Get("review")))
	if err == nil && query.Get("from") == "study" {
		back = studioReviewPath(origin)
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	return s.render(w, r, c, http.StatusOK, "tutor.html", map[string]any{
		"Title": tutor.Title, "Nav": "library", "Tutor": tutor,
		"TutorBack": back, "TutorOrigin": origin, "PracticeURL": studioPath(id) + "/practice",
		"TutorUnavailable": query.Get("unavailable") == "1",
	})
}
