package web

import (
	"fmt"
	"net/http"

	"scry/internal/app"
	"scry/internal/store"
)

type materialForm struct {
	Title, Kind, URL, Body string
	Error                  string
}

func (s *Server) ideaMaterialAdd(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := c.us.Idea(r.Context(), id); err != nil {
		return err
	}
	in := app.AgentResource{Title: r.FormValue("title"), Kind: r.FormValue("kind"), URL: r.FormValue("url"), Body: r.FormValue("body")}
	material, err := app.StudyMaterial(in)
	if err != nil {
		return s.libraryPage(w, r, c, materialForm{Title: in.Title, Kind: in.Kind, URL: in.URL, Body: in.Body, Error: err.Error()})
	}
	if err := c.us.ChangeIdeaConnections(r.Context(), id, store.IdeaConnections{Materials: []store.Resource{material}}, s.App.Now()); err != nil {
		return err
	}
	return back(w, r, fmt.Sprintf("/library/ideas/%d?ok=material#study-materials", id))
}
