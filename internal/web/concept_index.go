package web

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"scry/internal/app"
)

type phaseLink struct {
	Name, Slug, Question, URL string
	Count                     int
}

// State links start at page one, keeping the search. A copied URL opens
// the same view with or without JavaScript.
func conceptURL(state, search string, page int) string {
	q := url.Values{}
	if state != "" {
		q.Set("state", state)
	}
	if search != "" {
		q.Set("find", search)
	}
	if page > 1 {
		q.Set("page", strconv.Itoa(page))
	}
	if len(q) == 0 {
		return "/library"
	}
	return "/library?" + q.Encode()
}

func (s *Server) conceptIndex(w http.ResponseWriter, r *http.Request, c *rc) error {
	q := r.URL.Query()
	state, search := strings.ToLower(q.Get("state")), strings.TrimSpace(q.Get("find"))
	switch state {
	case "queued", "learning", "mastering":
	default:
		state = ""
	}
	page, _ := strconv.Atoi(q.Get("page"))
	index, err := s.App.Concepts(r.Context(), c.user, app.ConceptQuery{State: state, Search: search, Page: page})
	if err != nil {
		return err
	}
	if index.Topics == 0 {
		return back(w, r, "/shelf")
	}
	phases := []phaseLink{
		{Name: app.Queued, Count: index.Queued, Question: "What do I want to know?"},
		{Name: app.Learning, Count: index.Learning, Question: "What am I coming to understand?"},
		{Name: app.Mastering, Count: index.Mastering, Question: "What do I know and want to keep?"},
	}
	heading := "All concepts"
	for i, p := range phases {
		slug := strings.ToLower(p.Name)
		phases[i].Slug = slug
		phases[i].URL = conceptURL(slug, search, 1)
		if slug == state {
			heading = p.Name
		}
	}
	data := map[string]any{
		"Title": "Topics", "Nav": "library", "Flash": libraryFlash[q.Get("ok")],
		"Index": index, "Phases": phases, "State": state, "Search": search, "Heading": heading,
		"All": conceptURL("", search, 1), "Clear": conceptURL(state, "", 1),
	}
	if index.Page > 1 {
		data["Previous"] = conceptURL(state, search, index.Page-1)
	}
	if index.Page < index.Pages {
		data["Next"] = conceptURL(state, search, index.Page+1)
	}
	return s.render(w, r, c, http.StatusOK, "concepts.html", data)
}
