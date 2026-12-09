package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// Learn first ([LEARN-1]): the full-stage lesson. One question is on stage
// at a time. The learner answers it or asks to be told; then the idea is
// shown in three plain lines beside its plate, and the next question
// follows. Nothing here records a review or moves a schedule.

type teachLine struct{ Icon, Label, Text string }

type teachChip struct{ Kind, Label, Prefill string }

type teachPlate struct {
	URL, Alt, Caption string
	Width, Height     int
}

// teachAfter is what follows a question: the verdict (unless the learner
// asked to be told), a good answer, the idea and the way on.
type teachAfter struct {
	Told     bool
	Verdict  srs.Verdict
	Word     string // Correct. / Almost. / Not yet.
	Icon     string
	Why      string // the judge's one-line reason
	Answer   string
	Expected string
	IdeaOpen bool
	Lines    []teachLine
	Plate    *teachPlate
	Drawing  bool // a plate can be generated; the page asks for it
	CanAsk   bool
	Chips    []teachChip
	Thread   []app.TeachReply
	Last     bool
	Next     int
}

type teachView struct {
	CSRF       string
	ItemID     int64
	Title      string
	Level      int
	LevelWords string // Queued, "Learning · 2 of 5"
	Bars       []bool
	Step       int // zero-based
	Steps      int
	Ticks      []string
	Kind       string
	Question   string
	Draft      string
	Error      string
	ErrorLink  string
	ErrorHref  string
	AskError   string
	AskDraft   string
	Review     bool // opened from the post-answer review
	After      *teachAfter
}

func (v teachView) ThreadJSON() string {
	if v.After == nil || len(v.After.Thread) == 0 {
		return "[]"
	}
	raw, _ := json.Marshal(v.After.Thread)
	return string(raw)
}

// StepWords says where the learner is, for screen readers.
func (v teachView) StepWords() string {
	return "Question " + strconv.Itoa(v.Step+1) + " of " + strconv.Itoa(v.Steps)
}

func levelWords(level srs.Level) string {
	if level <= 0 {
		return srs.Queued
	}
	return level.State() + " · " + strconv.Itoa(int(level)) + " of " + strconv.Itoa(int(srs.TopLevel))
}

func teachLines(t app.Teach) []teachLine {
	g := t.Grounding
	labels := [3]string{"What it is.", "Why it matters.", "Picture it."}
	if t.Source == app.TeachCard {
		labels = [3]string{"The core idea.", "Where it fits.", ""}
	}
	var lines []teachLine
	for i, text := range []string{g.What, g.Why, g.Analogy} {
		if text != "" && labels[i] != "" {
			lines = append(lines, teachLine{[]string{"bulb", "trend", "image"}[i], labels[i], text})
		}
	}
	return lines
}

func teachChips(t app.Teach) []teachChip {
	compare := teachChip{Kind: ai.FollowCompare, Label: "Compare to…", Prefill: "Compare this to "}
	if c := t.Grounding.Contrast; c != "" {
		compare = teachChip{Kind: ai.FollowCompare, Label: "Compare to " + c}
	}
	return []teachChip{{Kind: ai.FollowWhy, Label: "Ask why"}, {Kind: ai.FollowExample, Label: "Another example"}, compare}
}

// teachQuestion builds the view of one question waiting on stage.
func teachQuestion(csrf string, t app.Teach, step int, review bool) teachView {
	if step < 0 || step >= len(t.Steps) {
		step = 0
	}
	v := teachView{CSRF: csrf, ItemID: t.Card.ID, Title: t.Card.IdeaTitle, Level: int(t.Level), LevelWords: levelWords(t.Level),
		Step: step, Steps: len(t.Steps), Kind: t.Steps[step].Kind, Question: t.Steps[step].Question, Review: review}
	for i := 1; i <= int(srs.TopLevel); i++ {
		v.Bars = append(v.Bars, i <= int(t.Level))
	}
	for i := range t.Steps {
		switch {
		case i < step:
			v.Ticks = append(v.Ticks, "is-complete")
		case i == step:
			v.Ticks = append(v.Ticks, "is-current")
		default:
			v.Ticks = append(v.Ticks, "")
		}
	}
	return v
}

