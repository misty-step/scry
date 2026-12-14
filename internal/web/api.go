package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/starter"
	"scry/internal/store"
)

// The headless API ([AX-1]): everything a learner does in their library and
// in Study, for the learner's own agents and scripts. Every route takes the
// learner's API token (Authorization: Bearer scry_…), answers JSON, and
// works only in that learner's library: each read and write goes through
// the token owner's store.UserStore, so another learner's card, idea or
// review is a 404, exactly as it is in the browser.
//
// Nothing here is a second implementation of Scry. Each route calls the
// same app and store functions as the page a human uses, so the rules hold
// whoever is asking: models (never a heuristic) judge every non-exact
// answer, one answer is one judgment against the allowance, the study
// session's state machine refuses a double submit, new cards stay within
// the day's limit, and a removed card is restorable for 30 days.
//
// Status codes: 200 (201 for something created), 400 malformed request,
// 401 missing or revoked token, 402 no active plan or no allowance left,
// 404 not in this learner's library, 409 the request does not fit the
// study session as it stands, 422 a field broke a rule (said in words),
// 503 the judge could not be reached (nothing was recorded). Every error
// body is {"error": "<a sentence>"}; some add fields a script can act on.
// A request body is exactly one JSON value (decodeJSON): anything else is
// a 400 and changes nothing.

// apiCtx is one authenticated API request: the token and its learner.
type apiCtx struct {
	agentSurface bool
	token        store.AgentToken
	user         store.User
	us           *store.UserStore
	rc           *rc // the same learner, for the helpers pages use
}

type apiHandler func(w http.ResponseWriter, r *http.Request, a *apiCtx) error

func apiError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// api serves one API route. member routes need a live plan, as the pages
// behind member() do (there is no free tier for agents either); the rest
// answer on any plan state, like Settings and its export.
func (s *Server) api(member bool, h apiHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var t store.AgentToken
		var ok bool
		if member {
			t, ok = s.agent(w, r)
		} else {
			t, ok = s.agentToken(w, r)
		}
		if !ok {
			return
		}
		u, err := s.App.Store.UserByID(r.Context(), t.UserID)
		if err != nil {
			apiError(w, http.StatusUnauthorized, "that token is not valid or has been revoked")
			return
		}
		us := s.App.Store.For(u.ID)
		a := &apiCtx{token: t, user: u, us: us, rc: &rc{user: u, us: us, signedIn: true}}
		s.serveAPI(w, r, a, h)
	}
}

func (s *Server) serveAPI(w http.ResponseWriter, r *http.Request, a *apiCtx, h apiHandler) {
	if a.token.ID > 0 {
		r = r.WithContext(store.WithAgentActor(r.Context(), a.token))
	}
	err := h(w, r, a)
	var fe *app.FieldError
	switch {
	case err == nil:
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "That isn't in your library.")
	case errors.As(err, &fe):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": fe.Msg, "field": apiField(fe.Field)})
	case errors.Is(err, app.ErrNoPlan), errors.Is(err, app.ErrPlanEnded):
		apiError(w, http.StatusPaymentRequired, "this learner has no active plan")
	default:
		s.Log.ErrorContext(r.Context(), "api handler failed", "err", err, "path", r.URL.Path)
		s.App.Alert.Notify(r.Context(), "An API request failed", r.Method+" "+r.URL.Path+": "+err.Error())
		apiError(w, http.StatusInternalServerError, "try again")
	}
}

// apiField names a card's field as the API spells it.
func apiField(f string) string {
	if f == "prompt" {
		return "question"
	}
	return f
}

// decodeJSON reads raw as exactly one JSON object into v: no unknown
// fields, no null anywhere in it, and nothing after the object but white
// space. A body like {"answer": "x"} trailing-bytes, two values one after
// the other, a bare null, [] or "x", or a field sent as null
// ({"answer": null}, {"items": [null]}) is malformed and decodes into
// nothing a handler may act on. encoding/json would otherwise take a bare
// null as "nothing to do" and a null field as its zero value (null as "",
// false or 0), so a missing answer would read as a blank one and a PATCH
// could not tell null from a field left out. Scry reads no field as null:
// an optional field is left out instead.
func decodeJSON(raw []byte, v any) error {
	return decodeJSONValue(raw, v, '{')
}

func decodeJSONValue(raw []byte, v any, root json.Delim) error {
	if err := valueWithoutNulls(raw, root); err != nil {
		return err
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return errors.New("bytes after the JSON value")
	}
	return nil
}

// errNull is a request body that is null, or holds a null.
var errNull = errors.New("null is not a value in a request: leave an optional field out")

// valueWithoutNulls checks that raw starts with the required JSON container and no
// null appears in it, at any depth. It reads tokens only; whether the rest
// is well formed is decodeJSON's to say.
func valueWithoutNulls(raw []byte, root json.Delim) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	if tok == nil {
		return errNull
	}
	if d, ok := tok.(json.Delim); !ok || d != root {
		return errors.New("unexpected JSON container")
	}
	for depth := 1; depth > 0; {
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		switch tok {
		case nil:
			return errNull
		case json.Delim('{'), json.Delim('['):
			depth++
		case json.Delim('}'), json.Delim(']'):
			depth--
		}
	}
	return nil
}

// apiDecode reads a JSON request body (1 MiB at most, one JSON value, no
// unknown fields, nothing after it). A body that does not parse is answered
// 400 with hint, and the handler changes nothing.
func apiDecode(w http.ResponseWriter, r *http.Request, v any, hint string) bool {
	raw, err := readLimited(r, 1<<20)
	if err == nil {
		err = decodeJSON(raw, v)
	}
	if err != nil {
		apiError(w, http.StatusBadRequest, badBodyMsg(hint, err))
		return false
	}
	return true
}

// badBodyMsg is the 400 sentence for a body that did not decode: the shape
// to send and, for a null, why it was refused.
func badBodyMsg(hint string, err error) string {
	msg := "send JSON like " + hint
	if errors.Is(err, errNull) {
		msg += " (" + errNull.Error() + ")"
	}
	return msg
}

func apiTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// apiVerdict is a verdict in the words the review shows.
func apiVerdict(v srs.Verdict) string {
	switch v {
	case srs.Right:
		return "correct"
	case srs.Close:
		return "almost"
	case srs.Missed:
		return "incorrect"
	}
	return string(v)
}

// apiSchedule is a card's stored schedule: facts, not scores.
type apiSchedule struct {
	DueAt         string  `json:"due_at"`
	Due           string  `json:"due"` // "due today", "due tomorrow", "in 6 days", or "held"
	New           bool    `json:"new"` // never reviewed
	State         string  `json:"state"`
	Reps          int     `json:"reps"`
	Lapses        int     `json:"lapses"`
	StabilityDays float64 `json:"stability_days"`
	Difficulty    float64 `json:"difficulty"`
	LastReviewAt  string  `json:"last_review_at,omitempty"`
}

