package web

import (
	"context"
	"errors"
	"html/template"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/store"
)

type itemRow struct {
	Item     store.Item
	Due      string
	Prompt   template.HTML
	Answer   template.HTML
	Struggle app.Struggle // the Strugglometer's cue, hold or bridge note
}

type itemList struct {
	Rows                      []itemRow
	New, ReviewsDue, SubCards int
}

func (s *Server) itemRows(ctx context.Context, c *rc, items []store.Item, ideaID int64, words []string) itemList {
	// A deck list without its cues is still a deck list: a failure to read
	// them is logged and the rows are shown plain.
	st, err := s.App.Struggles(ctx, c.user, items)
	if err != nil {
		s.Log.ErrorContext(ctx, "struggle cues unavailable", "err", err, "user", c.user.ID)
	}
	list := itemList{Rows: make([]itemRow, 0, len(items))}
	now := s.App.Now()
	tomorrow := app.EndOfDay(c.user, now)
	for _, it := range items {
		row := itemRow{Item: it, Due: dueLabel(c.user, it, now),
			Prompt: markParts(it.Prompt, words), Answer: markParts(it.Answer, words), Struggle: st[it.ID]}
		switch {
		case row.Struggle.HeldBy > 0:
			row.Due = "held"
		case it.Sched.Due.Before(tomorrow):
			if it.Sched.New() {
				row.Due = "new"
				list.New++
			} else {
				list.ReviewsDue++
			}
		}
		if ideaID != 0 && it.IdeaID != ideaID {
			list.SubCards++
		}
		list.Rows = append(list.Rows, row)
	}
	return list
}

var libraryFlash = map[string]string{
	"removed":  "Removed. You can restore it in Settings for 30 days.",
	"saved":    "Saved.",
	"queued":   "Saved for later.",
	"material": "Study material added.",
	"approved": "Approved. It's in your library.",
	// Slice 75: bridge cards.
	"held":      "Bridges added. This card is held until each bridge is answered Correct or Almost Correct once.",
	"released":  "Hold released. The card is due again on its own schedule; its bridges stay in your library.",
	"nobridges": "This card isn't offered bridge cards right now.",
	// S111-1: "Study this idea" with nothing eligible in it.
	"nothingdue": "Nothing in this idea is due today.",
	"dailynew":   "You’ve reached today’s limit for new cards. You can still explore this concept or start tomorrow.",
}

func (s *Server) library(w http.ResponseWriter, r *http.Request, c *rc) error {
	if r.PathValue("id") == "" && r.URL.Query().Get("view") == "by-topic" {
		return s.topicIndex(w, r, c)
	}
	return s.libraryPage(w, r, c, materialForm{})
}

