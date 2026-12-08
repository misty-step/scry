package web

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"scry/internal/app"
	"scry/internal/store"
)

const visualImagesPath = "/api/v1/visual-aids/"

type visualAidView struct {
	ID      int64  `json:"id"`
	Role    string `json:"role"`
	URL     string `json:"url"`
	AltText string `json:"alt_text"`
}

func visualView(aid store.VisualAid) visualAidView {
	return visualAidView{aid.ID, aid.Role, visualImagesPath + strconv.FormatInt(aid.ID, 10) + "/image", aid.AltText}
}

func (s *Server) visualImage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	a := s.agentIdentity(w, r)
	if a == nil {
		return
	}
	id, err := pathID(r)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	png, err := a.us.VisualAidImage(r.Context(), id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		http.NotFound(w, r)
	case err != nil:
		s.Log.ErrorContext(r.Context(), "read visual image", "err", err)
		http.Error(w, "Couldn't load the image.", http.StatusInternalServerError)
	default:
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Length", strconv.Itoa(len(png)))
		if r.Method != http.MethodHead {
			_, _ = w.Write(png)
		}
	}
}

var visualAidInputSchema = schema(object{
	"role":            enum(store.VisualSupplemental, store.VisualQuizFront),
	"prompt":          object{"type": "string", "maxLength": 4000, "description": "Describe one visual. For a quiz, describe the unlabeled prompt."},
	"alt_text":        object{"type": "string", "maxLength": 500, "description": "Describe visible cues without naming the answer on a quiz front."},
	"size":            enum("1K"),
	"edit_source":     object{"type": "integer", "minimum": 1, "description": "Image ID from your library in the same role to revise."},
	"layers":          object{"type": "array", "items": idSchema, "maxItems": 3, "description": "Ordered reference image IDs from your library in the same role."},
	"reveal_prompt":   object{"type": "string", "maxLength": 4000, "description": "Required for quiz_front. Specify which labels to add to the generated front."},
	"reveal_alt_text": object{"type": "string", "maxLength": 500, "description": "Required for quiz_front. Describe the labels on the annotated image."},
}, "prompt", "alt_text")

func (s *Server) agentGenerateVisualAid(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in app.VisualAidInput
	if !apiDecode(w, r, &in, `{"role":"supplemental","prompt":"…","alt_text":"…"}`) {
		return nil
	}
	if in.Role == store.VisualQuizFront {
		it, err := a.us.Item(r.Context(), id)
		if err != nil {
			return err
		}
		if quotesAnswer(in.AltText, it.Answer) {
			return &app.FieldError{Field: "alt_text", Msg: "Describe the visible cues without naming the answer."}
		}
	}
	aids, err := s.App.GenerateVisualAid(r.Context(), a.user, id, in)
	switch {
	case errors.Is(err, store.ErrVisualBudget):
		apiError(w, http.StatusPaymentRequired, "The image generation budget cap has been reached.")
	case errors.Is(err, store.ErrVisualPending):
		w.Header().Set("Retry-After", "3")
		apiError(w, http.StatusConflict, "This image request is still pending.")
	case errors.Is(err, app.ErrVisualUnavailable), errors.Is(err, store.ErrVisualFailed):
		apiError(w, http.StatusServiceUnavailable, "Couldn't generate this image.")
	case err != nil:
		return err
	default:
		aid := aids.Supplemental
		if aids.Front.ID != 0 {
			aid = aids.Front
		}
		writeJSON(w, http.StatusCreated, object{"visual_aids": []visualAidView{visualView(aid)}})
	}
	return nil
}

func (s *Server) cardVisuals(ctx context.Context, us *store.UserStore, card int64, reveal bool) store.VisualSet {
	aids, err := us.VisualAids(ctx, card, reveal)
	if err != nil {
		s.Log.ErrorContext(ctx, "read card visuals", "card", card, "err", err)
	}
	return aids
}

func quizPrompt(it store.Item) string {
	switch {
	case !quotesAnswer(it.Prompt, it.Answer):
		return it.Prompt
	case !quotesAnswer("What does the image show?", it.Answer):
		return "What does the image show?"
	default:
		return "…"
	}
}

func quizFront(aid store.VisualAid, answer string) visualAidView {
	view := visualView(aid)
	// An edit to the canonical answer can make a previously safe description
	// unsafe. Keep the image accessible without echoing the new answer.
	if quotesAnswer(view.AltText, answer) {
		view.AltText = "Unlabeled visual for recall"
		if quotesAnswer(view.AltText, answer) {
			view.AltText = "Diagram"
		}
		if quotesAnswer(view.AltText, answer) {
			view.AltText = "Image"
		}
	}
	return view
}

func addReviewVisuals(body map[string]any, aids store.VisualSet) {
	var views []visualAidView
	for _, aid := range []store.VisualAid{aids.Reveal, aids.Supplemental} {
		if aid.ID != 0 {
			views = append(views, visualView(aid))
		}
	}
	if len(views) > 0 {
		body["visual_aids"] = views
	}
}
