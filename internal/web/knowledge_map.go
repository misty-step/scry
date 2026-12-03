package web

import (
	"fmt"
	"net/http"
	"strings"

	"scry/internal/app"
	"scry/internal/store"
)

type mapNode struct {
	ID          int64               `json:"id"`
	ParentID    int64               `json:"parent_id,omitempty"`
	Title       string              `json:"title"`
	Summary     string              `json:"summary,omitempty"`
	Number      string              `json:"number"`
	Status      string              `json:"schedule"`
	Description string              `json:"description"`
	Mastery     string              `json:"mastery"`
	Cards       int                 `json:"cards"`
	DueCount    int                 `json:"due"`
	Held        int                 `json:"held"`
	Reviewed    int                 `json:"reviewed"`
	Stable      int                 `json:"stable"`
	SubCards    int                 `json:"descendant_cards"`
	Preview     []store.ConceptCard `json:"preview,omitempty"`
	Due         bool                `json:"-"`
	Prereqs     []mapJump           `json:"-"`
	Unlocks     []mapJump           `json:"-"`
	Context     []mapJump           `json:"-"`
	BridgeCards []mapBridge         `json:"-"`
	Desktop     mapBox              `json:"-"`
	Phone       mapBox              `json:"-"`
}

func (n mapNode) MasteryLabel() string {
	switch n.Mastery {
	case "needs-review":
		return "Needs review"
	case "mastered":
		return "Mastered"
	case "learning":
		return "Learning"
	default:
		return "Unseen"
	}
}

type mapJump struct {
	ID    int64
	Title string
	Label string
}

type mapEdge struct {
	A      int64  `json:"from"`
	B      int64  `json:"to"`
	Kind   string `json:"kind"`
	Path   string `json:"-"`
	Mobile string `json:"-"`
}

func (e mapEdge) Directional() bool { return e.Kind != "related" }
func (e mapEdge) Dependency() bool  { return e.Kind == "bridge" || e.Kind == "source" }

type mapBridge struct {
	From   int64             `json:"from"`
	To     int64             `json:"to"`
	Bridge store.ConceptCard `json:"bridge"`
	Lead   store.ConceptCard `json:"leads_to"`
	Active bool              `json:"active"`
}

type knowledgeMap struct {
	Nodes   []mapNode   `json:"nodes"`
	Edges   []mapEdge   `json:"edges"`
	Bridges []mapBridge `json:"bridges"`
	Graph   []mapNode   `json:"-"`
	Desktop mapLayout   `json:"-"`
	Phone   mapLayout   `json:"-"`
}

// rollUp includes every descendant once, even if a malformed parent cycle
// is encountered. The outline itself stays in reading order.
type conceptTally struct{ items, due, held, reviewed, reviewDue, stable int }

func (t conceptTally) mastery() string {
	switch {
	case t.reviewDue > 0:
		return "needs-review"
	case t.reviewed == 0:
		return "unseen"
	case t.stable == t.items:
		return "mastered"
	default:
		return "learning"
	}
}

func rollUp(outline []store.Idea, facts map[int64]store.ConceptFacts) map[int64]conceptTally {
	parent := make(map[int64]int64, len(outline))
	for _, i := range outline {
		parent[i.ID] = i.ParentID
	}
	total := make(map[int64]conceptTally, len(outline))
	for _, i := range outline {
		f := facts[i.ID]
		seen := map[int64]bool{}
		for id := i.ID; id != 0 && !seen[id]; id = parent[id] {
			if _, exists := parent[id]; !exists {
				break
			}
			seen[id] = true
			t := total[id]
			t.items += i.Items
			t.due += f.Due
			t.held += f.Held
			t.reviewed += f.Reviewed
			t.reviewDue += f.ReviewDue
			t.stable += f.Stable
			total[id] = t
		}
	}
	return total
}

func (s *Server) libraryMap(w http.ResponseWriter, r *http.Request, c *rc) error {
	data, err := c.us.Map(r.Context(), app.EndOfDay(c.user, s.App.Now()))
	if err != nil {
		return err
	}
	view := makeKnowledgeMap(data)
	if len(view.Nodes) > 0 {
		view.layout()
	}
	return s.render(w, r, c, http.StatusOK, "knowledge-map.html", map[string]any{
		"Title": "Knowledge Map", "Nav": "library", "Map": view,
	})
}

func (s *Server) apiKnowledgeMap(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	data, err := a.us.Map(r.Context(), app.EndOfDay(a.user, s.App.Now()))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, makeKnowledgeMap(data))
	return nil
}