// apiItem is a card as Library shows it: question, answer, idea, schedule.
type apiItem struct {
	SourceIdeaID     int64       `json:"source_idea_id,omitempty"`
	SourceMaterialID int64       `json:"source_material_id,omitempty"`
	Ref              string      `json:"ref"`
	CreatedBy        string      `json:"created_by"`
	ID               int64       `json:"id"`
	Question         string      `json:"question"`
	Answer           string      `json:"answer"`
	Idea             string      `json:"idea"`
	IdeaID           int64       `json:"idea_id"`
	Exact            bool        `json:"exact"`
	Source           string      `json:"source,omitempty"`
	CreatedAt        string      `json:"created_at"`
	HeldBy           int         `json:"held_by,omitempty"` // bridge cards holding it out of study
	Schedule         apiSchedule `json:"schedule"`
}

func (s *Server) scheduleView(u store.User, it store.Item, heldBy int) apiSchedule {
	due := dueLabel(u, it, s.App.Now())
	if heldBy > 0 {
		due = "held"
	}
	return apiSchedule{DueAt: apiTime(it.Sched.Due), Due: due, New: it.Sched.New(), State: it.Sched.CardState().String(), Reps: it.Sched.Reps, Lapses: it.Sched.Lapses,
		StabilityDays: it.Sched.Stability, Difficulty: it.Sched.Difficulty, LastReviewAt: apiTime(it.Sched.Last)}
}

func (s *Server) itemView(u store.User, it store.Item, heldBy int) apiItem {
	return apiItem{ID: it.ID, Ref: it.Ref(), CreatedBy: it.CreatedBy, Question: it.Prompt, Answer: it.Answer, Idea: it.IdeaTitle, IdeaID: it.IdeaID, Exact: it.Exact,
		Source: it.Source, SourceMaterialID: it.Material.ID, SourceIdeaID: it.Material.IdeaID, CreatedAt: apiTime(it.Created), HeldBy: heldBy, Schedule: s.scheduleView(u, it, heldBy)}
}

// itemViewOf is itemView for one card, reading whether bridges hold it.
func (s *Server) itemViewOf(ctx context.Context, a *apiCtx, it store.Item) apiItem {
	bs, err := a.us.BridgeState(ctx, it.ID)
	if err != nil {
		return s.itemView(a.user, it, 0)
	}
	return s.itemView(a.user, it, bs.HeldBy)
}

func (s *Server) itemViews(ctx context.Context, a *apiCtx, items []store.Item) ([]apiItem, error) {
	ids := make([]int64, 0, len(items))
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	held, err := a.us.BridgeStates(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make([]apiItem, 0, len(items))
	for _, it := range items {
		out = append(out, s.itemView(a.user, it, held[it.ID].HeldBy))
	}
	return out, nil
}

// apiReview is one judged answer.
type apiReview struct {
	ID          int64  `json:"id"`
	ItemID      int64  `json:"item_id"`
	At          string `json:"at"`
	Verdict     string `json:"verdict"` // correct, almost or incorrect
	Reason      string `json:"reason"`  // the one-line why, in plain words
	Answer      string `json:"answer"`  // what was submitted
	Via         string `json:"via"`
	JudgedBy    string `json:"judged_by"`          // "model", or "exact" for a word-for-word text
	Practice    bool   `json:"practice,omitempty"` // an "Again" attempt: it did not move the schedule
	Explainable bool   `json:"explainable"`        // "Ask Why?" is offered
}

func reviewView(r store.Review, history bool) apiReview {
	by := "model"
	if r.Judge == "exact" {
		by = "exact"
	}
	why := ai.ShownWhy(r.Verdict, r.Reason, r.Answer)
	if history {
		why = ai.HistoryWhy(r.Verdict, r.Reason)
	}
	return apiReview{ID: r.ID, ItemID: r.ItemID, At: apiTime(r.At), Verdict: apiVerdict(r.Verdict), Reason: why,
		Answer: r.Answer, Via: r.Via, JudgedBy: by, Practice: r.Practice, Explainable: r.Explainable()}
}

type apiIdea struct {
	ID       int64  `json:"id"`
	Number   string `json:"number"`
	Title    string `json:"title"`
	Items    int    `json:"items"`
	Pinned   bool   `json:"pinned"`
	Summary  string `json:"summary,omitempty"`
	ParentID int64  `json:"parent_id,omitempty"`
}

func ideaView(i store.Idea) apiIdea {
	return apiIdea{ID: i.ID, Number: i.Number, Title: i.Title, Items: i.Items, Summary: i.Summary, ParentID: i.ParentID, Pinned: i.Pinned}
}

// holdsWords reports whether text holds every word, whatever its case.
func holdsWords(text string, words []string) bool {
	text = strings.ToLower(text)
	for _, w := range words {
		if !strings.Contains(text, strings.ToLower(w)) {
			return false
		}
	}
	return true
}

// apiIdeas is GET /api/v1/ideas: the outline, in reading order. ?q= keeps
// the ideas whose title or summary holds every word.
func (s *Server) apiIdeas(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	outline, err := a.us.Outline(r.Context())
	if err != nil {
		return err
	}
	words := strings.Fields(r.URL.Query().Get("q"))
	out := []apiIdea{}
	for _, o := range outline {
		if holdsWords(o.Title+" "+o.Summary, words) {
			out = append(out, ideaView(o))
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ideas": out})
	return nil
}

// apiIdea is GET /api/v1/ideas/{id}: an idea's page in Library. Its cards
// (and those of the ideas inside it), the ideas it connects to and its
// learning resources.
func (s *Server) apiIdea(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	return s.writeAPIIdea(w, r, a, id, http.StatusOK)
}

func (s *Server) writeAPIIdea(w http.ResponseWriter, r *http.Request, a *apiCtx, id int64, status int) error {
	ctx := r.Context()
	idea, err := a.us.Idea(ctx, id)
	if err != nil {
		return err
	}
	outline, err := a.us.Outline(ctx)
	if err != nil {
		return err
	}
	for _, o := range outline {
		if o.ID == id {
			idea.Number, idea.Depth, idea.Items = o.Number, o.Depth, o.Items
		}
	}
	items, err := a.us.Items(ctx, id)
	if err != nil {
		return err
	}
	views, err := s.itemViews(ctx, a, items)
	if err != nil {
		return err
	}
	related, err := a.us.Related(ctx, id)
	if err != nil {
		return err
	}
	rel := []map[string]any{}
	for _, o := range related {
		rel = append(rel, map[string]any{"id": o.ID, "title": o.Title})
	}
	res, err := a.us.IdeaResources(ctx, id)
	if err != nil {
		return err
	}
	type ideaMaterial struct {
		ID int64 `json:"id"`
		store.Resource
	}
	materials := make([]ideaMaterial, 0, len(res))
	for _, m := range res {
		materials = append(materials, ideaMaterial{ID: m.ID, Resource: m})
	}
	writeJSON(w, status, map[string]any{"idea": ideaView(idea), "items": views, "related_ideas": rel, "resources": materials})
	return nil
}

// apiIdeaRemove is DELETE /api/v1/ideas/{id}: the idea, the ideas inside
// it and their cards go to Recently removed, restorable for 30 days.
func (s *Server) apiIdeaRemove(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := a.us.RemoveIdea(r.Context(), id, s.App.Now()); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"removed": true, "id": id, "restorable_days": removedDays})
	return nil
}

// apiIdeaRestore is POST /api/v1/ideas/{id}/restore.
func (s *Server) apiIdeaRestore(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := a.us.RestoreIdea(r.Context(), id); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"restored": true, "id": id})
	return nil
}

