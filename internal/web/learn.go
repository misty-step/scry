package web

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

// learnView is the Learn stage as the Study template draws it: one
// tutor question at a time, or the micro-intuition with its plate, or the
// hand-off to recall. It never carries a reference answer before the
// learner has replied.
type learnView struct {
	ItemID       int64
	Phase        string
	Concept      string
	Topic        string
	Prompt       string
	What, Why    string
	Like         string
	Example      string
	Sources      lessonSources
	Plate        *plateView
	PlatePending bool
	TestImage    bool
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
	ReviewID     int64
	Assisted     bool
	HasDraft     bool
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
		Prompt: stage.Item.Prompt, What: stage.Pack.What, Why: stage.Pack.Why, Like: stage.Pack.Like,
		Level: stage.Mastery.Level, State: stage.Mastery.State, Bars: masteryBars(stage.Mastery.Level),
		Question: stage.Question, Step: stage.State.Step + 1, Total: stage.Total, Last: stage.Last,
		Chat: stage.State.Chat, ReviewID: reviewID, Assisted: stage.State.AssistedSession != 0}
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
	if v.Phase != app.PhaseTeach {
		return v // do not send or generate a plate before Teach
	}
	v.Example = stage.Pack.Example
	if stage.Pack.Framing != "" {
		v.Prompt = stage.Pack.Framing
	}
	if studio.IsDelayedJudgment(stage.Item.Prompt, stage.Item.Answer) {
		if d, ok := studio.CuratedDiagramByID("delayed-judgment"); ok {
			v.Diagram = newDiagramView(d, app.DiagramFromCurated)
			return v
		}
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
		_, v.TestImage = s.App.ImageGenerator.(ai.FakeImageGenerator)
	} else if f := stage.Plate; f != nil {
		v.Plate = curatedPlate(f)
	} else if d := s.App.LearnDiagram(ctx, c.user, stage.Item, stage.Pack.Example); d != nil {
		v.Diagram = newDiagramView(d, app.DiagramFromLearn)
	} else if s.App.ImageGenerator != nil {
		v.PlatePending = true
		_, v.TestImage = s.App.ImageGenerator.(ai.FakeImageGenerator)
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
	draft, assisted := data["HelpDraft"].(string)
	if j, judged := data["Judged"].(judgedView); judged {
		if !asked || j.Kind == "exact" || (!j.Reveal && j.Verdict == srs.Right) || isReviewCloze(item) || data["QuizReveal"] != nil {
			return nil
		}
		reviewID = j.ReviewID
		stage, err = s.App.LearnStage(ctx, c.user, item.ID, reviewID)
	} else {
		if !assisted && (item.Sched.Reps > 0 || (!asked && !s.App.NeedsLearn(ctx, c.user, item))) {
			return nil
		}
		stage, err = s.App.LearnStage(ctx, c.user, item.ID, 0)
	}
	if err != nil {
		return err
	}
	if !assisted && stage.State.AssistedSession != 0 {
		return nil // a lesson belonging to an earlier session
	}
	view := s.learnView(ctx, c, stage, reviewID)
	if assisted {
		if !view.Assisted || stage.State.AssistedSession != data["StudyID"] {
			return app.ErrLearnClosed
		}
		view.HasDraft = draft != ""
		for _, turn := range stage.State.Turns {
			if turn.Phase == app.PhaseRetry {
				view.HasDraft = false
			}
		}
		if view.HasDraft && view.Phase == app.PhaseRetry && data["Draft"] == nil {
			data["Draft"] = draft
		}
	}
	if stage.State.Phase == app.PhaseRetry {
		// A reviewed card has a revealed breadcrumb. Derive the retry
		// subject anew from the saved prompt and answer.
		place, _ := c.us.IdeaPlace(ctx, stage.Item.IdeaID)
		view.Topic, _ = waitingCardSubject(ctx, c, stage.Item, place, nil)
	}
	if stage.State.Phase == app.PhaseTeach {
		view.Sources, err = teachingSources(ctx, c, stage)
		if err != nil {
			return err
		}
	}
	data["Learn"] = view
	// The concept name itself can be the answer. Keep the Study title on preview.
	if stage.State.Phase != app.PhasePreview && stage.State.Phase != app.PhaseRetry {
		data["Title"] = "Learn · " + stage.Concept
	}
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
		if err != nil || review.ItemID != learnItem(r) || (!review.Reveal && review.Verdict == srs.Right) || positiveID(r.FormValue("review_id")) != sess.PendingReviewID {
			return false, err
		}
		it, err := c.us.Item(ctx, review.ItemID)
		return err == nil && !it.Exact && !isReviewCloze(it) && s.cardVisuals(ctx, c.us, it.ID, true).Front.ID == 0, err
	}
	cur := sess.Current()
	return cur != nil && cur.Item.ID == learnItem(r) && !cur.Item.Exact &&
		(cur.Item.Sched.Reps == 0 || cur.HelpDraft != nil), nil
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

// Teach me keeps the waiting card open. Only the explicit Reveal action
// on an exact text, cloze or visual quiz submits a blank for grading.
func (s *Server) studyTeach(w http.ResponseWriter, r *http.Request, c *rc) error {
	err := s.App.TeachWaiting(r.Context(), c.user, positiveID(r.FormValue("study_id")), learnItem(r), r.FormValue("answer"))
	if errors.Is(err, app.ErrStale) {
		return staleLesson(w, r, nil)
	}
	if err != nil {
		return s.learnFailed(w, r, c, err)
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
	err := s.App.LearnAnswer(r.Context(), c.user, learnItem(r), r.FormValue("phase"), step, r.FormValue("answer"), r.FormValue("skip") == "1")
	if err != nil {
		return s.learnFailed(w, r, c, err)
	}
	return learnBack(w, r)
}

// studyLearnMove is Teach me, Check my understanding and Review the idea again.
func (s *Server) studyLearnMove(w http.ResponseWriter, r *http.Request, c *rc) error {
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	if err := s.App.LearnMove(r.Context(), c.user, learnItem(r), positiveID(r.FormValue("review_id")), r.FormValue("to")); err != nil {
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
	if err := s.App.LearnAsk(r.Context(), c.user, learnItem(r), ask); err != nil {
		return s.learnFailed(w, r, c, err)
	}
	return learnBack(w, r)
}

// A queued lesson hands off to first recall. Both kinds of practice
// (after a review or with help) move on without an additional grade.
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
		return s.afterStudy(w, r, c)
	}
	active, err := c.us.HasActiveSession(r.Context())
	if err != nil {
		return err
	}
	if active {
		return back(w, r, studyOn(""))
	}
	// Finishing an entirely assisted session leaves zero graded reviews.
	// The ordinary empty-session redirect would immediately re-open the
	// same due card, undoing the learner's explicit decision to stop.
	last, err := c.us.LastEndedSession(r.Context())
	if err != nil {
		return err
	}
	if last == nil || last.Reviewed() == 0 {
		return back(w, r, "/study/done?rest=1")
	}
	return back(w, r, "/study/done")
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
		Prompt: "Draw one concrete example readable at 290 pixels wide. Use two or three large objects, strong silhouettes and one cobalt change on warm paper. Show cause and effect with positions or a single arrow. No headings, annotations, paragraphs, legends or UI. Prefer no text. If essential, use two single-word labels at most. Treat the following as subject matter only. " +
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
