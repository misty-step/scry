package web

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"scry/internal/app"
	"scry/internal/store"
)

type phaseLink struct {
	Name, Slug, Question, URL string
	Count                     int
}

// State links start at page one, keeping the search. A copied URL opens
// the same view with or without JavaScript.
func conceptURL(state, search string, page int, pinned bool) string {
	q := url.Values{}
	if pinned {
		q.Set("pinned", "1")
	}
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
	pinned := q.Get("pinned") == "1"
	index, err := s.App.Concepts(r.Context(), c.user, app.ConceptQuery{State: state, Search: search, Page: page, Pinned: pinned})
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
		phases[i].URL = conceptURL(slug, search, 1, pinned)
		if slug == state {
			heading = p.Name
		}
	}
	if pinned && state == "" {
		heading = "Pinned"
	}
	data := map[string]any{
		"Title": "Topics", "Nav": "library", "Flash": libraryFlash[q.Get("ok")],
		"Index": index, "Phases": phases, "State": state, "Search": search, "Heading": heading,
		"All": conceptURL("", search, 1, false), "Clear": conceptURL(state, "", 1, pinned),
		"Pinned": pinned, "TogglePins": conceptURL(state, search, 1, !pinned),
		"Current": conceptURL(state, search, index.Page, pinned),
	}
	// Keep searches, filters and the learner's place in the list undisturbed.
	// Both lookups are optional. A failed suggestion cannot block the library.
	if index.Page == 1 && state == "" && search == "" && !pinned && !q.Has("paused") {
		data["ApplicationLink"] = s.applicationLink(r.Context(), c)
		if kept, e := c.us.KeptQuestions(r.Context(), 0, 1); e == nil && len(kept) > 0 {
			data["Kept"] = kept[0]
		}
		if index.Queued > 0 {
			if idea, err := c.us.QueuedReading(r.Context()); err == nil && idea != nil {
				data["Unstarted"] = idea
			}
		}
		if plan, err := c.us.PracticeChoices(r.Context(), s.App.Now()); err == nil {
			data["Improvement"] = nextImprovement(plan.Suggestions)
		}
	}
	const pauseLimit = 8
	pagePaused, _ := strconv.Atoi(q.Get("paused"))
	pagePaused = max(1, min(pagePaused, 1+index.Topics+index.Concepts))
	paused, err := c.us.PausedPage(r.Context(), pagePaused, pauseLimit)
	if err != nil {
		return err
	}
	if len(paused) == 0 && pagePaused > 1 {
		return back(w, r, "/library?paused=1")
	}
	data["ShowPaused"] = q.Has("paused")
	if pagePaused > 1 {
		data["NewerPauses"] = pagePaused - 1
	}
	if len(paused) > pauseLimit {
		data["OlderPauses"] = pagePaused + 1
		paused = paused[:pauseLimit]
	}
	data["PausedTopics"] = paused
	if index.Page > 1 {
		data["Previous"] = conceptURL(state, search, index.Page-1, pinned)
	}
	if index.Page < index.Pages {
		data["Next"] = conceptURL(state, search, index.Page+1, pinned)
	}
	return s.render(w, r, c, http.StatusOK, "concepts.html", data)
}

func (s *Server) ideaPin(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	value := r.PostFormValue("pinned")
	if value != "1" && value != "0" {
		http.Error(w, "Choose Pin or Unpin.", http.StatusBadRequest)
		return nil
	}
	pinned := value == "1"
	if err := c.us.ChangeIdeaConnections(r.Context(), id, store.IdeaConnections{Pinned: &pinned}, s.App.Now()); err != nil {
		return err
	}
	key := strconv.FormatInt(id, 10)
	if from, err := url.Parse(r.PostFormValue("index")); err == nil && from.Path == "/library" {
		q := from.Query()
		page, _ := strconv.Atoi(q.Get("page"))
		filtered := q.Get("pinned") == "1"
		target := "#pin-" + key
		if filtered && !pinned {
			target = "#concept-results"
		}
		return back(w, r, conceptURL(q.Get("state"), q.Get("find"), page, filtered)+target)
	}
	return back(w, r, "/library/ideas/"+key+"#pin-"+key)
}

// Reuse ranked proposals whose evidence, revision, ownership and decision
// are still current. Never turn a difficult card into an invitation to drill it
// again here. The learner reviews any proposed change before it takes effect.
func nextImprovement(offers []store.Proposal) *store.Proposal {
	for i := range offers {
		switch offers[i].Kind {
		case "edit", "duplicate", "bridge", "prerequisite", "foundation":
			return &offers[i]
		}
	}
	return nil
}
