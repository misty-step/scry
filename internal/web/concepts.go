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

type mapNode struct {
	store.Idea
	Status, Description string
	Due                 bool
	Cards               int // the idea's own cards and all its descendants' (F10)
}

// conceptTally is one concept's schedule facts with its card count.
type conceptTally struct{ items, due, held, reviewed int }

// rollUp sums each idea's own cards and schedule facts into it and every
// ancestor (F10), so a folder whose cards all sit in sub-concepts reports
// them instead of "No cards yet". A malformed parent cycle is walked once.
func rollUp(outline []store.Idea, facts map[int64]store.ConceptFacts) map[int64]conceptTally {
	parent := make(map[int64]int64, len(outline))
	for _, i := range outline {
		parent[i.ID] = i.ParentID
	}
	total := make(map[int64]conceptTally, len(outline))
	for _, i := range outline {
		f := facts[i.ID]
		own := conceptTally{items: i.Items, due: f.Due, held: f.Held, reviewed: f.Reviewed}
		seen := map[int64]bool{}
		for id := i.ID; id != 0 && !seen[id]; id = parent[id] {
			seen[id] = true
			t := total[id]
			t.items += own.items
			t.due += own.due
			t.held += own.held
			t.reviewed += own.reviewed
			total[id] = t
		}
	}
	return total
}

type knowledgeMap struct {
	Nodes []mapNode
	Edges []store.ConceptEdge
}

func (s *Server) libraryMap(w http.ResponseWriter, r *http.Request, c *rc, outline []store.Idea) error {
	facts, err := c.us.ConceptSchedule(r.Context(), app.EndOfDay(c.user, s.App.Now()))
	if err != nil {
		return err
	}
	edges, err := c.us.ConceptEdges(r.Context())
	if err != nil {
		return err
	}
	view := makeKnowledgeMap(outline, edges, facts)
	return s.render(w, r, c, http.StatusOK, "knowledge-map.html", map[string]any{
		"Title": "Knowledge Map", "Nav": "library", "Map": view,
	})
}

func makeKnowledgeMap(outline []store.Idea, links []store.ConceptEdge, facts map[int64]store.ConceptFacts) knowledgeMap {
	ideas := make(map[int64]store.Idea, len(outline))
	for _, i := range outline {
		ideas[i.ID] = i
	}
	view := knowledgeMap{}
	totals := rollUp(outline, facts)
	neighbors := map[int64][]int64{}
	seenEdges := map[store.ConceptEdge]bool{}
	addEdge := func(a, b int64) {
		e := store.ConceptEdge{A: min(a, b), B: max(a, b)}
		if a == b || ideas[a].ID == 0 || ideas[b].ID == 0 || seenEdges[e] {
			return
		}
		seenEdges[e] = true
		view.Edges = append(view.Edges, e)
		neighbors[a] = append(neighbors[a], b)
		neighbors[b] = append(neighbors[b], a)
	}
	for _, i := range outline {
		if i.ParentID != 0 {
			addEdge(i.ID, i.ParentID)
		}
	}
	for _, e := range links {
		addEdge(e.A, e.B)
	}
	// Keep connected ideas near one another and leave standalone ideas at the end.
	// Each traversal starts in outline order; keyboard order follows the grid.
	visited := map[int64]bool{}
	for _, connected := range []bool{true, false} {
		for _, root := range outline {
			if visited[root.ID] || (len(neighbors[root.ID]) > 0) != connected {
				continue
			}
			queue := []int64{root.ID}
			visited[root.ID] = true
			for len(queue) > 0 {
				id := queue[0]
				queue = queue[1:]
				i, f := ideas[id], totals[id]
				n := mapNode{Idea: i, Due: f.due > 0, Cards: f.items}
				switch {
				case f.due > 0:
					n.Status = fmt.Sprintf("%d due today", f.due)
				case f.held > 0:
					n.Status = fmt.Sprintf("%d held", f.held)
				case f.items == 0:
					n.Status = "No cards yet"
				case f.reviewed == 0:
					n.Status = "Not reviewed yet"
				case f.reviewed < f.items:
					n.Status = "Reviewing"
				default:
					n.Status = "Up to date"
				}
				n.Description = "No concept links."
				if len(neighbors[id]) > 0 {
					n.Description = "Connected to "
					for j, next := range neighbors[id] {
						if j > 0 {
							n.Description += "; "
						}
						n.Description += ideas[next].Title
						if !visited[next] {
							visited[next] = true
							queue = append(queue, next)
						}
					}
					n.Description += "."
				}
				if sub := f.items - i.Items; sub > 0 {
					n.Description = fmt.Sprintf("%s, %d in sub-concepts. ", plural(f.items, "card", "cards"), sub) + n.Description
				}
				view.Nodes = append(view.Nodes, n)
			}
		}
	}
	return view
}
