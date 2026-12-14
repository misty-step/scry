package web

import (
	"errors"
	"net/http"
	"strconv"

	"scry/internal/app"
	"scry/internal/store"
)

// Reserve no work and expose no solution on a read. Local "extend" and
// "retry" suggestions repeat the original prompt until a learner requests
// another version. Don't interrupt a session break with the same question.
func nextExercise(plan store.PracticePlan, selected string) *store.Proposal {
	if p := plan.Planned; p != nil && p.Exercise() && (selected == "" || selected == p.ID) {
		return p
	}
	for i := range plan.Suggestions {
		p := &plan.Suggestions[i]
		if !p.Exercise() {
			continue
		}
		if selected != "" {
			if p.ID == selected {
				return p
			}
			continue
		}
		// A fresh library prerequisite needs its own introduction. In
		// particular it must not bypass a full working set or daily cap.
		if p.From != "Library" || p.Kind == "foundation" && p.Card.Attempts > 0 {
			return p
		}
	}
	return nil
}

func showExercise(data map[string]any, p *store.Proposal, revision int64) {
	data["Exercise"], data["Revision"] = p, revision
	subject := cardSpoilerSafeHeader(store.IdeaPlace{Topic: p.Card.Topic}, store.Item{Answer: p.Answer}, []store.Item{{ID: p.Card.ID, Answer: p.Card.Reference}})
	if subject != "Current set" {
		data["Subject"] = subject
	}
}

func (s *Server) practice(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	plan, err := c.us.PracticeChoices(r.Context(), s.App.Now())
	if err != nil {
		return err
	}
	pick := r.URL.Query().Get("pick")
	p := nextExercise(plan, pick)
	if p == nil {
		// Old bookmarks for a proposed library edit still reach its preview.
		if proposalID(pick) {
			return back(w, r, "/settings/practice?pick="+pick)
		}
		return back(w, r, "/study")
	}
	data := map[string]any{"Nav": "study", "Title": "Practice"}
	showExercise(data, p, plan.Goal.Revision)
	return s.render(w, r, c, http.StatusOK, "done.html", data)
}

// Teach me is an explicit reveal. Keep any half-written answer on the
// page, and use existing material without generating a lesson or a grade.
func (s *Server) teachPractice(w http.ResponseWriter, r *http.Request, c *rc) error {
	return s.practiceForm(w, r, c, true)
}

func (s *Server) answerPractice(w http.ResponseWriter, r *http.Request, c *rc) error {
	return s.practiceForm(w, r, c, false)
}

func (s *Server) practiceForm(w http.ResponseWriter, r *http.Request, c *rc, teach bool) error {
	w.Header().Set("Cache-Control", "private, no-store")
	id := r.PathValue("proposal")
	revision, err := strconv.ParseInt(r.PostFormValue("revision"), 10, 64)
	if err != nil || revision < 0 || !proposalID(id) {
		return store.ErrNotFound
	}
	draft := r.PostFormValue("answer")
	session := positiveID(r.PostFormValue("session"))
	data := map[string]any{"Nav": "study", "Title": "Practice", "Draft": draft, "CompletedSession": session}
	status := http.StatusOK
	if !teach {
		_, err = s.App.AnswerPractice(r.Context(), c.user, id, revision, draft, "Learner")
		if err == nil {
			path := "/plan/" + id + "/result"
			if session != 0 {
				path += "?session=" + strconv.FormatInt(session, 10)
			}
			return back(w, r, path)
		}
		if !errors.Is(err, store.ErrPlanChanged) && !errors.Is(err, store.ErrNotFound) && !errors.Is(err, app.ErrCheckExpired) {
			var message string
			status, message = checkFailure(err)
			if status == 0 {
				return err
			}
			data["Message"] = message
		}
	}
	p, lookupErr := c.us.PracticeExercise(r.Context(), id, revision, s.App.Now())
	if lookupErr != nil && !errors.Is(lookupErr, store.ErrPlanChanged) && !errors.Is(lookupErr, store.ErrNotFound) {
		return lookupErr
	}
	if lookupErr != nil || errors.Is(err, app.ErrCheckExpired) || errors.Is(err, store.ErrPlanChanged) || errors.Is(err, store.ErrNotFound) {
		data["Expired"] = true
		return s.render(w, r, c, http.StatusConflict, "done.html", data)
	}
	showExercise(data, &p, revision)
	if teach {
		lesson := p.Lesson
		if lesson == "" {
			lesson = p.Card.Reference
		}
		data["Teaching"] = lesson
	}
	return s.render(w, r, c, status, "done.html", data)
}

func (s *Server) practiceResult(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	result, err := c.us.PracticeResult(r.Context(), r.PathValue("proposal"))
	if err != nil {
		return err
	}
	return s.render(w, r, c, http.StatusOK, "done.html", map[string]any{
		"Nav": "study", "Title": "Practice", "Result": result, "CompletedSession": positiveID(r.URL.Query().Get("session")),
	})
}
