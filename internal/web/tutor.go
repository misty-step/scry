package web

import (
	"bytes"
	"errors"
	"fmt"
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

// A foundation may lead back to its parent's pending review. The
// parent's answer never becomes evidence about the foundation itself.
func lessonOrigin(r *http.Request, c *rc, idea, card, session, review int64) (store.StudioReview, error) {
	if parentReview := positiveID(r.URL.Query().Get("return_review")); parentReview != 0 {
		link, err := c.us.BridgeState(r.Context(), card)
		if err != nil {
			return store.StudioReview{}, err
		}
		if link.BridgeFor == 0 || review != 0 || session == 0 {
			return store.StudioReview{}, store.ErrNotFound
		}
		card, review = link.BridgeFor, parentReview
	}
	return c.us.StudioReturn(r.Context(), idea, card, session, review)
}

func lessonCheckPath(idea, card, session, review int64) string {
	return fmt.Sprintf("%s/check?card=%d&session=%d&review=%d", studioPath(idea), card, session, review)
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
		origin, err = lessonOrigin(r, c, id, cardID, positiveID(query.Get("session")), reviewID)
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
	fromProgress := query.Get("from") == "progress"
	checkURL := ""
	var step *store.FitStep
	if cardID != 0 && (origin.Session != 0 || fromProgress) {
		it, err := c.us.Item(r.Context(), cardID)
		if err != nil {
			return err
		}
		if !it.Exact && !isReviewCloze(it) && s.cardVisuals(r.Context(), c.us, cardID, true).Front.ID == 0 {
			checkURL = lessonCheckPath(id, cardID, origin.Session, reviewID)
			if origin.Session != 0 && origin.Card != cardID {
				checkURL += fmt.Sprintf("&return_review=%d", origin.Review)
			}
			if reviewID != 0 && origin.Review == reviewID {
				rv, err := c.us.Review(r.Context(), reviewID)
				if err != nil {
					return err
				}
				if rv.Reveal || rv.Verdict != srs.Right {
					view.Retry = origin
				}
			}
		}
		if !fragmentOnly && origin.Card == cardID {
			step, err = c.us.ReviewStep(r.Context(), id, cardID, app.EndOfDay(c.user, s.App.Now()))
			if err != nil {
				return err
			}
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
	if fromProgress {
		back = studioPath(id) + "/progress"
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
		"CheckURL": checkURL, "FromProgress": fromProgress, "Foundation": step, "IdeaID": id,
		"TutorBack": back, "TutorOrigin": origin, "PracticeURL": studioPath(id) + "/practice",
		"TutorUnavailable": query.Get("unavailable") == "1",
		"SpacingExample":   cardID != 0 && tutor.Title == references.SpacingEffect,
	})
}
