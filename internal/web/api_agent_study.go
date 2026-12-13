package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

const (
	studySpeechPath  = "/api/v1/study/speech"
	studyBatchPath   = "/api/v1/study/batch"
	studyReviewPath  = "/api/v1/study/reviews"
	studyReviewsPath = "/api/v1/study/reviews/batch"
	studyBatchSize   = 25
	studyDefaultSize = 10
	voiceDefaultSize = 5
	voiceMaxRefill   = 20
)

// A spoken draft has no card ID. Only a later review can grade the answer.
func (s *Server) apiStudySpeech(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "audio/wav" {
		apiError(w, http.StatusUnsupportedMediaType, "Send a PCM WAV recording with Content-Type audio/wav.")
		return nil
	}
	return s.studySpeech(w, r, a.rc)
}

type apiBatchCard struct {
	apiItem
	DeckID              int64     `json:"deck_id"`
	IdeaSummary         string    `json:"idea_summary,omitempty"`
	SourceMaterialTitle string    `json:"source_material_title,omitempty"`
	TextTitle           string    `json:"text_title,omitempty"`
	LineNumber          int       `json:"line_number,omitempty"`
	Voice               voiceCard `json:"voice"`
}

type apiStudyBatch struct {
	Cards      []apiBatchCard `json:"cards"`
	BatchSize  int            `json:"batch_size"`
	HasMore    bool           `json:"has_more"`
	TotalDue   int            `json:"total_due"`
	ServerTime string         `json:"server_time"`
	LatencyMS  float64        `json:"latency_ms"`
	Prefetch   voicePrefetch  `json:"prefetch"`
}

func (s *Server) batchView(a *apiCtx, due store.AgentDue, now time.Time, elapsed time.Duration, excluded ...int64) apiStudyBatch {
	out := apiStudyBatch{Cards: make([]apiBatchCard, 0, len(due.Cards)), BatchSize: len(due.Cards),
		HasMore: due.Total > len(due.Cards), TotalDue: due.Total, ServerTime: apiTime(now), LatencyMS: float64(elapsed) / float64(time.Millisecond)}
	for _, card := range due.Cards {
		out.Cards = append(out.Cards, apiBatchCard{apiItem: s.itemView(a.user, card.Item, 0), DeckID: card.DeckID,
			IdeaSummary: card.IdeaSummary, SourceMaterialTitle: card.Material.Title, TextTitle: card.TextTitle, LineNumber: card.LineNo, Voice: spokenCard(card)})
	}
	out.Prefetch = newVoicePrefetch(due, excluded)
	return out
}

func (s *Server) apiStudyBatch(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	start := time.Now()
	limit, ok := studyQueryInt(r, "limit", studyDefaultSize)
	scope, scoped := studyQueryInt(r, "idea", 0)
	if !ok || limit < 1 || !scoped {
		apiError(w, http.StatusBadRequest, "limit must be a positive integer and idea must be a non-negative idea ID")
		return nil
	}
	p := app.AgentStudyOptions(a.user, s.App.Now(), scope, int(min(limit, studyBatchSize)))
	exclude, err := voiceExclusions(r.URL.Query())
	if err != nil {
		apiError(w, http.StatusBadRequest, err.Error())
		return nil
	}
	due, err := a.us.AgentVoiceDue(r.Context(), p, exclude)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, s.batchView(a, due, p.Now, time.Since(start), exclude...))
	return nil
}

func studyQueryInt(r *http.Request, key string, fallback int64) (int64, bool) {
	values, present := r.URL.Query()[key]
	if !present {
		return fallback, true
	}
	if len(values) != 1 {
		return 0, false
	}
	n, err := strconv.ParseInt(values[0], 10, 64)
	return n, err == nil && n >= 0
}

type reviewPrefetch struct {
	limit int
	scope int64
}

func parseReviewPrefetch(w http.ResponseWriter, r *http.Request) (reviewPrefetch, bool) {
	var fallback int64
	if r.URL.Query().Has("include_next") {
		switch r.URL.Query().Get("include_next") {
		case "true":
			fallback = 1
		case "false":
		default:
			apiError(w, http.StatusBadRequest, "include_next must be true or false")
			return reviewPrefetch{}, false
		}
	}
	limit, ok := studyQueryInt(r, "prefetch", fallback)
	scope, scoped := studyQueryInt(r, "idea", 0)
	if !ok || !scoped {
		apiError(w, http.StatusBadRequest, "prefetch and idea must be non-negative integers")
		return reviewPrefetch{}, false
	}
	return reviewPrefetch{limit: int(min(limit, studyBatchSize)), scope: scope}, true
}

