package web

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

// learnView is the Learn stage as the Study template draws it: one
// tutor question at a time, or the micro-intuition with its plate, or the
// hand-off to recall. It never carries a reference answer before the
// learner has replied (app.LearnTurn keeps those unexported).
type learnView struct {
	ItemID       int64
	Phase        string
	Concept      string
	Topic        string
	Prompt       string
	What, Why    string
	Like         string
	Example      string
	Plate        *plateView
	PlatePending bool
	Diagram      *diagramView // a step diagram, drawn in the plate's place
	Level        int
	State        string
	Bars         []bool
	Question     *app.LearnTurn
	Step, Total  int
	Last         *app.LearnTurn
	LastMark     string
	LastIcon     string
	Chat         []app.LearnChat
	Told         bool
	Revealed     bool
	ReviewID     int64
	Knew         bool // the diagnostic was all right: straight to recall
	NewTopic     bool
}

type plateView struct {
	URL, Alt, Caption string
	Width, Height     int
}

func masteryBars(level int) []bool {
	bars := make([]bool, 5)
	for i := range bars {
		bars[i] = i < level
	}
	return bars
}

func (s *Server) learnView(ctx context.Context, c *rc, stage app.LearnStage, reviewID int64) learnView {
	v := learnView{ItemID: stage.Item.ID, Phase: stage.State.Phase, Concept: stage.Concept, Topic: stage.Topic,
		Prompt: stage.Item.Prompt, What: stage.Pack.What, Why: stage.Pack.Why, Like: stage.Pack.Like, Example: stage.Pack.Example,
		Level: stage.Mastery.Level, State: stage.Mastery.State, Bars: masteryBars(stage.Mastery.Level),
		Question: stage.Question, Step: stage.State.Step + 1, Total: stage.Total, Last: stage.Last,
		Chat: stage.State.Chat, Told: stage.State.Told, Revealed: stage.State.Revealed, ReviewID: reviewID, NewTopic: stage.NewTopic}
	if v.Topic == v.Concept {
		v.Topic = ""
	}
	if v.Last != nil {
		switch {
		case v.Last.Skipped:
			v.LastMark, v.LastIcon = "Revealed", "book"
		case v.Last.Verdict == srs.Right:
			v.LastMark, v.LastIcon = "Right", "verdict-right"
		case v.Last.Verdict == srs.Close:
			v.LastMark, v.LastIcon = "Partly", "verdict-close"
		default:
			v.LastMark, v.LastIcon = "Not yet", "verdict-missed"
		}
	}
	if v.Phase == app.PhaseDone {
		v.Knew = !v.Told && len(stage.State.Turns) > 0 && !v.Revealed
		for _, t := range stage.State.Turns {
			if t.Phase != app.PhaseDiagnose || t.Verdict != srs.Right {
				v.Knew = false
			}
		}
	}
	if v.Phase != app.PhaseTeach {
		return v // do not send or generate a plate before Teach
	}
	// The plate ([DIAGRAM-STUDY-1], [LEARN-3]): the concept's animated step
	// diagram (its own, then a curated one) wins over a static image; else
	// the card's own supplemental aid, else a curated plate, else (live
	// image generation configured) one drawn on request.
	if d, source := s.App.ConceptDiagram(ctx, c.us, stage.Item.IdeaID); d != nil {
		v.Diagram = newDiagramView(d, source)
	} else if aids := s.cardVisuals(ctx, c.us, stage.Item.ID, true); aids.Supplemental.ID != 0 {
		view := visualView(aids.Supplemental)
		v.Plate = &plateView{URL: view.URL, Alt: view.AltText, Width: 1024, Height: 1024}
	} else if f := stage.Plate; f != nil {
		v.Plate = curatedPlate(f)
	} else if d := s.App.LearnDiagram(ctx, c.user, stage.Item); d != nil {
		v.Diagram = newDiagramView(d, app.DiagramFromLearn)
	} else if s.App.ImageGenerator != nil {
		v.PlatePending = true
	}
	return v
}

func curatedPlate(f *studio.Figure) *plateView {
	return &plateView{URL: assetURL(f.Asset), Alt: f.Alt, Caption: f.Caption, Width: f.Width, Height: f.Height}
}

