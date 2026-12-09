package web

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/starter"
	"scry/internal/store"
)

// Topics: the learner's two nouns. A Topic is a top-level idea (a starter
// set, a book, an imported deck). A Concept is an idea nested under it; a
// top-level idea that holds cards directly is a Topic with one Concept of
// its own. URLs, Go identifiers, tables and the JSON API keep "idea".

// masteryView is a Concept's rung on the 0-5 ladder ([LADDER-1]): the
// state in words, and five bar segments that only back the words up.
type masteryView struct {
	Level    int
	State    string // Queued, Learning or Maintaining
	Label    string // "Queued", "Learning · 2 of 5", "Maintaining · 4 of 5"
	Segments [5]bool
}

func newMastery(l srs.Level) masteryView {
	m := masteryView{Level: int(l), State: l.State(), Label: l.State()}
	if l > 0 {
		m.Label = fmt.Sprintf("%s · %d of %d", l.State(), int(l), int(srs.TopLevel))
	}
	for i := range m.Segments {
		m.Segments[i] = i < int(l)
	}
	return m
}

// conceptRow is one Concept as Topics lists it.
type conceptRow struct {
	ID      int64
	Title   string
	Cards   int
	Due     int // scheduled reviews due today
	Mastery masteryView
	Hidden  bool // filtered out by the page's server-side search
}

// CardCount is "9 cards", or the plain words for a Concept with none.
func (c conceptRow) CardCount() string {
	if c.Cards == 0 {
		return "No cards yet"
	}
	return plural(c.Cards, "card", "cards")
}

// topicRow is one Topic with its Concepts and what they add up to.
type topicRow struct {
	ID       int64
	Title    string
	Icon     string
	Concepts []conceptRow
	Cards    int
	Due      int
	// How many of its Concepts stand in each state.
	Queued, Learning, Maintaining int
	Paused                        bool
	Hidden                        bool
}

// Diagnostic reports that every Concept is still Queued: nothing in the
// Topic has been studied, so its first session places the learner.
func (t topicRow) Diagnostic() bool {
	return len(t.Concepts) > 0 && t.Queued == len(t.Concepts)
}

// Counts is "3 concepts · 26 cards".
func (t topicRow) Counts() string {
	return plural(len(t.Concepts), "concept", "concepts") + " · " + plural(t.Cards, "card", "cards")
}

// States is "1 queued · 2 learning · 0 maintaining": every state, so the
// three always add up to the Concept count.
func (t topicRow) States() string {
	return fmt.Sprintf("%d queued · %d learning · %d maintaining", t.Queued, t.Learning, t.Maintaining)
}

// DueLabel is "4 due today".
func (t topicRow) DueLabel() string { return fmt.Sprintf("%d due today", t.Due) }

// topicTotals are the honest totals under the Topics title.
type topicTotals struct{ Topics, Concepts, Cards, Due, Paused int }

// Line is "4 topics · 19 concepts · 74 cards · 12 due today". A paused
// Topic's reviews are not in "due today" (Study leaves them out too), so
// the line then says how many Topics are paused.
func (t topicTotals) Line() string { return strings.Join(t.Parts(), " · ") }

// Parts are the line's phrases; each stays whole when the line wraps.
func (t topicTotals) Parts() []string {
	parts := []string{plural(t.Topics, "topic", "topics"), plural(t.Concepts, "concept", "concepts"),
		plural(t.Cards, "card", "cards"), fmt.Sprintf("%d due today", t.Due)}
	if t.Paused > 0 {
		parts = append(parts, fmt.Sprintf("%d paused", t.Paused))
	}
	return parts
}

// topicIcon is a Topic's subject icon: its starter set's, else the neutral
// deck icon Study's subject header uses.
func topicIcon(origin string) string {
	if set, ok := starter.Get(strings.TrimPrefix(origin, "starter:")); ok && strings.HasPrefix(origin, "starter:") {
		return set.Icon
	}
	return "cards"
}

// topics groups the outline into Topics and their Concepts with each
// Concept's rung and due reviews, all from the learner's own rows.
func (s *Server) topics(ctx context.Context, c *rc, outline []store.Idea) ([]topicRow, topicTotals, error) {
	var totals topicTotals
	rungs, err := c.us.ConceptRungs(ctx)
	if err != nil {
		return nil, totals, err
	}
	due, err := c.us.DueReviews(ctx, app.EndOfDay(c.user, s.App.Now()))
	if err != nil {
		return nil, totals, err
	}
	var out []topicRow
	add := func(t *topicRow, i store.Idea) {
		row := conceptRow{ID: i.ID, Title: i.Title, Cards: i.Items, Due: due[i.ID], Mastery: newMastery(srs.ConceptLevel(rungs[i.ID]))}
		switch row.Mastery.State {
		case srs.Queued:
			t.Queued++
		case srs.Learning:
			t.Learning++
		default:
			t.Maintaining++
		}
		t.Cards += row.Cards
		t.Due += row.Due
		t.Concepts = append(t.Concepts, row)
	}
	for _, i := range outline {
		if i.ParentID == 0 {
			out = append(out, topicRow{ID: i.ID, Title: i.Title, Icon: topicIcon(i.Origin), Paused: i.Paused})
			if i.Items > 0 {
				// A Topic that holds cards directly has one Concept of its own.
				add(&out[len(out)-1], i)
			}
			continue
		}
		if n := len(out); n > 0 && out[n-1].ID == i.ParentID {
			add(&out[n-1], i)
		}
	}
	for _, t := range out {
		totals.Topics++
		totals.Concepts += len(t.Concepts)
		totals.Cards += t.Cards
		if t.Paused {
			totals.Paused++
		} else {
			totals.Due += t.Due
		}
	}
	return out, totals, nil
}

