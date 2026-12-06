package web

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"

	"scry/internal/app"
	"scry/internal/store"
)

func studioPath(ideaID int64) string {
	return fmt.Sprintf("/concepts/%d", ideaID)
}

func studyStudioPath(ideaID int64, origin store.StudioReview) string {
	return fmt.Sprintf("%s?from=study&card=%d&session=%d&review=%d", studioPath(ideaID), origin.Card, origin.Session, origin.Review)
}

func studioReviewPath(origin store.StudioReview) string {
	return fmt.Sprintf("/study?on=1&resume=%d&review=%d", origin.Session, origin.Review)
}

func positiveID(value string) int64 {
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return 0
	}
	return max(0, id)
}

func (s *Server) studio(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	view, err := s.App.ConceptStudio(r.Context(), c.user, id, positiveID(r.URL.Query().Get("card")))
	if err != nil {
		return err
	}
	query := r.URL.Query()
	type diagramStep struct {
		Target, Label, Connector string
		Y, Middle, YPlus         int
	}
	targets := [3]string{"studio-intuition", "studio-why", "studio-example"}
	connectors := [3]string{"M20 56v8", "M20 110v8", "M20 110v8"}
	var steps [3]diagramStep
	for i, label := range app.StudioStepLabels(view.Lesson) {
		y := 10 + 54*i
		steps[i] = diagramStep{targets[i], label, connectors[i], y, y + 23, y + 18}
	}
	data := map[string]any{
		"Steps": steps,
		"Title": view.Idea.Title, "Nav": "library", "Studio": view,
		"PracticeURL": studioPath(id) + "/practice", "Unavailable": query.Get("unavailable") == "1",
	}
	if query.Get("from") == "study" {
		origin, err := c.us.StudioReturn(r.Context(), id, positiveID(query.Get("card")), positiveID(query.Get("session")), positiveID(query.Get("review")))
		switch {
		case err == nil:
			data["Origin"], data["BackToReview"] = origin, studioReviewPath(origin)
		case !errors.Is(err, store.ErrNotFound):
			return err
		}
	}
	return s.render(w, r, c, http.StatusOK, "studio.html", data)
}

func (s *Server) studioPractice(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	origin, err := c.us.StudioReturn(r.Context(), id, positiveID(r.FormValue("card")), positiveID(r.FormValue("session")), positiveID(r.FormValue("review")))
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	sess, err := s.App.StudyStudio(r.Context(), c.user, id, origin.Session)
	if err != nil {
		return err
	}
	if sess != nil {
		return back(w, r, studyOn(""))
	}
	target, query := studioPath(id), url.Values{}
	if origin.Session != 0 {
		query = url.Values{"from": {"study"}, "card": {strconv.FormatInt(origin.Card, 10)},
			"session": {strconv.FormatInt(origin.Session, 10)}, "review": {strconv.FormatInt(origin.Review, 10)}}
	}
	query.Set("unavailable", "1")
	return back(w, r, target+"?"+query.Encode())
}