// removedDays is how long a removed card or idea can be restored.
const removedDays = 30

const (
	apiPageDefault = 50
	apiPageMax     = 200
)

// queryInt reads a non-negative whole number from the query; ok is false
// when it is there but is not one.
func queryInt(r *http.Request, name string, def int) (int, bool) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def, true
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return 0, false
	}
	return n, true
}

// apiItems is GET /api/v1/items: the library's cards in Library order, a
// page at a time. ?q= searches as Library's search does (every word in the
// question, the answer or the idea's title); ?idea= keeps one idea and the
// ideas inside it; ?due=1 keeps what is due today; ?limit= (50, at most
// 200) and ?offset= page through it.
func (s *Server) apiItems(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	q := r.URL.Query()
	limit, ok1 := queryInt(r, "limit", apiPageDefault)
	offset, ok2 := queryInt(r, "offset", 0)
	idea, ok3 := queryInt(r, "idea", 0)
	if !ok1 || !ok2 || !ok3 {
		apiError(w, http.StatusBadRequest, "limit, offset and idea are whole numbers, 0 or more")
		return nil
	}
	if limit == 0 || limit > apiPageMax {
		limit = min(max(limit, apiPageDefault), apiPageMax)
	}
	f := store.ItemFilter{Words: strings.Fields(q.Get("q")), IdeaID: int64(idea), Limit: limit, Offset: offset}
	if idea != 0 {
		if _, err := a.us.Idea(ctx, f.IdeaID); err != nil {
			return err
		}
	}
	switch q.Get("due") {
	case "", "0", "false":
	case "1", "true":
		f.DueBefore = app.EndOfDay(a.user, s.App.Now())
	default:
		apiError(w, http.StatusBadRequest, "due is 1 or 0")
		return nil
	}
	items, total, err := a.us.ListItems(ctx, f)
	if err != nil {
		return err
	}
	views, err := s.itemViews(ctx, a, items)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": views, "total": total, "limit": limit, "offset": offset})
	return nil
}

// apiItem is GET /api/v1/items/{id}: a card's own page. The card and its
// schedule, how often it was reviewed and with what verdicts, its history
// (newest first), the cards related to it (their questions, never their
// answers) and its learning resources ([S139-2]).
func (s *Server) apiItem(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	it, err := a.us.Item(ctx, id)
	if err != nil {
		return err
	}
	history, err := a.us.History(ctx, id)
	if err != nil {
		return err
	}
	counts, err := a.us.ReviewCounts(ctx, id)
	if err != nil {
		return err
	}
	bs, err := a.us.BridgeState(ctx, id)
	if err != nil {
		return err
	}
	cards, err := a.us.RelatedCards(ctx, id)
	if err != nil {
		return err
	}
	res, err := a.us.CardResources(ctx, id)
	if err != nil {
		return err
	}
	if res == nil {
		res = []store.Resource{}
	}
	now := s.App.Now()
	related := []map[string]any{}
	for _, c := range cards {
		related = append(related, map[string]any{"id": c.ID, "question": strings.TrimSpace(c.Prompt), "idea": c.IdeaTitle,
			"due_at": apiTime(c.Due), "due": dueLabel(a.user, store.Item{Sched: srs.State{Due: c.Due}}, now)})
	}
	hist := []apiReview{}
	for _, rv := range history {
		hist = append(hist, reviewView(rv, true))
	}
	st := app.StruggleOf(it, history, bs)
	writeJSON(w, http.StatusOK, map[string]any{
		"item":      s.itemView(a.user, it, bs.HeldBy),
		"reviews":   reviewCountsView(counts),
		"history":   hist,
		"related":   related,
		"resources": res,
		// The Strugglometer's facts (Slice 75): a repeated miss, and whether
		// the card is a bridge for another.
		"struggling": st.Struggling,
		"bridge_for": bs.BridgeFor,
	})
	return nil
}

func reviewCountsView(c store.ReviewCounts) map[string]int {
	return map[string]int{"total": c.Total, "correct": c.Right, "almost": c.Close, "incorrect": c.Missed, "practice": c.Practice}
}

// apiItemEdit is PATCH /api/v1/items/{id}: "Edit card". Any of question,
// answer, idea (an existing idea by name, or a new one) and exact; a field
// left out keeps its value. A field sent as null is 400 (decodeJSON): it
// is neither a value to save nor a field left out, so nothing is written. It writes only the card: the schedule, the
// history and any judgment already made stay as they are.
func (s *Server) apiItemEdit(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	var req struct {
		Question *string `json:"question"`
		Answer   *string `json:"answer"`
		Idea     *string `json:"idea"`
		Exact    *bool   `json:"exact"`
	}
	if !apiDecode(w, r, &req, `{"question": "…", "answer": "…", "idea": "…", "exact": false} (any of them)`) {
		return nil
	}
	if req.Question == nil && req.Answer == nil && req.Idea == nil && req.Exact == nil {
		apiError(w, http.StatusUnprocessableEntity, "send at least one of question, answer, idea or exact")
		return nil
	}
	it, err := a.us.Item(ctx, id)
	if err != nil {
		return err
	}
	prompt, answer := it.Prompt, it.Answer
	if req.Question != nil {
		prompt = *req.Question
	}
	if req.Answer != nil {
		answer = *req.Answer
	}
	if req.Idea != nil {
		it, err = s.App.EditCardIdea(ctx, a.user, id, prompt, answer, *req.Idea)
	} else {
		it, err = s.App.EditCard(ctx, a.user, id, prompt, answer)
	}
	if err != nil {
		return err
	}
	if req.Exact != nil && *req.Exact != it.Exact {
		// The card's own page has the same switch ("judged word for word").
		if err := a.us.UpdateItem(ctx, id, it.Prompt, it.Answer, *req.Exact); err != nil {
			return err
		}
		if it, err = a.us.Item(ctx, id); err != nil {
			return err
		}
	}
	bs, err := a.us.BridgeState(ctx, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"saved": true, "item": s.itemView(a.user, it, bs.HeldBy)})
	return nil
}