// applyLearn decides whether Study shows the Learn stage: for a Queued
// card (never cold-quizzed), for Teach me on a waiting card, or for a
// revealed card after Teach me.
func (s *Server) applyLearn(ctx context.Context, r *http.Request, c *rc, data map[string]any) error {
	asked := r.URL.Query().Get("learn") == "1" || strings.HasPrefix(r.URL.Path, "/study/learn/") || r.URL.Path == "/study/teach"
	item, ok := data["Item"].(store.Item)
	if !ok || item.Exact {
		return nil
	}
	var stage app.LearnStage
	var err error
	var reviewID int64
	if j, judged := data["Judged"].(judgedView); judged {
		if !asked || j.Kind == "exact" || !j.Reveal {
			return nil
		}
		reviewID = j.ReviewID
		stage, err = s.App.LearnStage(ctx, c.user, item.ID, true)
	} else {
		if !asked && !s.App.NeedsLearn(ctx, c.user, item) {
			return nil
		}
		stage, err = s.App.LearnStage(ctx, c.user, item.ID, false)
	}
	if err != nil {
		return err
	}
	data["Learn"] = s.learnView(ctx, c, stage, reviewID)
	data["Title"] = "Learn · " + stage.Concept
	return nil
}

func learnItem(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	return id
}

// A stale form must not create a Learn run on a different card or move a
// new session. Pending reveals are the same lesson over a saved review.
func (s *Server) isCurrentLesson(r *http.Request, c *rc) (bool, error) {
	ctx := r.Context()
	sess, err := c.us.ActiveSession(ctx)
	if err != nil || sess == nil {
		return false, err
	}
	if session, _ := strconv.ParseInt(r.FormValue("study_id"), 10, 64); session != 0 && session != sess.ID {
		return false, nil
	}
	if review, _ := strconv.ParseInt(r.FormValue("review_id"), 10, 64); review != 0 && review != sess.PendingReviewID {
		return false, nil
	}
	if sess.PendingReviewID != 0 {
		review, err := c.us.Review(ctx, sess.PendingReviewID)
		return err == nil && review.Reveal && review.ItemID == learnItem(r), err
	}
	cur := sess.Current()
	return cur != nil && cur.Item.ID == learnItem(r) && !cur.Item.Exact, nil
}

func staleLesson(w http.ResponseWriter, r *http.Request, err error) error {
	if err != nil {
		return err
	}
	return back(w, r, studyOn(""))
}

// learnBack re-renders the stage after a Learn action: the page's script
// swaps it in place; without script, the redirect lands on the stage.
func learnBack(w http.ResponseWriter, r *http.Request) error {
	return back(w, r, studyOn("learn=1"))
}

// studyTeach is Teach me on a waiting card. A never-reviewed card opens
// its Learn stage on the micro-intuition with no review recorded. A card with reviews is an
// honest Reveal first (the same model-judged blank answer as Reveal), so
// FSRS sees the lapse, and then opens the stage over its review.
func (s *Server) studyTeach(w http.ResponseWriter, r *http.Request, c *rc) error {
	id := learnItem(r)
	it, err := c.us.Item(r.Context(), id)
	if err != nil {
		return back(w, r, studyOn(""))
	}
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	if it.Sched.Reps == 0 || it.Exact {
		if it.Exact {
			return back(w, r, studyOn(""))
		}
		if _, err := s.App.LearnStage(r.Context(), c.user, id, true); err != nil {
			return err
		}
		return learnBack(w, r)
	}
	if _, err := s.App.Answer(r.Context(), c.user, id, "", "reveal"); err != nil && !errors.Is(err, app.ErrStale) {
		return s.studyAnswerFailed(w, r, c, err, "")
	}
	return learnBack(w, r)
}

func (s *Server) learnFailed(w http.ResponseWriter, r *http.Request, c *rc, err error) error {
	switch {
	case errors.Is(err, app.ErrLearnClosed), errors.Is(err, app.ErrStale):
		return learnBack(w, r)
	case errors.Is(err, store.ErrNotFound):
		return back(w, r, studyOn(""))
	case errors.Is(err, app.ErrJudgeUnavailable), errors.Is(err, app.ErrAllowance), errors.Is(err, app.ErrPlanEnded):
		return s.studyAnswerFailed(w, r, c, err, r.FormValue("answer"))
	}
	return err
}