func (s *Server) libraryPage(w http.ResponseWriter, r *http.Request, c *rc, form materialForm) error {
	ctx := r.Context()
	if r.PathValue("id") == "" && r.URL.Query().Get("view") == "map" {
		// Owner ruling 2026-12-08: the whole-library Knowledge Map is
		// retired. A concept's one-hop neighborhood lives on its page.
		return back(w, r, "/library")
	}
	if r.PathValue("id") == "" && r.URL.Query().Get("view") != "topics" && strings.TrimSpace(r.URL.Query().Get("q")) == "" {
		return s.conceptIndex(w, r, c)
	}
	var id int64
	var err error
	if r.PathValue("id") != "" {
		if id, err = pathID(r); err != nil {
			return err
		}
	}
	data := map[string]any{"Title": "Topics", "Nav": "library", "Flash": libraryFlash[r.URL.Query().Get("ok")], "ItemPages": 1}
	window, err := s.libraryOutline(r, c, id, data)
	if err != nil {
		return err
	}
	outline := window.Ideas
	if len(outline) == 0 && r.PathValue("id") == "" {
		return back(w, r, "/shelf")
	}
	data["Outline"] = outline
	// After an import, Library opens on the imported idea with a plain
	// count (S106-3): "Imported 42 cards."
	if n, err := strconv.Atoi(r.URL.Query().Get("imported")); err == nil && n > 0 {
		data["Flash"] = "Imported " + plural(n, "card", "cards") + "."
	}
	if q := strings.TrimSpace(r.URL.Query().Get("q")); q != "" && r.PathValue("id") == "" {
		items, err := c.us.Search(ctx, q)
		if err != nil {
			return err
		}
		data["Query"], data["Results"] = q, s.itemRows(ctx, c, items, 0, strings.Fields(q)).Rows
		data["Title"] = "Search: " + q
		return s.render(w, r, c, http.StatusOK, "library.html", data)
	}
	if id == 0 {
		if window.Page > 0 {
			data["OutlineOnly"] = true
			return s.render(w, r, c, http.StatusOK, "library.html", data)
		}
		id = outline[0].ID
	}
	idea, err := c.us.Idea(ctx, id)
	if err != nil {
		return err
	}
	for _, o := range outline {
		if o.ID == id {
			idea.Number, idea.Depth, idea.Items = o.Number, o.Depth, o.Items
		}
	}
	related, err := c.us.RelatedPreview(ctx, id, 8)
	if err != nil {
		return err
	}
	var items []store.Item
	if window.Page > 0 {
		items, err = libraryItems(r, c, idea, window.SelectedCards, data)
	} else {
		items, err = c.us.Items(ctx, id)
	}
	if err != nil {
		return err
	}
	data["Title"], data["Idea"], data["Related"] = idea.Title, idea, related
	data["Items"] = s.itemRows(ctx, c, items, id, nil)
	data["OpenParent"] = idea.ParentID
	materials, err := c.us.IdeaResources(ctx, id)
	if err != nil {
		return err
	}
	// A question can become the lesson with a single deliberate action.
	// Keep the original wording, even when the outline title is shorter.
	if len(items) == 0 && len(materials) == 1 && materials[0].Kind == "explainer" && materials[0].Title == "Saved question" && materials[0].URL == "" {
		data["SavedQuestion"] = materials[0].Body
	}
	data["Connected"], data["MaterialForm"] = newConnected(materials), form
	status := http.StatusOK
	if form.Error != "" {
		status = http.StatusUnprocessableEntity
	}
	return s.render(w, r, c, status, "library.html", data)
}

func (s *Server) ideaRemove(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := c.us.RemoveIdea(r.Context(), id, s.App.Now()); err != nil {
		return err
	}
	return back(w, r, "/library?ok=removed")
}

func (s *Server) itemPage(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	it, err := c.us.Item(r.Context(), id)
	if err != nil {
		return err
	}
	history, err := c.us.History(r.Context(), id)
	if err != nil {
		return err
	}
	flags, err := c.us.RecentQuestionFlags(r.Context(), id)
	if err != nil {
		return err
	}
	bs, err := c.us.BridgeState(r.Context(), id)
	if err != nil {
		return err
	}
	st := app.StruggleOf(it, history, bs)
	due := dueLabel(c.user, it, s.App.Now())
	if st.HeldBy > 0 {
		due = "held · " + due + " on its own schedule"
	}
	visuals := s.cardVisuals(r.Context(), c.us, it.ID, false)
	var images []visualAidView
	for _, aid := range []store.VisualAid{visuals.Front, visuals.Supplemental} {
		if aid.ID != 0 {
			images = append(images, visualView(aid))
		}
	}
	return s.render(w, r, c, http.StatusOK, "item.html", map[string]any{
		"Title": "Item", "Nav": "library", "Item": it, "Due": due, "History": history, "VisualAids": images,
		"QuestionFlags": flags,
		"Bridge":        bridgeViewFor(r.Context(), c, it, st, "item"),
		"Connected":     s.cardConnected(r.Context(), c, it),
		"Flash":         libraryFlash[r.URL.Query().Get("ok")], "Error": map[string]string{"needboth": "An item needs both a question and an answer."}[r.URL.Query().Get("err")],
	})
}

