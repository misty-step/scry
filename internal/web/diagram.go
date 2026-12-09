package web

import (
	"net/http"

	"scry/internal/app"
	"scry/internal/store"
	"scry/internal/studio"
)

// diagramView is a step diagram as the "step-diagram" partial draws it.
type diagramView struct {
	Spec          *studio.Diagram
	Source        string // app.DiagramFromIdea or app.DiagramFromCurated
	Width, Height int
	Stops         []diagramStop
	First         studio.DiagramStep
	Rough, Engine string // versioned asset URLs, loaded only where a diagram is shown
}

type diagramStop struct {
	Index, N       int
	Label, Caption string
}

func newDiagramView(d *studio.Diagram, source string) *diagramView {
	if d == nil {
		return nil
	}
	v := &diagramView{Spec: d, Source: source, Width: int(d.ViewBox[0]), Height: int(d.ViewBox[1]),
		First: d.Steps[0], Rough: assetURL("rough.js"), Engine: assetURL("diagram.js")}
	for i, s := range d.Steps {
		v.Stops = append(v.Stops, diagramStop{Index: i, N: i + 1, Label: s.Label, Caption: s.Caption})
	}
	return v
}

// diagramLink is one built-in diagram in the gallery's switch.
type diagramLink struct {
	ID, Concept, URL string
	Current          bool
}

// diagrams is GET /diagrams and /diagrams/{id}: the built-in step diagrams,
// one at a time, so any learner can step through them whether or not a
// matching concept is in their library.
func (s *Server) diagrams(w http.ResponseWriter, r *http.Request, c *rc) error {
	all := studio.CuratedDiagrams()
	if len(all) == 0 {
		return store.ErrNotFound
	}
	current := all[0]
	if id := r.PathValue("id"); id != "" {
		d, ok := studio.CuratedDiagramByID(id)
		if !ok {
			return store.ErrNotFound
		}
		current = d
	}
	links := make([]diagramLink, 0, len(all))
	for _, d := range all {
		links = append(links, diagramLink{ID: d.ID, Concept: d.Concept, URL: "/diagrams/" + d.ID, Current: d.ID == current.ID})
	}
	return s.render(w, r, c, http.StatusOK, "diagrams.html", map[string]any{
		"Title": current.Concept + " · Step diagrams", "Nav": "library",
		"Diagram": newDiagramView(current, app.DiagramFromCurated), "DiagramLinks": links,
	})
}