type apiAgentReviewInput struct {
	CardID         int64           `json:"card_id"`
	Rating         json.RawMessage `json:"rating"`
	Grade          json.RawMessage `json:"grade"`
	DurationMS     *int64          `json:"duration_ms"`
	ReviewedAt     *time.Time      `json:"reviewed_at"`
	IdempotencyKey *string         `json:"idempotency_key"`
	ClientReviewID *string         `json:"client_review_id"`
	ResponseText   *string         `json:"response_text"`
	Notes          string          `json:"notes"`
}

func parseAgentRating(raw json.RawMessage) srs.Verdict {
	var label string
	if json.Unmarshal(raw, &label) == nil {
		switch label {
		case "incorrect", "again", "missed":
			return srs.Missed
		case "almost", "hard", "close":
			return srs.Close
		case "correct", "good", "right":
			return srs.Right
		}
	}
	switch string(raw) {
	case "1":
		return srs.Missed
	case "2":
		return srs.Close
	case "3":
		return srs.Right
	}
	return ""
}

func (in apiAgentReviewInput) review(now time.Time) (store.AgentReview, error) {
	r := store.AgentReview{ItemID: in.CardID, DurationMS: in.DurationMS, Notes: strings.Join(strings.Fields(in.Notes), " ")}
	if in.CardID <= 0 {
		return r, &app.FieldError{Field: "card_id", Msg: "Send a positive card ID."}
	}
	switch {
	case in.Rating == nil:
		r.Verdict = parseAgentRating(in.Grade)
	case in.Grade == nil || parseAgentRating(in.Rating) == parseAgentRating(in.Grade):
		r.Verdict = parseAgentRating(in.Rating)
	}
	if !r.Verdict.Valid() {
		return r, &app.FieldError{Field: "rating", Msg: "Send a rating of correct, almost or incorrect (3, 2 or 1). If both rating and grade are supplied they must match."}
	}
	if in.DurationMS != nil && *in.DurationMS < 0 {
		return r, &app.FieldError{Field: "duration_ms", Msg: "Duration must be a non-negative number of milliseconds."}
	}
	if in.ReviewedAt != nil {
		if in.ReviewedAt.IsZero() || in.ReviewedAt.After(now) {
			return r, &app.FieldError{Field: "reviewed_at", Msg: "Review time must be a past or current RFC3339 timestamp."}
		}
		r.ReviewedAt = in.ReviewedAt.UTC().Truncate(time.Second)
	}
	if in.ResponseText != nil {
		answer := app.NormalizeAnswer(*in.ResponseText)
		r.Response = &answer
	}
	if len(in.Notes) > app.MaxAnswerLen {
		return r, &app.FieldError{Field: "notes", Msg: "Notes must be at most 2,000 bytes."}
	}
	for _, key := range []struct {
		field string
		value *string
	}{{"idempotency_key", in.IdempotencyKey}, {"client_review_id", in.ClientReviewID}} {
		if key.value == nil {
			continue
		}
		if strings.TrimSpace(*key.value) == "" || len(*key.value) > 128 {
			return r, &app.FieldError{Field: key.field, Msg: "Send a nonblank key of at most 128 bytes."}
		}
		r.Keys = append(r.Keys, *key.value)
	}
	return r, nil
}

type apiAgentReviewResult struct {
	ImplicitCredits []store.CreditFeedback `json:"implicitCredits"`
	ReviewID        int64                  `json:"review_id"`
	CardID          int64                  `json:"card_id"`
	Rating          string                 `json:"rating"`
	Reason          string                 `json:"reason"`
	ReviewedAt      string                 `json:"reviewed_at"`
	DurationMS      *int64                 `json:"duration_ms,omitempty"`
	Schedule        apiSchedule            `json:"schedule"`
	Replayed        bool                   `json:"replayed"`
}

func (s *Server) apiAgentReviewAdd(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var input apiAgentReviewInput
	if !apiDecode(w, r, &input, `{"card_id": 12, "rating": "correct", "client_review_id": "unique-id"}`) {
		return nil
	}
	return s.submitAgentReviews(w, r, a, []apiAgentReviewInput{input}, false, 0, nil)
}