// apiItemRemove is DELETE /api/v1/items/{id}: the card goes to Recently
// removed (restorable for 30 days) and an open study session moves on from
// it. Removing it again changes nothing.
func (s *Server) apiItemRemove(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	if err := s.App.DeleteCard(r.Context(), a.user, id); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"removed": true, "id": id, "restorable_days": removedDays})
	return nil
}

// apiItemRestore is POST /api/v1/items/{id}/restore: back in its idea and
// in study. A card whose idea was removed comes back with the idea instead.
func (s *Server) apiItemRestore(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	if err := s.App.RestoreCard(ctx, a.user, id); err != nil {
		return err
	}
	it, err := a.us.Item(ctx, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"restored": true, "item": s.itemViewOf(ctx, a, it)})
	return nil
}

// apiItemSnooze is POST /api/v1/items/{id}/snooze: away until the
// learner's tomorrow; an open study session moves on from it.
func (s *Server) apiItemSnooze(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	if _, err := a.us.Item(ctx, id); err != nil {
		return err
	}
	if err := s.App.SnoozeCard(ctx, a.user, id); err != nil {
		return err
	}
	it, err := a.us.Item(ctx, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"snoozed": true, "item": s.itemViewOf(ctx, a, it)})
	return nil
}

// apiRemoved is GET /api/v1/removed: Settings → Recently removed.
func (s *Server) apiRemoved(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	rows, err := recentlyRemoved(r.Context(), a.rc)
	if err != nil {
		return err
	}
	out := []map[string]any{}
	for _, row := range rows {
		out = append(out, map[string]any{"kind": row.Kind, "id": row.ID, "title": row.Title, "detail": row.Detail, "removed_at": apiTime(row.Removed)})
	}
	writeJSON(w, http.StatusOK, map[string]any{"removed": out, "restorable_days": removedDays})
	return nil
}

// apiShelf is GET /api/v1/starter-sets: the starter shelf.
func (s *Server) apiShelf(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	added, err := a.us.StarterAdded(r.Context())
	if err != nil {
		return err
	}
	out := []map[string]any{}
	for _, set := range starter.All() {
		out = append(out, map[string]any{"slug": set.Slug, "title": set.Title, "description": set.Description, "cards": set.Count(), "added": added[set.Slug]})
	}
	writeJSON(w, http.StatusOK, map[string]any{"sets": out})
	return nil
}

// apiShelfAdd is POST /api/v1/starter-sets/{slug}: adds a starter set.
// Adding one already in the library changes nothing.
func (s *Server) apiShelfAdd(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	set, ok := starter.Get(r.PathValue("slug"))
	if !ok {
		apiError(w, http.StatusNotFound, "That starter set isn't on the shelf.")
		return nil
	}
	id, added, err := a.us.AddStarterSet(r.Context(), set, s.App.Now())
	if err != nil {
		return err
	}
	status := http.StatusOK
	if added {
		status = http.StatusCreated
	}
	writeJSON(w, status, map[string]any{"added": added, "slug": set.Slug, "idea_id": id, "cards": set.Count()})
	return nil
}

// Study.
//
// An agent studies the way a learner does: one session, one card at a
// time, in the order Scry planned it ([S111-1]). GET /api/v1/due is
// pressing Study: it goes on with the open session or plans a new one, and
// says which card is waiting. POST /api/v1/reviews answers that card, and
// POST /api/v1/items/{id}/again is "Again" on an exact text just answered.
// The queue never carries an answer, and a question that would give the
// waiting card's answer away is withheld, as it is on the Study screen.

// apiCard is a card in the study queue: never its answer.
type apiCard struct {
	VisualAids []visualAidView `json:"visual_aids,omitempty"`
	ID         int64           `json:"id"`
	Position   int             `json:"position"`           // its place in the session, from 1
	Question   string          `json:"question,omitempty"` // as Study shows it while the card waits
	Hidden     bool            `json:"hidden,omitempty"`   // withheld: it would give the waiting card's answer away
	Deck       string          `json:"deck,omitempty"`     // where the waiting card is from, spoiler-safe
	Label      string          `json:"label,omitempty"`    // for a line of an exact text: which text and line
	Exact      bool            `json:"exact"`              // judged word for word
	New        bool            `json:"new"`                // never reviewed
}

type apiSession struct {
	ID            int64 `json:"id"`
	Total         int   `json:"total"`
	Reviewed      int   `json:"reviewed"`
	Remaining     int   `json:"remaining"`
	Done          bool  `json:"done"`
	FocusedIdeaID int64 `json:"focused_idea_id,omitempty"`
}

func sessionView(sess *store.StudySession) apiSession {
	v := apiSession{ID: sess.ID, Total: len(sess.Entries), Reviewed: sess.Reviewed(), FocusedIdeaID: sess.Scope, Done: sess.Phase() == store.PhaseEnded}
	v.Remaining = v.Total - v.Reviewed
	return v
}

// queueView is the session's waiting card and the cards after it, under
// the Study screen's no-spoiler rules (studyData): the waiting card's
// prompt and deck header are the spoiler-safe ones, a later card's question
// is withheld when it quotes the waiting answer or is related to the
// waiting card ([S139-2]), and no answer is ever included.
func (s *Server) queueView(ctx context.Context, a *apiCtx, sess *store.StudySession) (current *apiCard, queue []apiCard) {
	queue = []apiCard{}
	entries, err := s.App.PreviewQueue(ctx, a.user, sess)
	if err != nil {
		s.Log.ErrorContext(ctx, "api: reading eligible study queue", "err", err)
		return nil, queue
	}
	preview := *sess
	preview.Entries = entries
	sess = &preview
	cur := sess.Current()
	if cur == nil {
		return nil, queue
	}
	related, err := a.us.RelatedIDs(ctx, cur.Item.ID)
	relatedOK := err == nil
	var near []string
	for i := range sess.Entries {
		e := &sess.Entries[i]
		if e.Review != nil && e.Item.ID != sess.RetryItemID {
			continue
		}
		card := apiCard{ID: e.Item.ID, Position: i + 1, Exact: e.Item.Exact, New: e.Item.Sched.Reps == 0}
		if e.Item.ID == cur.Item.ID {
			card.Question = waitingPrompt(e.Item)
			if front := s.cardVisuals(ctx, a.us, e.Item.ID, false).Front; front.ID != 0 {
				card.Question = quizPrompt(e.Item)
				card.VisualAids = []visualAidView{quizFront(front, e.Item.Answer)}
			}
			card.Label = exactLabel(e.Item, false, sess.RetryItemID == e.Item.ID)
			queue = append(queue, card)
			continue
		}
		cue, ok := cueWhile(e.Item, cur.Item.Answer)
		if ok && quotesAnswer(cue, e.Item.Answer) && s.cardVisuals(ctx, a.us, e.Item.ID, false).Front.ID != 0 {
			cue = quizPrompt(e.Item)
		}
		if !relatedOK || related[e.Item.ID] || !ok {
			card.Hidden = true
		} else {
			card.Question = cue
			if len(near) < 3 {
				near = append(near, e.Item.Answer)
			}
		}
		queue = append(queue, card)
	}
	for i := range queue {
		if queue[i].ID == cur.Item.ID {
			place, _ := a.us.IdeaPlace(ctx, cur.Item.IdeaID)
			queue[i].Deck, _ = waitingSubject(ctx, a.rc, cur.Item, place, near...)
			c := queue[i]
			current = &c
		}
	}
	return current, queue
}

