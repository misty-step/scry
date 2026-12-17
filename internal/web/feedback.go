package web

import (
	"bytes"
	"errors"
	"image/png"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"scry/internal/app"
	"scry/internal/store"
)

var feedbackPath = regexp.MustCompile(`^/(?:[a-zA-Z0-9_/-]*)$`)

var feedbackPNG = object{"type": "string", "contentEncoding": "base64", "contentMediaType": "image/png",
	"description": "Optional viewport capture, at most 512 KiB decoded, 1440×1440 maximum."}

var feedbackBody = schema(object{
	"note":           object{"type": "string", "maxLength": 2000},
	"path":           object{"type": "string", "maxLength": 240, "description": "Scry pathname only, no query or fragment."},
	"card_ref":       object{"type": "string", "pattern": "^scry#[1-9][0-9]*$"},
	"screenshot_png": feedbackPNG,
}, "note", "path")

var feedbackListResponse = schema(object{
	"feedback": array(schema(object{
		"id": idSchema, "note": stringSchema, "path": stringSchema, "card_ref": stringSchema,
		"screenshot_png": feedbackPNG, "created_at": object{"type": "string", "format": "date-time"},
	}, "id", "note", "path", "created_at")),
	"next_before": idSchema,
}, "feedback")

func (s *Server) apiFeedbackAdd(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	err := s.saveFeedback(w, r, a.us, false)
	if errors.Is(err, store.ErrNotFound) {
		apiError(w, http.StatusNotFound, "That card isn't in your library.")
		return nil
	}
	return err
}

func (s *Server) saveFeedback(w http.ResponseWriter, r *http.Request, us *store.UserStore, browser bool) error {
	var in struct {
		Split *struct {
			Revision   string `json:"revision"`
			Ceiling    int64  `json:"ceiling"`
			Generation int64  `json:"generation"`
		} `json:"split"`
		Note       string `json:"note"`
		Path       string `json:"path"`
		CardRef    string `json:"card_ref"`
		Screenshot []byte `json:"screenshot_png"`
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil || decodeJSON(raw, &in) != nil {
		apiError(w, http.StatusBadRequest, "Send one bounded feedback JSON object.")
		return nil
	}
	invalid := func(field, msg string) error {
		return &app.FieldError{Field: field, Msg: msg}
	}
	in.Note = strings.TrimSpace(in.Note)
	if in.Note == "" || utf8.RuneCountInString(in.Note) > 2000 {
		return invalid("note", "Write a note of 1 to 2,000 characters.")
	}
	if len(in.Path) > 240 || strings.HasPrefix(in.Path, "//") || !feedbackPath.MatchString(in.Path) {
		return invalid("path", "Send the Scry page path only.")
	}
	var request *store.SplitRequest
	if in.Split != nil && (!browser || in.CardRef == "" || in.Path != "/study" || len(in.Screenshot) > 0 || strings.SplitN(in.Note, "\n", 2)[0] != store.QuestionFlagPrefix+"Asks more than one thing") {
		return invalid("split", "Request a split from the question sheet.")
	}
	if in.CardRef != "" {
		id, err := strconv.ParseInt(strings.TrimPrefix(in.CardRef, "scry#"), 10, 64)
		if err != nil || id < 1 || in.CardRef != "scry#"+strconv.FormatInt(id, 10) {
			return invalid("card_ref", "Use a card reference like scry#123.")
		}
		if in.Split != nil && in.Split.Ceiling == s.App.SplitBudget() {
			request = &store.SplitRequest{ItemID: id, Revision: in.Split.Revision, Ceiling: in.Split.Ceiling, Generation: in.Split.Generation}
		}
		if _, err := us.Item(r.Context(), id); err != nil {
			return err
		}
	}
	if len(in.Screenshot) > 0 {
		if len(in.Screenshot) > store.MaxFeedbackImage {
			return invalid("screenshot_png", "Attach a PNG no larger than 512 KiB.")
		}
		conf, err := png.DecodeConfig(bytes.NewReader(in.Screenshot))
		if err != nil || conf.Width > 1440 || conf.Height > 1440 {
			return invalid("screenshot_png", "Attach a PNG no larger than 512 KiB and 1440×1440.")
		}
		if _, err := png.Decode(bytes.NewReader(in.Screenshot)); err != nil {
			return invalid("screenshot_png", "That PNG could not be read.")
		}
	}
	queue := s.App.FeedbackEventsEnabled()
	f, err := us.AddFeedback(r.Context(), store.Feedback{Split: request, Note: in.Note, Path: in.Path, CardRef: in.CardRef, Screenshot: in.Screenshot}, s.App.Now(), queue)
	if err != nil {
		return err
	}
	// The same bytes writeJSON sends, with an explicit length so that the
	// flush below puts the whole, ordinary (non-chunked) answer on the wire.
	body := []byte(`{"id":` + strconv.FormatInt(f.ID, 10) + "}\n")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if f.Checking {
		w.Header().Set("X-Scry-Repair", "queued")
	}
	w.WriteHeader(http.StatusCreated)
	_, _ = w.Write(body)
	if queue {
		// [FB-1]: the learner has their answer first; only then is the
		// background delivery loop woken, and nothing it does can change it.
		_ = http.NewResponseController(w).Flush()
		s.App.KickFeedbackEvents()
	}
	return nil
}

func (s *Server) browserFeedback(w http.ResponseWriter, r *http.Request, c *rc) error {
	err := s.saveFeedback(w, r, c.us, true)
	var field *app.FieldError
	if errors.As(err, &field) {
		apiError(w, http.StatusUnprocessableEntity, field.Msg)
		return nil
	}
	if errors.Is(err, store.ErrNotFound) {
		apiError(w, http.StatusUnprocessableEntity, "The card is no longer available. Reopen feedback from the current page.")
		return nil
	}
	return err
}

func (s *Server) apiFeedbackList(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var before int64
	if value := r.URL.Query().Get("before"); value != "" {
		var err error
		before, err = strconv.ParseInt(value, 10, 64)
		if err != nil || before <= 0 {
			apiError(w, http.StatusBadRequest, "before must be a positive feedback ID.")
			return nil
		}
	}
	const page = 5
	items, err := a.us.Feedback(r.Context(), before, page+1)
	if err != nil {
		return err
	}
	out := struct {
		Feedback []store.Feedback `json:"feedback"`
		Next     int64            `json:"next_before,omitempty"`
	}{Feedback: items}
	if len(items) > page {
		out.Feedback, out.Next = items[:page], items[page-1].ID
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
	return nil
}