func makeKnowledgeMap(data store.ConceptMap) knowledgeMap {
	view := knowledgeMap{Nodes: make([]mapNode, 0, len(data.Outline)), Edges: []mapEdge{}, Bridges: []mapBridge{}}
	index := make(map[int64]int, len(data.Outline))
	totals := rollUp(data.Outline, data.Facts)
	for _, i := range data.Outline {
		f := totals[i.ID]
		n := mapNode{ID: i.ID, ParentID: i.ParentID, Title: i.Title, Summary: i.Summary, Number: i.Number,
			Cards: f.items, DueCount: f.due, Held: f.held, Reviewed: f.reviewed, Stable: f.stable,
			SubCards: f.items - i.Items, Mastery: f.mastery(), Due: f.due > 0}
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
		index[i.ID] = len(view.Nodes)
		view.Nodes = append(view.Nodes, n)
	}

	// Prefer a concept's own questions, then preview its descendants in
	// outline order without fetching every card in the folder.
	for _, i := range data.Outline {
		seen := map[int64]bool{}
		for id := i.ID; id != 0 && !seen[id]; {
			j, ok := index[id]
			if !ok {
				break
			}
			seen[id] = true
			node := &view.Nodes[j]
			node.Preview = append(node.Preview, data.Cards[i.ID][:min(3-len(node.Preview), len(data.Cards[i.ID]))]...)
			id = node.ParentID
		}
	}

	neighbors := map[int64][]string{}
	seenPairs := map[[2]int64]bool{}
	seenEdges := map[mapEdge]bool{}
	add := func(a, b int64, kind string) {
		ai, okA := index[a]
		bi, okB := index[b]
		edge := mapEdge{A: a, B: b, Kind: kind}
		if a == b || !okA || !okB || seenEdges[edge] {
			return
		}
		seenEdges[edge] = true
		view.Edges = append(view.Edges, edge)
		from, to := &view.Nodes[ai], &view.Nodes[bi]
		pair := [2]int64{min(a, b), max(a, b)}
		if !seenPairs[pair] {
			seenPairs[pair] = true
			neighbors[a] = append(neighbors[a], to.Title)
			neighbors[b] = append(neighbors[b], from.Title)
		}
		jump := func(n *mapNode, label string) mapJump { return mapJump{ID: n.ID, Title: n.Title, Label: label} }
		switch kind {
		case "bridge":
			from.Unlocks = append(from.Unlocks, jump(to, "Bridge cards lead to"))
			to.Prereqs = append(to.Prereqs, jump(from, "Bridge cards"))
		case "source":
			from.Unlocks = append(from.Unlocks, jump(to, "Cards derived here"))
			to.Prereqs = append(to.Prereqs, jump(from, "Source material"))
		case "outline":
			from.Context = append(from.Context, jump(to, "Contains"))
			to.Context = append(to.Context, jump(from, "Part of"))
		case "related":
			from.Context = append(from.Context, jump(to, "Related idea"))
			to.Context = append(to.Context, jump(from, "Related idea"))
		}
	}
	for _, i := range data.Outline {
		add(i.ParentID, i.ID, "outline")
	}
	for _, e := range data.Related {
		add(min(e.A, e.B), max(e.A, e.B), "related")
	}
	for _, e := range data.Sources {
		add(e.A, e.B, "source")
	}
	for _, b := range data.Bridges {
		from, ok := index[b.From]
		if !ok {
			continue
		}
		to, ok := index[b.To]
		if !ok {
			continue
		}
		bridge := mapBridge{From: b.From, To: b.To, Bridge: b.Bridge, Lead: b.Lead, Active: b.Active}
		view.Bridges = append(view.Bridges, bridge)
		view.Nodes[from].BridgeCards = append(view.Nodes[from].BridgeCards, bridge)
		if from != to {
			view.Nodes[to].BridgeCards = append(view.Nodes[to].BridgeCards, bridge)
		}
		add(b.From, b.To, "bridge")
	}
	for i := range view.Nodes {
		n := &view.Nodes[i]
		n.Description = "No concept links."
		if linked := neighbors[n.ID]; len(linked) > 0 {
			n.Description = "Connected to " + strings.Join(linked, "; ") + "."
		}
		if n.SubCards > 0 {
			n.Description = fmt.Sprintf("%s, %d in sub-concepts. ", plural(n.Cards, "card", "cards"), n.SubCards) + n.Description
		}
	}
	return view
}
