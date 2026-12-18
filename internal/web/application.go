package web

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

const tryPath = "/study/try"

// Offer one uncued invitation. The first question and any prior choices
// stay out of the return path until the learner has answered.
func (s *Server) applicationLink(ctx context.Context, c *rc) string {
	runs, err := c.us.Applications(ctx)
	if err != nil {
		return ""
	}
	for _, e := range app.Experiments {
		if runs[e.Version].Ready(s.App.Now()) {
			return tryPath + "/" + e.Version
		}
	}
	return ""
}

type experimentLink struct{ Version, Goal, Art, State string }

func (s *Server) tryIdea(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx, now := r.Context(), s.App.Now()
	version := r.PathValue("id")
	runs, err := c.us.Applications(ctx)
	if err != nil {
		return err
	}
	data := map[string]any{"Title": "Try an idea", "Nav": "study", "Return": tryPath, "ReturnLabel": "Other ideas"}
	if version == "" {
		var list []experimentLink
		for _, e := range app.Experiments {
			run := runs[e.Version]
			state := "Try it"
			switch {
			case !run.Answered.IsZero():
				state = "See your answer"
			case run.Ready(now):
				state = "New situation ready"
			case !run.Taught.IsZero():
				state = "Returns " + run.Taught.Add(store.ApplicationDelay).In(c.user.Location()).Format("Mon, Jan 2")
			case !run.Started.IsZero():
				state = "Continue"
			}
			list = append(list, experimentLink{e.Version, e.Goal, e.Art, state})
		}
		data["Ideas"], data["Return"], data["ReturnLabel"] = list, "/library", "Topics"
		return s.render(w, r, c, 200, "try.html", data)
	}
	e, err := app.ExperimentByVersion(version)
	if err != nil {
		return err
	}
	run := runs[version]
	if r.URL.Query().Get("from") == "review" {
		data["Return"], data["ReturnLabel"] = "/study?on=1", "Back to review"
	}
	status := http.StatusOK
	if r.Method == http.MethodPost {
		switch r.PostFormValue("action") {
		case "start":
			err = c.us.StartApplication(ctx, version, r.PostFormValue("compare") == "1", now)
		case "teach":
			err = c.us.TeachApplication(ctx, version, r.PostFormValue("choice"), now)
		case "done":
			if err = c.us.LeaveLesson(ctx, version, now); err != nil {
				return err
			}
			if r.URL.Query().Get("from") == "review" {
				return back(w, r, studyOn(""))
			}
			return back(w, r, "/library")
		case "open":
			err = c.us.OpenApplication(ctx, version, now)
		case "answer":
			data["Draft"] = r.PostFormValue("answer")
			data["Assisted"] = r.PostFormValue("assisted") == "1"
			data["Repeated"] = r.PostFormValue("repeated") == "1"
			if !run.Ready(now) || run.Opened.IsZero() {
				return back(w, r, r.URL.RequestURI())
			}
			err = s.App.SubmitApplication(ctx, c.user, version, r.PostFormValue("answer"), data["Assisted"] == true, data["Repeated"] == true)
		default:
			return store.ErrNotFound
		}
		if err == nil || (errors.Is(err, store.ErrNotFound) && (!run.Answered.IsZero() || r.PostFormValue("action") == "teach" && !run.Taught.IsZero())) {
			return back(w, r, r.URL.RequestURI())
		}
		var msg string
		if status, msg = checkFailure(err); status == 0 {
			return err
		}
		data["Message"] = msg
	}
	if (run.Ready(now) && !run.Opened.IsZero()) || !run.Answered.IsZero() {
		data["Situation"] = e.Situation
		check := app.LessonCheck{ID: version, Question: e.Task}
		if !run.Answered.IsZero() {
			check.Result = &app.CheckFeedback{Verdict: srs.Verdict(run.Verdict), Reason: run.Reason, Reference: e.Reference}
			data["Draft"], data["Connection"] = run.Answer, e.Connection
		}
		data["Application"], data["Check"] = true, check
		return s.render(w, r, c, status, "lesson-check.html", data)
	}
	data["Run"] = run
	switch {
	case run.Ready(now):
		data["Ready"] = true
	case !run.Taught.IsZero():
		data["Due"] = run.Taught.Add(store.ApplicationDelay).In(c.user.Location()).Format("Monday, Jan 2 at 3:04 pm MST")
		data["Insight"], data["Explanation"] = e.Insight, e.Explanation
		switch run.Prediction {
		case "a":
			data["Picked"] = e.A
		case "b":
			data["Picked"] = e.B
		}
	case run.Started.IsZero():
		data["Goal"], data["Art"] = e.Goal, e.Art
	default:
		data["Scene"], data["Prompt"], data["A"], data["B"] = e.Scene, e.Prompt, e.A, e.B
	}
	return s.render(w, r, c, status, "try.html", data)
}

func (s *Server) keepQuestion(w http.ResponseWriter, r *http.Request, c *rc) error {
	ctx := r.Context()
	if ok, err := s.isCurrentLesson(r, c); err != nil || !ok {
		return staleLesson(w, r, err)
	}
	review := positiveID(r.PostFormValue("review_id"))
	question := strings.TrimSpace(r.PostFormValue("ask"))
	if review == 0 || question == "" || utf8.RuneCountInString(question) > 300 {
		http.Error(w, "Write a short question first.", http.StatusUnprocessableEntity)
		return nil
	}
	if err := c.us.KeepQuestion(ctx, review, question, s.App.Now()); err != nil {
		return err
	}
	if r.Header.Get("Accept") == "application/json" {
		writeJSON(w, http.StatusOK, object{"saved": true})
		return nil
	}
	return back(w, r, "/study?on=1&kept=1#explanation")
}

func (s *Server) keptQuestions(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodPost {
		err := c.us.PutAwayQuestion(r.Context(), positiveID(r.PostFormValue("id")))
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return err
		}
		return back(w, r, "/library/questions")
	}
	before := positiveID(r.URL.Query().Get("before"))
	kept, err := c.us.OlderQuestions(r.Context(), before, 26)
	if err != nil {
		return err
	}
	data := map[string]any{"Title": "Saved questions", "Nav": "library", "Older": before != 0}
	if len(kept) > 25 {
		kept = kept[:25]
		data["Before"] = kept[24].ID
	}
	data["Kept"] = kept
	return s.render(w, r, c, http.StatusOK, "questions.html", data)
}