// filterTopics marks what a search leaves out, by the rule the page's
// script applies as the learner types: every word must be in the Topic's
// title (the whole Topic stays) or in a Concept's title together with its
// Topic's (that Concept stays).
func filterTopics(topics []topicRow, q string) (shownTopics, shownConcepts int) {
	words := strings.Fields(strings.ToLower(q))
	has := func(text string) bool {
		text = strings.ToLower(text)
		for _, w := range words {
			if !strings.Contains(text, w) {
				return false
			}
		}
		return true
	}
	for ti := range topics {
		t := &topics[ti]
		whole, any := has(t.Title), false
		for ci := range t.Concepts {
			c := &t.Concepts[ci]
			c.Hidden = !whole && !has(c.Title+" "+t.Title)
			if !c.Hidden {
				any = true
				shownConcepts++
			}
		}
		t.Hidden = !whole && !any
		if !t.Hidden {
			shownTopics++
		}
	}
	return shownTopics, shownConcepts
}

// neighbourRow is one direct neighbour of a Concept, with its own state.
type neighbourRow struct {
	ID      int64
	Title   string
	Topic   string // the Topic it sits in, when that is not its own title
	Mastery masteryView
}

// hoodGroup is one heading of the neighbourhood and the Concepts under it.
type hoodGroup struct {
	Name  string // Builds on, Leads to, Related
	Slug  string
	Links []neighbourRow
}

// neighbourhood is a Concept's one-hop neighbourhood in words: what it
// builds on, what it leads to, and what is related. Empty groups are left
// out, and a Concept with no links has no groups at all.
func (s *Server) neighbourhood(ctx context.Context, c *rc, id int64, outline []store.Idea) ([]hoodGroup, error) {
	hood, err := c.us.Neighbourhood(ctx, id)
	if err != nil || hood.Empty() {
		return nil, err
	}
	// A neighbour's rung covers its own cards and, for a Topic, the cards
	// of the Concepts inside it.
	within := map[int64][]int64{}
	for _, n := range hood.All() {
		within[n.ID] = append(within[n.ID], n.ID)
	}
	var ids []int64
	for _, i := range outline {
		if _, ok := within[i.ParentID]; ok {
			within[i.ParentID] = append(within[i.ParentID], i.ID)
		}
	}
	for _, group := range within {
		ids = append(ids, group...)
	}
	rungs, err := c.us.ConceptRungs(ctx, ids...)
	if err != nil {
		return nil, err
	}
	rows := func(ns []store.Neighbour) []neighbourRow {
		out := make([]neighbourRow, 0, len(ns))
		for _, n := range ns {
			var cards []srs.CardRung
			for _, member := range within[n.ID] {
				cards = append(cards, rungs[member]...)
			}
			out = append(out, neighbourRow{ID: n.ID, Title: n.Title, Topic: n.Topic, Mastery: newMastery(srs.ConceptLevel(cards))})
		}
		return out
	}
	var groups []hoodGroup
	for _, g := range []hoodGroup{
		{Name: "Builds on", Slug: "builds-on", Links: rows(hood.BuildsOn)},
		{Name: "Leads to", Slug: "leads-to", Links: rows(hood.LeadsTo)},
		{Name: "Related", Slug: "related", Links: rows(hood.Related)},
	} {
		if len(g.Links) > 0 {
			groups = append(groups, g)
		}
	}
	return groups, nil
}

// topicPause is Pause and Resume on a Topic: POST /library/ideas/{id}/pause
// with paused=1 or paused=0. Without script the form returns to the page
// it was on; the page's script asks for JSON and updates the row in place.
func (s *Server) topicPause(w http.ResponseWriter, r *http.Request, c *rc) error {
	ctx := r.Context()
	id, err := pathID(r)
	if err != nil {
		return err
	}
	paused := r.FormValue("paused") == "1"
	if err := c.us.SetTopicPaused(ctx, id, paused, s.App.Now()); err != nil {
		return err
	}
	if wantsJSON(r) {
		outline, err := c.us.Outline(ctx)
		if err != nil {
			return err
		}
		_, totals, err := s.topics(ctx, c, outline)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"paused": paused, "totals": totals.Parts()})
		return nil
	}
	sid := strconv.FormatInt(id, 10)
	if r.FormValue("from") == "topic" {
		ok := "resumed"
		if paused {
			ok = "paused"
		}
		return back(w, r, "/library/ideas/"+sid+"?ok="+ok)
	}
	return back(w, r, "/library#topic-"+sid)
}