func (s *Server) itemSave(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := c.us.Item(r.Context(), id); err != nil {
		return err
	}
	prompt, answer := strings.TrimSpace(r.FormValue("prompt")), strings.TrimSpace(r.FormValue("answer"))
	if prompt == "" || answer == "" || len(prompt) > 1000 || len(answer) > 2000 {
		return back(w, r, "/library/items/"+strconv.FormatInt(id, 10)+"?err=needboth")
	}
	if err := c.us.UpdateItem(r.Context(), id, prompt, answer, r.FormValue("exact") == "1"); err != nil {
		return err
	}
	return back(w, r, "/library/items/"+strconv.FormatInt(id, 10)+"?ok=saved")
}

func (s *Server) itemRemove(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	it, err := c.us.Item(r.Context(), id)
	if err != nil {
		return err
	}
	if err := c.us.RemoveItem(r.Context(), id, s.App.Now()); err != nil {
		return err
	}
	return back(w, r, "/library/ideas/"+strconv.FormatInt(it.IdeaID, 10)+"?ok=removed")
}

// ideaGroup is one idea of a draft with the items waiting under it.
type ideaGroup struct {
	Title   string
	Summary string
	Items   []store.Suggestion
}

// suggestionHome is where deciding a suggestion returns: its draft, or
// the library for an old inbox suggestion (there is no Inbox, S106-4).
func suggestionHome(sg store.Suggestion) string {
	if sg.DraftID != 0 {
		return "/learn/" + strconv.FormatInt(sg.DraftID, 10) + "?outline=1"
	}
	return "/library"
}

func (s *Server) suggestionApprove(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	sg, err := c.us.Suggestion(r.Context(), id)
	if err != nil {
		return err
	}
	card, err := c.us.Approve(r.Context(), id, s.App.Now())
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if card != 0 && sg.DraftID != 0 {
		dest := "/learn/" + strconv.FormatInt(sg.DraftID, 10) + "?saved=" + strconv.FormatInt(card, 10)
		if r.PostFormValue("keep") != "1" {
			dest += "&outline=1"
		}
		return back(w, r, dest)
	}
	return back(w, r, suggestionHome(sg))
}

func (s *Server) suggestionDismiss(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	sg, err := c.us.Suggestion(r.Context(), id)
	if err != nil {
		return err
	}
	if err := c.us.Dismiss(r.Context(), id, s.App.Now()); err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	return back(w, r, suggestionHome(sg))
}

func (s *Server) learn(w http.ResponseWriter, r *http.Request, c *rc) error {
	sub, err := s.App.Plan(r.Context(), c.user.ID)
	if err != nil {
		return err
	}
	reserved, err := c.us.ReservedMicros(r.Context())
	if err != nil {
		return err
	}
	hint := ""
	if app.Unreserved(sub, reserved) < s.App.DraftBudget() {
		hint = "Not enough allowance left for a draft. Top up or check Billing."
		if sub.NoCard() {
			hint = "Not enough of the trial's allowance left for a draft. Add a card in Billing to keep going."
		}
	}

	q := r.URL.Query().Get("q")
	if id := positiveID(r.URL.Query().Get("kept")); id != 0 {
		kept, err := c.us.KeptQuestions(r.Context(), id, 1)
		if err != nil {
			return err
		}
		if len(kept) == 0 {
			return store.ErrNotFound
		}
		q = kept[0].Question
	}
	// "Ask again" and "Try a narrower topic" on a draft reopen Create with
	// that draft's request (pasted material can be 16,000 characters, too
	// long to carry in a link), so it can be edited and sent again.
	if from, err := strconv.ParseInt(r.URL.Query().Get("draft"), 10, 64); err == nil && from > 0 {
		if d, err := c.us.Draft(r.Context(), from); err == nil {
			q = d.Query
		}
	}
	return s.render(w, r, c, http.StatusOK, "learn.html", map[string]any{"Title": "Create", "Nav": "learn", "Q": q, "Error": hint, "Examples": learnExamples,
		"ImportError": importRefusals[r.URL.Query().Get("import")]})
}

// learnExamples are Create's concrete starting points (DESIGN.md, Create):
// a book's title, a mental model and a technical topic. Tapping one fills
// the field; without script each is a link that opens Create with it filled.
var learnExamples = []string{
	"Meditations by Marcus Aurelius",
	"Second-order thinking",
	"How HTTPS keeps a connection private",
}