// teachAnswered adds what follows the question on stage.
func teachAnswered(v teachView, t app.Teach, verdict *app.TeachVerdict, answer string, thread []app.TeachReply) teachView {
	after := &teachAfter{Told: verdict == nil, Answer: answer, Expected: t.Steps[v.Step].Expected, Lines: teachLines(t),
		CanAsk: t.CanAsk, Thread: thread, Last: v.Step == len(t.Steps)-1, Next: v.Step + 1}
	// The idea is shown in full the first time, and whenever the learner
	// asked to be told. After that it waits behind one quiet disclosure.
	after.IdeaOpen = v.Step == 0 || after.Told
	if verdict != nil {
		after.Verdict, after.Why = verdict.Verdict, ai.ShownWhy(verdict.Verdict, verdict.Reason, answer)
		switch verdict.Verdict {
		case srs.Right:
			after.Word, after.Icon = "Correct.", "verdict-right"
		case srs.Close:
			after.Word, after.Icon = "Almost.", "verdict-close"
		default:
			after.Word, after.Icon = "Not yet.", "verdict-missed"
		}
	}
	if t.CanAsk {
		after.Chips = teachChips(t)
	}
	switch {
	case t.Grounding.Plate != nil:
		p := t.Grounding.Plate
		after.Plate = &teachPlate{URL: assetURL(p.Asset), Alt: p.Alt, Caption: p.Caption, Width: p.Width, Height: p.Height}
	case t.Aid.ID != 0:
		aid := visualView(t.Aid)
		after.Plate = &teachPlate{URL: aid.URL, Alt: aid.AltText, Width: 1024, Height: 1024}
	default:
		after.Drawing = t.CanDraw
	}
	v.After = after
	return v
}

func (s *Server) teachLesson(w http.ResponseWriter, r *http.Request, c *rc, id int64) (app.Teach, error) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Security-Policy", s.policy(true, true))
	t, err := s.App.Teach(r.Context(), c.user, id)
	if errors.Is(err, app.ErrNotTeachable) {
		return t, store.ErrNotFound
	}
	return t, err
}

func (s *Server) writeTeach(w http.ResponseWriter, v teachView) error {
	var b bytes.Buffer
	if err := s.pages["study.html"].ExecuteTemplate(&b, "teach", v); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, err := b.WriteTo(w)
	return err
}

func (s *Server) teachHTML(v teachView) (string, error) {
	var b bytes.Buffer
	err := s.pages["study.html"].ExecuteTemplate(&b, "teach", v)
	return b.String(), err
}

// studyTeach serves one question of a card's lesson. The page's script
// asks for the fragment; a plain visit opens the lesson on the Study page.
func (s *Server) studyTeach(w http.ResponseWriter, r *http.Request, c *rc) error {
	q := r.URL.Query()
	id, step := positiveID(q.Get("item_id")), int(positiveID(q.Get("step")))
	t, err := s.teachLesson(w, r, c, id)
	if err != nil {
		return err
	}
	if r.Header.Get("Accept") != "text/html" {
		return back(w, r, studyOn("teach="+strconv.FormatInt(id, 10)+"&step="+strconv.Itoa(step)))
	}
	return s.writeTeach(w, teachQuestion(c.sess.CSRF, t, step, q.Get("review") == "1"))
}

// teachPage renders the Study page with the lesson open, for a browser
// without script. The lesson must be for the card that is waiting.
func (s *Server) teachPage(w http.ResponseWriter, r *http.Request, c *rc, v teachView) error {
	sess, err := c.us.ActiveSession(r.Context())
	if err != nil {
		return err
	}
	if sess == nil {
		return back(w, r, studyOn(""))
	}
	data := s.studyData(r.Context(), c, sess)
	if it, ok := data["Item"].(store.Item); !ok || it.ID != v.ItemID || data["Judged"] != nil {
		return back(w, r, studyOn(""))
	}
	data["Teach"] = v
	return s.render(w, r, c, http.StatusOK, "study.html", data)
}

// teachTrouble says in words why the tutor or the judge could not answer.
func teachTrouble(c *rc, err error, what string) (msg, link, href string, ok bool) {
	var fe *app.FieldError
	switch {
	case errors.As(err, &fe):
		return fe.Msg, "", "", true
	case errors.Is(err, app.ErrTutorUnavailable):
		return "Couldn't answer that just now. Try again in a moment.", "", "", true
	case errors.Is(err, app.ErrJudgeUnavailable):
		return "Couldn't check that just now. Your answer is still here; try again.", "", "", true
	case errors.Is(err, app.ErrAllowance) && c.sub.NoCard():
		return "You've used the trial's allowance, so Scry can't " + what + " yet. Add a card to keep going.", "Add a card", "/signup/card", true
	case errors.Is(err, app.ErrAllowance):
		return "You've reached this month's allowance, so Scry can't " + what + " yet. It resets on " +
			c.sub.PeriodEnd.In(c.user.Location()).Format("January 2") + ".", "Top up in Billing", "/billing", true
	}
	return "", "", "", false
}

func teachThread(raw string) []app.TeachReply {
	var thread []app.TeachReply
	if len(raw) > 16<<10 || json.Unmarshal([]byte(raw), &thread) != nil {
		return nil
	}
	return thread
}

func followTurns(thread []app.TeachReply) []ai.FollowTurn {
	turns := make([]ai.FollowTurn, 0, len(thread))
	for _, t := range thread {
		turns = append(turns, ai.FollowTurn{Ask: t.Ask, Reply: t.Reply})
	}
	return turns
}