// studyLearnAnswer judges one reply to the tutor's current question.
func (s *Server) studyLearnAnswer(w http.ResponseWriter, r *http.Request, c *rc) error {
	step, _ := strconv.Atoi(r.FormValue("step"))
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	_, err := s.App.LearnAnswer(r.Context(), c.user, learnItem(r), r.FormValue("phase"), step, r.FormValue("answer"), r.FormValue("skip") == "1")
	if err != nil {
		return s.learnFailed(w, r, c, err)
	}
	return learnBack(w, r)
}

// studyLearnMove is Show me, Check my understanding and Review the idea again.
func (s *Server) studyLearnMove(w http.ResponseWriter, r *http.Request, c *rc) error {
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	if _, err := s.App.LearnMove(r.Context(), c.user, learnItem(r), r.FormValue("to")); err != nil {
		return s.learnFailed(w, r, c, err)
	}
	return learnBack(w, r)
}

// studyLearnAsk is the optional inline follow-up chat.
func (s *Server) studyLearnAsk(w http.ResponseWriter, r *http.Request, c *rc) error {
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	ask := strings.TrimSpace(r.FormValue("ask"))
	if ask == "" {
		ask = strings.TrimSpace(r.FormValue("quick"))
	}
	if _, err := s.App.LearnAsk(r.Context(), c.user, learnItem(r), ask); err != nil {
		return s.learnFailed(w, r, c, err)
	}
	return learnBack(w, r)
}

// studyLearnDone hands the card back to spaced recall. A card opened by
// Teach me after a reveal moves on like Next card (its lapse is already
// scheduled); a Queued card is asked from memory next.
func (s *Server) studyLearnDone(w http.ResponseWriter, r *http.Request, c *rc) error {
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	id := learnItem(r)
	if err := s.App.LearnFinish(r.Context(), c.user, id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return back(w, r, studyOn(""))
		}
		return err
	}
	if review, _ := strconv.ParseInt(r.FormValue("review_id"), 10, 64); review != 0 {
		session, _ := strconv.ParseInt(r.FormValue("study_id"), 10, 64)
		from := store.SessionObserved{SessionID: session, PendingReviewID: review}
		if err := s.App.NextFrom(r.Context(), c.user, false, from); err != nil {
			return err
		}
	}
	return s.afterStudy(w, r, c)
}

// studyLearnPlate draws a supplemental plate for a card with none, on the
// configured image model (Nano Banana 3) under the D-187 budget cap, and
// answers with its same-origin URL. The result is stored and reused.
func (s *Server) studyLearnPlate(w http.ResponseWriter, r *http.Request, c *rc) error {
	id := learnItem(r)
	it, err := c.us.Item(r.Context(), id)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "That card isn't here."})
		return nil
	}
	if s.App.ImageGenerator == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Image generation is off."})
		return nil
	}
	if aids := s.cardVisuals(r.Context(), c.us, id, true); aids.Supplemental.ID != 0 {
		v := visualView(aids.Supplemental)
		writeJSON(w, http.StatusOK, map[string]string{"url": v.URL, "alt": v.AltText})
		return nil
	}
	in := app.VisualAidInput{Role: store.VisualSupplemental,
		Prompt: "A calm, minimal conceptual diagram on warm off-white paper with charcoal linework and one cobalt-blue accent, no clutter, short correctly spelled labels only. " +
			"Teach this idea visually. Question: " + it.Prompt + " Answer: " + it.Answer,
		AltText: "Diagram of " + it.IdeaTitle + ": " + it.Answer}
	if len(in.AltText) > 480 {
		in.AltText = in.AltText[:480]
	}
	aids, err := s.App.GenerateVisualAid(r.Context(), c.user, id, in)
	switch {
	case errors.Is(err, store.ErrVisualPending):
		w.Header().Set("Retry-After", "3")
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Still drawing."})
	case err != nil:
		s.Log.WarnContext(r.Context(), "learn plate unavailable", "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Couldn't draw a diagram just now."})
	default:
		v := visualView(aids.Supplemental)
		writeJSON(w, http.StatusOK, map[string]string{"url": v.URL, "alt": v.AltText})
	}
	return nil
}