// restLine says why nothing is waiting, as Study's "Nothing due" page does.
func (s *Server) restLine(ctx context.Context, a *apiCtx) string {
	now := s.App.Now()
	items, _, err := a.us.Counts(ctx, now)
	if err == nil && items == 0 {
		return "No cards yet. Add cards, or pick a starter set."
	}
	if next, err := a.us.NextDue(ctx); err == nil && !next.IsZero() {
		if next.Before(app.EndOfDay(a.user, now)) {
			return "That's today's " + strconv.Itoa(app.DailyNewCards) + " new cards. More come tomorrow."
		}
		return "Your next review is " + strings.TrimPrefix(dueLabel(a.user, store.Item{Sched: srs.State{Due: next}}, now), "due ") + "."
	}
	return "Nothing else is due today."
}

// studyView is the body GET /api/v1/due answers with, for an open session
// or for none.
func (s *Server) studyView(ctx context.Context, a *apiCtx, sess *store.StudySession) (map[string]any, error) {
	now := s.App.Now()
	items, due, err := a.us.Counts(ctx, app.EndOfDay(a.user, now))
	if err != nil {
		return nil, err
	}
	next, err := a.us.NextDue(ctx)
	if err != nil {
		return nil, err
	}
	body := map[string]any{"library": items, "due_today": due, "next_due_at": apiTime(next),
		"session": nil, "current": nil, "queue": []apiCard{}}
	if sess == nil {
		body["message"] = s.restLine(ctx, a)
		return body, nil
	}
	current, queue := s.queueView(ctx, a, sess)
	body["session"], body["queue"] = sessionView(sess), queue
	if current != nil {
		body["current"] = current
	}
	if sess.PendingReviewID != 0 {
		// A judgment is on the learner's screen; the next answer moves on
		// from it, as "Next card" does.
		body["pending_review_id"] = sess.PendingReviewID
	}
	if offer := s.againOffer(ctx, a, sess); offer != nil {
		body["again"] = offer
	}
	return body, nil
}

// apiDue is GET /api/v1/due: pressing Study. It goes on with the open
// session or plans a new one across every deck, under every rule a
// session has (most urgent reviews first, decks interleaved, at most ten
// new cards a day, about five minutes long). ?idea= is "Study this idea":
// a focused session over that idea. It answers with the card waiting for
// an answer and the cards after it, and with how much is due in all.
func (s *Server) apiDue(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	idea, ok := queryInt(r, "idea", 0)
	if !ok {
		apiError(w, http.StatusBadRequest, "idea is the number of one of your ideas")
		return nil
	}
	study := func() (*store.StudySession, error) {
		if idea != 0 {
			return s.App.StudyIdea(ctx, a.user, int64(idea))
		}
		return s.App.StudyAll(ctx, a.user)
	}
	sess, err := study()
	if err == nil && sess != nil && sess.Phase() == store.PhasePendingReview && func() bool { card, _ := s.queueView(ctx, a, sess); return card == nil }() {
		// A judgment is still up on the session's last card (an exact text
		// the API held for "Again", or one a browser left) and no card
		// waits behind it. Pressing Study moves on from it, as "Next card"
		// does there: the session ends and the next one is planned.
		if err = s.App.Next(ctx, a.user, false); err == nil {
			sess, err = study()
		}
	}
	if err != nil {
		return err
	}
	body, err := s.studyView(ctx, a, sess)
	if err != nil {
		return err
	}
	if sess == nil {
		choices, err := s.App.StudyChoices(ctx, a.user, int64(idea))
		if err != nil {
			return err
		}
		switch {
		case choices.Paused:
			body["message"] = activeSetPause
		case choices.Practice:
			body["message"] = "Practice active set"
		case idea != 0:
			body["message"] = "Nothing in this idea is due today."
		}
	}
	writeJSON(w, http.StatusOK, body)
	return nil
}

// askingSession is the learner's session ready for an answer: open, with
// a card waiting. A judgment still on screen (a browser's post-answer
// review) or an exact text's retry is moved on from first, as "Next card"
// does. It is nil when nothing is due.
func (s *Server) askingSession(ctx context.Context, a *apiCtx) (*store.StudySession, error) {
	for range 3 {
		sess, err := s.App.Study(ctx, a.user)
		if err != nil || sess == nil {
			return nil, err
		}
		if sess.Phase() == store.PhaseAsking && sess.Current() != nil {
			return sess, nil
		}
		if err := s.App.Next(ctx, a.user, false); err != nil {
			return nil, err
		}
	}
	return nil, nil
}

// waitingBehind is the card that waits for an answer once the session
// moves on from the judgment on screen (or the exact text put back up for
// practice): its first entry not yet answered. It is nil when none waits,
// and the session ends when it moves on.
func waitingBehind(sess *store.StudySession) *store.SessionEntry {
	for i := range sess.Entries {
		if sess.Entries[i].Review == nil {
			return &sess.Entries[i]
		}
	}
	return nil
}

// notCurrent answers 409: the card named is not the one waiting.
func (s *Server) notCurrent(ctx context.Context, w http.ResponseWriter, a *apiCtx, itemID int64, sess *store.StudySession) {
	body := map[string]any{"current": nil}
	msg := fmt.Sprintf("Card %d is not waiting for an answer: nothing is due right now.", itemID)
	if sess != nil {
		current, _ := s.queueView(ctx, a, sess)
		if current != nil {
			body["current"] = current
			msg = fmt.Sprintf("Card %d is not the card waiting for an answer; card %d is. Answer that one, or snooze it.", itemID, current.ID)
		} else if sess.Phase() == store.PhasePendingReview {
			msg = fmt.Sprintf("Card %d is not waiting for an answer: the session's last judgment is still up and no card waits behind it. GET /api/v1/due moves on and says which card waits.", itemID)
		}
		if offer := s.againOffer(ctx, a, sess); offer != nil {
			body["again"] = offer
		}
	}
	body["error"] = msg
	writeJSON(w, http.StatusConflict, body)
}