// studyTeachCheck judges the answer to the question on stage, or, when the
// learner chose "Just tell me", shows the idea without judging anything.
func (s *Server) studyTeachCheck(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, step := positiveID(r.FormValue("item_id")), int(positiveID(r.FormValue("step")))
	answer, told := r.FormValue("answer"), r.FormValue("tell") == "1"
	t, err := s.teachLesson(w, r, c, id)
	if err != nil {
		return err
	}
	if step >= len(t.Steps) {
		return store.ErrNotFound
	}
	v := teachQuestion(c.sess.CSRF, t, step, r.FormValue("review") == "1")
	if told {
		v = teachAnswered(v, t, nil, "", nil)
	} else {
		verdict, err := s.App.TeachCheck(r.Context(), c.user, id, v.Kind, answer)
		if err != nil {
			msg, link, href, ok := teachTrouble(c, err, "check this answer")
			if !ok {
				return err
			}
			if wantsJSON(r) {
				// Said in words by the page, so it is a normal answer.
				writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "link": link, "href": href})
				return nil
			}
			v.Draft, v.Error, v.ErrorLink, v.ErrorHref = answer, msg, link, href
			return s.teachPage(w, r, c, v)
		}
		v = teachAnswered(v, t, &verdict, app.NormalizeAnswer(answer), nil)
	}
	if wantsJSON(r) {
		html, err := s.teachHTML(v)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "html": html})
		return nil
	}
	return s.teachPage(w, r, c, v)
}

// studyTeachAsk answers one follow-up in place.
func (s *Server) studyTeachAsk(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, step := positiveID(r.FormValue("item_id")), int(positiveID(r.FormValue("step")))
	kind, ask := r.FormValue("kind"), r.FormValue("ask")
	thread := teachThread(r.FormValue("thread"))
	if _, err := s.teachLesson(w, r, c, id); err != nil {
		return err
	}
	reply, err := s.App.TeachAsk(r.Context(), c.user, id, kind, ask, followTurns(thread))
	msg, link, href, trouble := teachTrouble(c, err, "answer this")
	if err != nil && !trouble {
		return err
	}
	if wantsJSON(r) {
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "link": link, "href": href})
			return nil
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "ask": reply.Ask, "reply": reply.Reply})
		return nil
	}
	t, terr := s.App.Teach(r.Context(), c.user, id)
	if terr != nil {
		return terr
	}
	if step >= len(t.Steps) {
		return store.ErrNotFound
	}
	if err == nil {
		thread = append(thread, reply)
	}
	// Without script the idea is shown with the thread under it.
	v := teachAnswered(teachQuestion(c.sess.CSRF, t, step, false), t, nil, "", thread)
	if err != nil {
		v.AskError, v.AskDraft, v.ErrorLink, v.ErrorHref = msg, ask, link, href
	}
	return s.teachPage(w, r, c, v)
}

// studyTeachPlate draws the lesson's plate when a generator is configured.
// The image is stored with the card and served from Scry's own origin.
func (s *Server) studyTeachPlate(w http.ResponseWriter, r *http.Request, c *rc) error {
	id := positiveID(r.FormValue("item_id"))
	if _, err := s.teachLesson(w, r, c, id); err != nil {
		return err
	}
	aid, err := s.App.TeachPlate(r.Context(), c.user, id)
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, app.ErrNotTeachable):
		return store.ErrNotFound
	case err != nil:
		// Budget cap, a pending job or a provider failure: the lesson
		// simply has no plate.
		if !errors.Is(err, store.ErrVisualBudget) && !errors.Is(err, store.ErrVisualPending) &&
			!errors.Is(err, app.ErrVisualUnavailable) && !errors.Is(err, store.ErrVisualFailed) {
			s.Log.WarnContext(r.Context(), "lesson plate", "err", err)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": false})
	default:
		view := visualView(aid)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "url": view.URL, "alt": view.AltText})
	}
	return nil
}

// teachFront decides what the waiting card's front offers ([LADDER-1]):
// every concept card has "Teach me"; a Queued Concept's card is not
// quizzed cold, so its answer field waits behind "quiz me". A diagnostic
// is the one place a Queued card is asked directly.
func (s *Server) teachFront(ctx context.Context, c *rc, data map[string]any, sess *store.StudySession) {
	it, ok := data["Item"].(store.Item)
	if !ok || it.Exact || data["Judged"] != nil {
		return
	}
	data["TeachCard"] = it.ID
	level, err := c.us.ConceptLevel(ctx, it.IdeaID)
	if err != nil {
		s.Log.WarnContext(ctx, "study: reading mastery level", "err", err)
		return
	}
	switch invite := s.App.TeachInvite(ctx, c.user, it); {
	case sess.Diagnostic():
		data["Diagnostic"] = true
	case level == 0 && !sess.Mode.IsPractice():
		data["ColdHold"] = true
	case invite == "new":
		data["TeachInvite"] = "New to you."
	case invite == "missed":
		data["TeachInvite"] = "You missed this last time."
	}
}
