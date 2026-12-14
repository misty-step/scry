package web

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"scry/internal/app"
	"scry/internal/store"
)

// studyPause keeps the ordinary answer field intact while the learner asks
// a different question. No submission, judgment, or new session is needed.
func (s *Server) studyPause(w http.ResponseWriter, r *http.Request, c *rc) error {
	ctx := r.Context()
	session, item := positiveID(r.PostFormValue("study_id")), positiveID(r.PostFormValue("item_id"))
	sess, err := c.us.ActiveSession(ctx)
	if err != nil {
		return err
	}
	if sess == nil || sess.ID != session || sess.Phase() != store.PhaseAsking {
		return back(w, r, studyOn(""))
	}
	cur := sess.Current()
	if cur == nil || cur.Item.ID != item || cur.HelpDraft != nil || s.App.NeedsLearn(ctx, c.user, cur.Item) {
		return back(w, r, studyOn(""))
	}
	// Preserve the learner's spacing, even on an unfinished line. Browsers
	// use CRLF for a native form post and LF in the textarea itself.
	draft := strings.ReplaceAll(r.PostFormValue("answer"), "\r\n", "\n")
	if utf8.RuneCountInString(draft) > app.MaxAnswerLen {
		draft = string([]rune(draft)[:app.MaxAnswerLen])
	}
	err = c.us.SaveWaitingDraft(ctx, session, item, sess.Mode.IsPractice(), draft, s.App.Now())
	if errors.Is(err, store.ErrIllegalTransition) || errors.Is(err, store.ErrNotFound) {
		return back(w, r, studyOn(""))
	}
	if err != nil {
		return err
	}
	return back(w, r, "/learn")
}
