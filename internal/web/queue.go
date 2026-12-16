package web

import (
	"net/http"
	"strconv"
	"unicode/utf8"

	"scry/internal/app"
)

// Saving is local and requires neither generation nor an unused allowance.
func (s *Server) queueQuestion(w http.ResponseWriter, r *http.Request, c *rc) error {
	raw := r.PostFormValue("q")
	q := app.NormalizeLearn(raw)
	msg := ""
	switch {
	case q == "":
		msg = "What would you like to learn later?"
	case utf8.RuneCountInString(q) > 1000:
		msg = "Save a question of up to 1,000 characters, or start a lesson for longer notes."
	}
	if msg != "" {
		return s.render(w, r, c, http.StatusUnprocessableEntity, "learn.html", map[string]any{"Title": "Create", "Nav": "learn", "Q": raw, "Error": msg, "Examples": learnExamples})
	}
	resume, err := c.us.HasActiveSession(r.Context())
	if err != nil {
		return err
	}
	title := app.QuestionTitle(q)
	id, err := c.us.QueueQuestion(r.Context(), title, q, s.App.Now())
	if err != nil {
		return err
	}
	if resume {
		return back(w, r, "/study?on=1&note=queued")
	}
	return back(w, r, "/library/ideas/"+strconv.FormatInt(id, 10)+"?ok=queued")
}