// answeredBefore is the scored judgment of a card already answered in the
// learner's session: the open one, or, when none is open, the one that
// ended last (the answer to a session's last card ends it). It is nil when
// the card has no answer there.
func (s *Server) answeredBefore(ctx context.Context, a *apiCtx, itemID int64) (*store.Review, error) {
	sess, err := a.us.ActiveSession(ctx)
	if err == nil && sess == nil {
		sess, err = a.us.LastEndedSession(ctx)
	}
	if err != nil || sess == nil {
		return nil, err
	}
	for i := range sess.Entries {
		if e := &sess.Entries[i]; e.Item.ID == itemID && e.Review != nil {
			return e.Review, nil
		}
	}
	return nil, nil
}

// alreadyReviewed answers a repeated POST /api/v1/reviews for a card the
// session has already scored (a retry after a lost response): 200 with the
// judgment as it was made, "already_reviewed": true, and where Study
// stands now. Nothing is judged, charged, recorded or rescheduled.
func (s *Server) alreadyReviewed(ctx context.Context, w http.ResponseWriter, a *apiCtx, rv store.Review, prefetch reviewPrefetch) error {
	it, err := a.us.Item(ctx, rv.ItemID)
	if err != nil {
		// Removed since it was answered: the judgment is still the learner's.
		it = store.Item{ID: rv.ItemID, Prompt: rv.GradedPrompt, Answer: rv.GradedExpected}
	}
	credits, creditErr := a.us.CreditFeedback(ctx, rv.ID)
	if creditErr != nil {
		return creditErr
	}
	body := s.agentAwareReviewBody(rv, it, a)
	addReviewVisuals(body, s.cardVisuals(ctx, a.us, rv.ItemID, true))
	body["implicitCredits"] = credits
	if err != nil {
		delete(body, "schedule")
	}
	body["already_reviewed"] = true
	body["message"] = fmt.Sprintf("Card %d was already answered in this session. This is the judgment made then; nothing was judged, charged or rescheduled again.", rv.ItemID)
	s.studyAfter(ctx, a, body)
	if err := s.addLegacyPrefetch(ctx, a, body, rv.ItemID, prefetch); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, body)
	return nil
}

// againOffer is the exact text "Again" can be asked for right now, as the
// Study screen offers it: the one whose word-for-word judgment is still up
// (review_id), or the one already put back up for a practice attempt
// (retrying). It is nil when Again is not on offer.
func (s *Server) againOffer(ctx context.Context, a *apiCtx, sess *store.StudySession) map[string]any {
	switch sess.Phase() {
	case store.PhaseRetryingExact:
		return map[string]any{"item_id": sess.RetryItemID, "retrying": true}
	case store.PhasePendingReview:
		// The same test app.Next makes before it retries: a word-for-word
		// judgment of a card that is still an exact text.
		rv, err := a.us.Review(ctx, sess.PendingReviewID)
		if err != nil || rv.Judge != "exact" {
			return nil
		}
		if it, err := a.us.Item(ctx, rv.ItemID); err != nil || !it.Exact {
			return nil
		}
		return map[string]any{"item_id": rv.ItemID, "review_id": rv.ID}
	}
	return nil
}

// studyAfter adds where Study stands after an answer to body: the next
// waiting card (or null), the session, how much is still due today, and
// "again" when Again is on offer.
func (s *Server) studyAfter(ctx context.Context, a *apiCtx, body map[string]any) {
	body["next"] = nil
	after, err := s.App.ResumeStudy(ctx, a.user)
	if err != nil {
		after = nil
	}
	if after != nil {
		body["session"] = sessionView(after)
		if current, _ := s.queueView(ctx, a, after); current != nil {
			body["next"] = current
		}
		if offer := s.againOffer(ctx, a, after); offer != nil {
			body["again"] = offer
		}
	} else if ended, err := a.us.LastEndedSession(ctx); err == nil && ended != nil {
		body["session"] = sessionView(ended)
	}
	if _, due, err := a.us.Counts(ctx, app.EndOfDay(a.user, s.App.Now())); err == nil {
		body["due_today"] = due
	}
}