func (s *Server) learnAsk(w http.ResponseWriter, r *http.Request, c *rc) error {
	q := r.FormValue("q")
	id, err := s.App.Learn(r.Context(), c.user, q)
	var fe *app.FieldError
	if errors.As(err, &fe) {
		return s.render(w, r, c, http.StatusUnprocessableEntity, "learn.html", map[string]any{"Title": "Create", "Nav": "learn", "Q": q, "Error": fe.Msg, "Examples": learnExamples})
	}
	if err != nil {
		return err
	}
	return back(w, r, "/learn/"+strconv.FormatInt(id, 10))
}

func (s *Server) draft(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	d, err := c.us.Draft(r.Context(), id)
	if err != nil {
		return err
	}
	list, err := c.us.Suggestions(r.Context(), id)
	if err != nil {
		return err
	}
	pending, approved, _, err := c.us.SuggestionCounts(r.Context(), id)
	if err != nil {
		return err
	}
	var groups []ideaGroup
	for _, sg := range list {
		if n := len(groups); n == 0 || groups[n-1].Title != sg.IdeaTitle {
			groups = append(groups, ideaGroup{Title: sg.IdeaTitle, Summary: sg.IdeaSummary})
		}
		groups[len(groups)-1].Items = append(groups[len(groups)-1].Items, sg)
	}
	kind := "topic"
	switch {
	case d.Kind == "book":
		kind = "book · core ideas"
	case ai.IsMaterial(d.Query):
		kind = "from your notes"
	}
	if d.Title == "" {
		// Named before the model answers: never the whole pasted text.
		d.Title = app.DraftTitle(d.Query)
	}
	// A first explanation is useful as soon as a complete idea arrives.
	// Leave the rest in the background unless the reader asks for it.
	outline := r.URL.Query().Get("outline") == "1"
	var lesson *store.Suggestion
	var saved *store.Item
	if cardID := positiveID(r.URL.Query().Get("saved")); cardID != 0 {
		card, err := c.us.Item(r.Context(), cardID)
		if err == nil {
			var sg store.Suggestion
			sg, err = c.us.KeptLesson(r.Context(), id, card)
			if err == nil {
				lesson, saved = &sg, &card
			}
		}
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return err
		}
	}
	if lesson == nil && len(list) > 0 && (d.Status == "ready" || d.Status == "drafting") {
		lesson = &list[0]
	}
	resume, err := c.us.HasActiveSession(r.Context())
	if err != nil {
		return err
	}
	return s.render(w, r, c, http.StatusOK, "draft.html", map[string]any{
		"Lesson": lesson, "Saved": saved, "Resume": resume, "Outline": outline,
		"Polling": d.Status == "drafting" && (lesson == nil || outline),
		"Title":   d.Title, "Nav": "learn", "Draft": d, "Kind": kind, "Groups": groups, "Pending": pending, "Approved": approved,
		"Flash": map[string]string{"import": "Sent to drafting: that Markdown has no card blocks, so Scry's drafting agent is writing its cards. Approve them here."}[r.URL.Query().Get("from")],
		"Ideas": len(groups), "Reset": c.sub.PeriodEnd.In(c.user.Location()), "NoCard": c.sub.NoCard(),
		"Retry": "/learn?draft=" + strconv.FormatInt(d.ID, 10),
	})
}

func (s *Server) draftApproveAll(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := c.us.Draft(r.Context(), id); err != nil {
		return err
	}
	cards, err := c.us.ApproveAll(r.Context(), id, s.App.Now())
	if err != nil {
		return err
	}
	dest := "/learn/" + strconv.FormatInt(id, 10)
	if len(cards) > 0 {
		dest += "?saved=" + strconv.FormatInt(cards[0], 10)
	}
	return back(w, r, dest)
}

// ideaPause pauses or resumes a topic in Study ("Pause in Study").
func (s *Server) ideaPause(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := s.App.SetTopicPaused(r.Context(), c.user, id, r.FormValue("paused") == "1"); err != nil {
		return err
	}
	return back(w, r, "/library/ideas/"+strconv.FormatInt(id, 10))
}
