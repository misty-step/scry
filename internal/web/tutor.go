package web

import (
	"bytes"
	"errors"
	"net/http"
	"strings"

	"scry/internal/app"
	"scry/internal/references"
	"scry/internal/srs"
	"scry/internal/store"
)

type tutorView struct {
	app.ConceptTutor
	Sources lessonSources
	Retry   store.StudioReview
	CSRF    string
}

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
	fragmentOnly := strings.HasSuffix(r.URL.Path, "/tutor")
	if fragmentOnly {
		w.Header().Add("Vary", "Accept")
		if r.Header.Get("Accept") != "text/html" {
			writeJSON(w, http.StatusOK, tutor)
			return nil
		}
	}
	back, nav := "/library", "library"
	var origin store.StudioReview
	if fragmentOnly || query.Get("from") == "study" {
		origin, err = c.us.StudioReturn(r.Context(), id, cardID, positiveID(query.Get("session")), reviewID)
		if err == nil {
			back, nav = studioReviewPath(origin), "study"
		} else if !errors.Is(err, store.ErrNotFound) {
			return err
		}
	}
	sources, err := sourcesFor(r.Context(), c, id, tutor.Resources)
	if err != nil {
		return err
	}
	view := tutorView{ConceptTutor: tutor, Sources: sources, CSRF: c.sess.CSRF}
	if reviewID != 0 && origin.Review == reviewID {
		rv, err := c.us.Review(r.Context(), reviewID)
		if err != nil {
			return err
		}
		it, err := c.us.Item(r.Context(), cardID)
		if err != nil {
			return err
		}
		if (rv.Reveal || rv.Verdict != srs.Right) && !it.Exact && !isReviewCloze(it) && s.cardVisuals(r.Context(), c.us, cardID, true).Front.ID == 0 {
			view.Retry = origin
		}
	}
	if fragmentOnly {
		var fragment bytes.Buffer
		if err := s.pages["tutor.html"].ExecuteTemplate(&fragment, "tutor-content", view); err != nil {
			return err
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, err = fragment.WriteTo(w)
		return err
	}
	d, source := s.App.ConceptDiagram(r.Context(), c.us, id)
	if cardID != 0 {
		materials, err := c.us.LessonMaterials(r.Context(), cardID, lessonSourceLimit)
		if err != nil {
			return err
		}
		view.Sources.includeMaterials(materials, 0)
	}
	return s.render(w, r, c, http.StatusOK, "tutor.html", map[string]any{
		"Title": tutor.Title, "Nav": nav, "Tutor": view, "Diagram": newDiagramView(d, source),
		"TutorBack": back, "TutorOrigin": origin, "PracticeURL": studioPath(id) + "/practice",
		"TutorUnavailable": query.Get("unavailable") == "1",
		"SpacingExample":   cardID != 0 && tutor.Title == references.SpacingEffect,
	})
}