// apiReviewAdd is POST /api/v1/reviews: answer the waiting card.
//
// The body is {"item_id": 12, "answer": "…"}; item_id must be the card
// GET /api/v1/due says is waiting (409 otherwise, with the card that is),
// so an answer can never land on a card the agent did not read. The answer
// is judged exactly as a typed answer in Study is (app.Answer): by the
// grading chain, or word for word for an exact text; one judgment against
// the allowance; the schedule moves once. The response is the post-answer
// review: the verdict (correct, almost, incorrect), the one-line reason,
// the card's correct answer, its new schedule and the next waiting card.
//
// The session then moves on by itself, as "Next card" does, with one
// exceptions. Exact judgments stay up for "Again" (apiAgain), and visual
// quiz judgments stay up for authorized delivery of the reveal image. The
// next answer, or GET /api/v1/due once no card waits behind it, moves on.
//
// A card the session has already scored is never judged twice: repeating
// its answer (a retry after a lost response, the session's last card
// included) returns that judgment, 200 with "already_reviewed": true.
func (s *Server) apiReviewAdd(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	// Pointers, so a body without item_id or answer is told from one that
	// sends them: both are required, and a missing one is 400 before the
	// session is looked at. A null (null, {"answer": null}) never decodes
	// (decodeJSON). {"answer": ""} is an answer: a blank attempt, as Study
	// takes it, judged and scored like any other.
	var req struct {
		ItemID *int64  `json:"item_id"`
		Answer *string `json:"answer"`
	}
	const hint = `{"item_id": 12, "answer": "…"}`
	if !apiDecode(w, r, &req, hint) {
		return nil
	}
	if req.ItemID == nil || req.Answer == nil {
		apiError(w, http.StatusBadRequest, "send JSON like "+hint+`: item_id is a number and answer is a string (it may be "")`)
		return nil
	}
	itemID, answer := *req.ItemID, *req.Answer
	if itemID <= 0 {
		apiError(w, http.StatusUnprocessableEntity, "item_id is the id of the card waiting for an answer (see GET /api/v1/due)")
		return nil
	}
	var prefetch reviewPrefetch
	if r.URL.Query().Has("prefetch") || r.URL.Query().Has("include_next") {
		var ok bool
		prefetch, ok = parseReviewPrefetch(w, r)
		if !ok {
			return nil
		}
		if prefetch.limit > 0 && prefetch.scope != 0 {
			if _, err := a.us.Idea(ctx, prefetch.scope); err != nil {
				return err
			}
		}
	}
	// Another learner's card is not found, whatever the session holds.
	if _, err := a.us.ItemRemovedAt(ctx, itemID); err != nil {
		return err
	}
	// already answers with the judgment the session already holds for this
	// card, if it holds one.
	already := func() (bool, error) {
		prior, err := s.answeredBefore(ctx, a, itemID)
		if err != nil || prior == nil {
			return false, err
		}
		return true, s.alreadyReviewed(ctx, w, a, *prior, prefetch)
	}
	// Before anything moves: a retry must not dismiss the judgment it is
	// asking about (an exact text's is still up, with its "Again"), nor the
	// card put back up for practice, nor plan a new session after the last
	// card. That holds for the card being practised too: it was scored in
	// this session, so its answer repeated here is that judgment again.
	// Practice attempts go through POST /api/v1/items/{id}/again.
	open, err := a.us.ActiveSession(ctx)
	if err != nil {
		return err
	}
	if done, err := already(); done || err != nil {
		return err
	}
	// A judgment still up (an exact text's, with its "Again") or a card put
	// back up for practice is moved on from only by an answer to the card
	// waiting behind it, the one GET /api/v1/due names. Any other card is
	// refused here, before anything moves, so an answer sent out of order
	// leaves the judgment and its Again as they were.
	if open != nil && open.Phase() != store.PhaseAsking {
		entries, err := s.App.PreviewQueue(ctx, a.user, open)
		if err != nil {
			return err
		}
		preview := *open
		preview.Entries = entries
		if next := waitingBehind(&preview); next == nil || next.Item.ID != itemID {
			s.notCurrent(ctx, w, a, itemID, open)
			return nil
		}
	}
	sess, err := s.askingSession(ctx, a)
	if err != nil {
		return err
	}
	if sess == nil || sess.Current().Item.ID != itemID {
		if done, err := already(); done || err != nil {
			return err
		}
		s.notCurrent(ctx, w, a, itemID, sess)
		return nil
	}
	rv, err := s.App.Answer(ctx, a.user, itemID, answer, "typed")
	switch {
	case err == nil:
	case errors.Is(err, app.ErrStale):
		// Another request (a browser tab, a second agent, this answer's own
		// twin) got there first.
		if done, err := already(); done || err != nil {
			return err
		}
		sess, serr := a.us.ActiveSession(ctx)
		if serr != nil {
			return serr
		}
		s.notCurrent(ctx, w, a, itemID, sess)
		return nil
	case errors.Is(err, app.ErrJudgeUnavailable):
		apiError(w, http.StatusServiceUnavailable, "Couldn't check that just now. Nothing was recorded; send the same answer again.")
		return nil
	case errors.Is(err, app.ErrAllowance):
		msg := "This month's allowance is used up, so Scry can't judge this answer yet. Top up in Billing."
		if sub, serr := a.us.Subscription(ctx); serr == nil && sub.NoCard() {
			msg = "The trial's allowance is used up, so Scry can't judge this answer yet. Add a card in Billing to keep going."
		}
		apiError(w, http.StatusPaymentRequired, msg)
		return nil
	default:
		return err
	}
	// The review is recorded. Everything after this only reports it.
	it, err := a.us.Item(ctx, rv.ItemID)
	if err != nil {
		it = sess.Current().Item
	}
	visuals := s.cardVisuals(ctx, a.us, it.ID, true)
	if rv.Judge != "exact" && visuals.Reveal.ID == 0 {
		if err := s.App.Next(ctx, a.user, false); err != nil {
			s.Log.ErrorContext(ctx, "api: moving on after an answer failed", "err", err, "user", a.user.ID)
		}
	}
	credits, creditErr := a.us.CreditFeedback(ctx, rv.ID)
	if creditErr != nil {
		return creditErr
	}
	body := s.agentAwareReviewBody(rv, it, a)
	addReviewVisuals(body, visuals)
	body["implicitCredits"] = credits
	s.studyAfter(ctx, a, body)
	if err := s.addLegacyPrefetch(ctx, a, body, rv.ItemID, prefetch); err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, body)
	return nil
}

// apiAgain is POST /api/v1/items/{id}/again: "Again" on an exact text, and
// the practice attempt that follows it, in one request.
//
// It is the Study screen's Again and nothing else: the same two session
// transitions, through the same two functions. app.Next(again) puts the
// card back up (PendingReview → RetryingExact), which the store allows
// only while that card's word-for-word judgment is still up; app.Answer
// then records the attempt as practice (RetryingExact → PendingReview): in
// the card's history, never moving its schedule, never reaching a model or
// the allowance. The attempt's judgment stays up in turn, so Again can be
// asked again. A card put back up already (in a browser) is answered as it
// stands.
//
// The body is {"answer": "…"}. Anything else is refused and changes
// nothing: 422 for a card that is not an exact text, 409 when no judgment
// of that card is up (it was not just answered, or Study has moved on).
func (s *Server) apiAgain(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := itemPathID(r)
	if err != nil {
		return err
	}
	// A pointer, so a body without an answer ({}) is told from an explicit
	// blank one ({"answer": ""}, a blank attempt as Study takes it) and
	// refused with 400, changing nothing. A null (null, {"answer": null})
	// never decodes (decodeJSON).
	var req struct {
		Answer *string `json:"answer"`
	}
	if !apiDecode(w, r, &req, `{"answer": "…"}`) {
		return nil
	}
	if req.Answer == nil {
		apiError(w, http.StatusBadRequest, `send JSON like {"answer": "…"}: answer is a string (it may be "")`)
		return nil
	}
	it, err := a.us.Item(ctx, id)
	if err != nil {
		return err
	}
	if !it.Exact {
		apiError(w, http.StatusUnprocessableEntity, fmt.Sprintf("Again is practice at an exact text, judged word for word. Card %d is not one.", id))
		return nil
	}
	refuse := func() error {
		body := map[string]any{"current": nil, "error": fmt.Sprintf(
			"Again isn't on offer for card %d now. It is offered while the card's word-for-word judgment is still up: right after it is answered in Study, before the next answer.", id)}
		if sess, err := a.us.ActiveSession(ctx); err == nil && sess != nil {
			if current, _ := s.queueView(ctx, a, sess); current != nil {
				body["current"] = current
			}
			if offer := s.againOffer(ctx, a, sess); offer != nil {
				body["again"] = offer
			}
		}
		writeJSON(w, http.StatusConflict, body)
		return nil
	}
	retrying := func() (bool, error) {
		sess, err := a.us.ActiveSession(ctx)
		return err == nil && sess != nil && sess.Phase() == store.PhaseRetryingExact && sess.RetryItemID == id, err
	}
	sess, err := a.us.ActiveSession(ctx)
	if err != nil {
		return err
	}
	if sess == nil {
		return refuse()
	}
	if offer := s.againOffer(ctx, a, sess); offer == nil || offer["item_id"] != id {
		return refuse()
	}
	if sess.Phase() == store.PhasePendingReview {
		// Press "Again".
		if err := s.App.Next(ctx, a.user, true); err != nil {
			return err
		}
	}
	// The card is up for practice, or nothing is answered: a move another
	// request made in between is the same as Again not being on offer.
	if ok, err := retrying(); err != nil || !ok {
		if err != nil {
			return err
		}
		return refuse()
	}
	rv, err := s.App.Answer(ctx, a.user, id, *req.Answer, "typed")
	if errors.Is(err, app.ErrStale) {
		return refuse()
	}
	if err != nil {
		return err
	}
	// The attempt is recorded. Everything after this only reports it.
	if cur, err := a.us.Item(ctx, id); err == nil {
		it = cur
	}
	credits, creditErr := a.us.CreditFeedback(ctx, rv.ID)
	if creditErr != nil {
		return creditErr
	}
	body := s.reviewBody(rv, it, a.user)
	body["implicitCredits"] = credits
	s.studyAfter(ctx, a, body)
	writeJSON(w, http.StatusCreated, body)
	return nil
}