func (s *Server) apiAgentReviewsAdd(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	const hint = `[{"card_id": 12, "rating": "correct", "client_review_id": "unique-id"}]`
	raw, err := readLimited(r, 1<<20)
	var req struct {
		Reviews        []apiAgentReviewInput `json:"reviews"`
		PrefetchLimit  int64                 `json:"prefetch_limit"`
		PrefetchNext   bool                  `json:"prefetch_next"`
		ExcludeCardIDs []int64               `json:"exclude_card_ids"`
	}
	if err == nil {
		if bytes.HasPrefix(bytes.TrimSpace(raw), []byte("[")) {
			err = decodeJSONValue(raw, &req.Reviews, '[')
		} else {
			err = decodeJSON(raw, &req)
		}
	}
	if err != nil {
		apiError(w, http.StatusBadRequest, badBodyMsg(hint, err))
		return nil
	}
	limit, ok := studyQueryInt(r, "prefetch_limit", req.PrefetchLimit)
	if !ok || req.PrefetchLimit < 0 || !validVoiceIDs(req.ExcludeCardIDs) {
		apiError(w, http.StatusBadRequest, "prefetch_limit must be non-negative and exclude_card_ids must contain positive card IDs")
		return nil
	}
	if limit == 0 && req.PrefetchNext {
		limit = voiceDefaultSize
	}
	return s.submitAgentReviews(w, r, a, req.Reviews, true, int(min(limit, voiceMaxRefill)), req.ExcludeCardIDs)
}

func (s *Server) submitAgentReviews(w http.ResponseWriter, r *http.Request, a *apiCtx, inputs []apiAgentReviewInput, batch bool, voiceLimit int, buffered []int64) error {
	start := time.Now()
	prefetch, ok := parseReviewPrefetch(w, r)
	if !ok {
		return nil
	}
	if len(inputs) < 1 || len(inputs) > studyBatchSize {
		apiError(w, http.StatusUnprocessableEntity, "Send 1 to 25 reviews.")
		return nil
	}
	p := app.AgentStudyOptions(a.user, s.App.Now(), prefetch.scope, prefetch.limit)
	reviews := make([]store.AgentReview, 0, len(inputs))
	for i, input := range inputs {
		review, err := input.review(p.Now)
		if err != nil {
			return agentReviewError(w, &store.AgentReviewError{Index: i, Err: err})
		}
		reviews = append(reviews, review)
	}
	results, due, next, err := s.App.AgentReviewsWithLookahead(r.Context(), a.user, p, reviews, voiceLimit, buffered)
	if err != nil {
		return agentReviewError(w, err)
	}
	views := make([]apiAgentReviewResult, 0, len(results))
	for _, result := range results {
		rv := result.Review
		credits, err := a.us.CreditFeedback(r.Context(), rv.ID)
		if err != nil {
			return err
		}
		views = append(views, apiAgentReviewResult{ImplicitCredits: credits, ReviewID: rv.ID, CardID: rv.ItemID, Rating: apiVerdict(rv.Verdict), Reason: rv.Reason,
			ReviewedAt: apiTime(rv.At), DurationMS: rv.DurationMS, Schedule: s.scheduleView(a.user, store.Item{Sched: result.Schedule}, 0), Replayed: result.Replayed})
	}
	body := map[string]any{"reviews": views}
	status := http.StatusOK
	if !batch {
		body = map[string]any{"review": views[0]}
		if !views[0].Replayed {
			status = http.StatusCreated
		}
	}
	if p.Limit > 0 || voiceLimit > 0 {
		reviewed := make([]int64, 0, len(reviews))
		for _, review := range reviews {
			reviewed = append(reviewed, review.ItemID)
		}
		elapsed := time.Since(start)
		if p.Limit > 0 {
			body["prefetch"] = s.batchView(a, due, p.Now, elapsed, reviewed...)
		}
		if voiceLimit > 0 {
			body["next_batch"] = s.batchView(a, next, p.Now, elapsed, append(reviewed, buffered...)...)
		}
	}
	writeJSON(w, status, body)
	return nil
}

func agentReviewError(w http.ResponseWriter, err error) error {
	var row *store.AgentReviewError
	if !errors.As(err, &row) {
		return err
	}
	body := map[string]any{"review_index": row.Index}
	var field *app.FieldError
	switch {
	case errors.As(err, &field):
		body["error"], body["field"] = field.Msg, field.Field
		writeJSON(w, http.StatusUnprocessableEntity, body)
	case errors.Is(err, store.ErrNotFound):
		body["error"] = "That card isn't available in your study scope."
		writeJSON(w, http.StatusNotFound, body)
	case errors.Is(err, store.ErrAgentReviewConflict), errors.Is(err, store.ErrAgentNewCardLimit):
		body["error"] = fmt.Sprintf("%s.", row.Err)
		writeJSON(w, http.StatusConflict, body)
	default:
		return err
	}
	return nil
}

func (s *Server) addLegacyPrefetch(ctx context.Context, a *apiCtx, body map[string]any, reviewed int64, prefetch reviewPrefetch) error {
	if prefetch.limit == 0 {
		return nil
	}
	start := time.Now()
	p := app.AgentStudyOptions(a.user, s.App.Now(), prefetch.scope, prefetch.limit)
	due, err := a.us.AgentDue(ctx, p, []int64{reviewed})
	if err != nil {
		return err
	}
	body["prefetch"] = s.batchView(a, due, p.Now, time.Since(start), reviewed)
	return nil
}
