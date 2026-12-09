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
	cardID, reviewID := positiveID(query.Get("card")), positiveID(query.Get("review"))
	w.Header().Set("Cache-Control", "private, no-store")
	tutor, err := s.App.Tutor(r.Context(), c.user, id, cardID, reviewID)
	if err != nil {
		return err
	}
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
	origin, err := c.us.StudioReturn(r.Context(), id, cardID, positiveID(query.Get("session")), reviewID)
	if err == nil && query.Get("from") == "study" {
		back = studioReviewPath(origin)
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	d, source := s.App.ConceptDiagram(r.Context(), c.us, id)
	return s.render(w, r, c, http.StatusOK, "tutor.html", map[string]any{
		"Title": tutor.Title, "Nav": "library", "Tutor": tutor, "Diagram": newDiagramView(d, source),
		"TutorBack": back, "TutorOrigin": origin, "PracticeURL": studioPath(id) + "/practice",
		"TutorUnavailable": query.Get("unavailable") == "1",
	})
}