// Keep legacy feedback intact and expose only learner-facing feedback on the agent surface.
func (s *Server) agentAwareReviewBody(rv store.Review, it store.Item, a *apiCtx) map[string]any {
	body := s.reviewBody(rv, it, a.user)
	if !a.agentSurface {
		return body
	}
	review := body["review"].(apiReview)
	if !ai.SafeTutorText(review.Reason) || strings.TrimSpace(review.Reason) == "" {
		review.Reason = ai.PlainWhy(rv.Verdict)
	}
	body["review"] = review
	return body
}

// reviewBody is a judgment as the post-answer review shows it.
func (s *Server) reviewBody(rv store.Review, it store.Item, u store.User) map[string]any {
	body := map[string]any{
		"review":   reviewView(rv, false),
		"question": rv.GradedPrompt,
		"expected": rv.GradedExpected,
		"schedule": s.scheduleView(u, it, 0),
	}
	if rv.GradedPrompt == "" && rv.GradedExpected == "" {
		// Recorded before graded inputs were kept: the card as it stands.
		body["question"], body["expected"] = it.Prompt, it.Answer
	}
	if d := app.ParseDetail(rv); len(d.Ops) > 0 {
		// An exact text's word-for-word comparison.
		body["diff"] = d.Ops
	}
	return body
}

// apiReviewGet is GET /api/v1/reviews/{id}: one judgment from the
// learner's history, as it was made.
func (s *Server) apiReviewGet(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	id, err := pathID(r)
	if err != nil {
		return err
	}
	rv, err := a.us.Review(ctx, id)
	if err != nil {
		return err
	}
	it, err := a.us.Item(ctx, rv.ItemID)
	if errors.Is(err, store.ErrNotFound) {
		// The card was removed since; the judgment is still the learner's.
		credits, err := a.us.CreditFeedback(ctx, rv.ID)
		if err != nil {
			return err
		}
		body := map[string]any{"review": reviewView(rv, false), "question": rv.GradedPrompt, "expected": rv.GradedExpected, "implicitCredits": credits}
		writeJSON(w, http.StatusOK, body)
		return nil
	}
	if err != nil {
		return err
	}
	body := s.reviewBody(rv, it, a.user)
	body["implicitCredits"], err = a.us.CreditFeedback(ctx, rv.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, body)
	return nil
}

// apiExplain is POST /api/v1/reviews/{id}/explain: "Ask Why?" on a
// model-judged answer. It never changes the grade or the schedule; when no
// explanation can be had the review's own reason is returned, with
// fallback set.
func (s *Server) apiExplain(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ex, err := s.App.Explain(r.Context(), a.user, id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "That answer isn't here to explain.")
		return nil
	case errors.Is(err, app.ErrNotExplainable):
		apiError(w, http.StatusUnprocessableEntity, "An exact text has no explanation: the word-by-word comparison shows what differed.")
		return nil
	case err != nil:
		s.Log.ErrorContext(r.Context(), "api explain failed", "err", err, "user", a.user.ID)
		apiError(w, http.StatusServiceUnavailable, "Couldn't explain that just now.")
		return nil
	}
	writeJSON(w, http.StatusOK, map[string]any{"review_id": id, "text": ex.Text, "fallback": ex.Fallback})
	return nil
}

// apiStats is GET /api/v1/stats: whose library this token works in, what
// is in it, what is due, the review history in counts and the plan. Facts
// read from what is stored; no streaks, points or scores.
func (s *Server) apiStats(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	ctx := r.Context()
	idea, ok := queryInt(r, "idea", 0)
	if !ok {
		apiError(w, http.StatusBadRequest, "idea is the number of one of your ideas")
		return nil
	}
	if idea != 0 {
		if _, err := a.us.Idea(ctx, int64(idea)); err != nil {
			return err
		}
	}
	active, _, err := a.us.WorkingSet(ctx, int64(idea))
	if err != nil {
		return err
	}
	cap := app.WorkingCap(int64(idea))
	now := s.App.Now()
	end := app.EndOfDay(a.user, now)
	loc := a.user.Location()
	n := now.In(loc)
	dayStart := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, loc)
	st, err := a.us.Stats(ctx, end, dayStart, now.Add(-7*24*time.Hour), app.LearnerDay(a.user, now))
	if err != nil {
		return err
	}
	sub, perr := s.App.Plan(ctx, a.user.ID)
	if perr != nil && !errors.Is(perr, app.ErrNoPlan) && !errors.Is(perr, app.ErrPlanEnded) {
		return perr
	}
	reserved, err := a.us.ReservedMicros(ctx)
	if err != nil {
		return err
	}
	plan := map[string]any{
		"status": string(sub.Status), "access": perr == nil, "trial": sub.NoCardTrial(),
		"period_end":       apiTime(sub.PeriodEnd),
		"allowance_micros": sub.AllowanceMicros, "allowance_left_micros": max(app.Unreserved(sub, reserved), 0),
	}
	body := map[string]any{
		"learner": map[string]any{"email": a.user.Email, "timezone": loc.String(), "day": app.LearnerDay(a.user, now)},
		"token":   map[string]any{"name": a.token.Name},
		"library": map[string]any{"ideas": st.Ideas, "items": st.Items, "new": st.New, "held": st.Held,
			"due_today": st.Due, "reviews_due_today": st.ReviewsDue, "next_due_at": apiTime(st.NextDue)},
		"reviews": map[string]any{"all": reviewCountsView(st.Reviews), "today": reviewCountsView(st.Today),
			"last_7_days": reviewCountsView(st.Week), "last_review_at": apiTime(st.LastAt)},
		"new_cards":   map[string]any{"presented_today": st.Presents, "daily_limit": app.DailyNewCards},
		"working_set": map[string]any{"active": active, "cap": cap, "new_cards_gated": active >= cap},
		"plan":        plan,
		"session":     nil,
	}
	if sess, err := a.us.ActiveSession(ctx); err == nil && sess != nil {
		body["session"] = sessionView(sess)
	}
	writeJSON(w, http.StatusOK, body)
	return nil
}

// apiExport is GET /api/v1/export: Settings → Your data. ?format=json
// (the default), md or csv, on any plan state.
func (s *Server) apiExport(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	return s.settingsExport(w, r, a.rc)
}
