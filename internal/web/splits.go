package web

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/repair"
	"scry/internal/store"
)

func splitPrice(n int64) string {
	return "$" + strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.6f", float64(n)/1e6), "0"), ".")
}

func splitPage(rows []store.QuestionSplit) ([]store.QuestionSplit, int64) {
	if len(rows) > 20 {
		return rows[:20], rows[19].ID
	}
	return rows, 0
}

func (s *Server) questionRepairs(w http.ResponseWriter, r *http.Request, c *rc) error {
	ctx := r.Context()
	w.Header().Set("Cache-Control", "private, no-store")
	q, ok := planQuery(r, "card_id", "before")
	if !ok {
		return store.ErrNotFound
	}
	msg := ""
	status := 200
	ceiling := s.App.SplitBudget()
	if r.Method == http.MethodPost {
		action := r.PostFormValue("action")
		var err error
		switch action {
		case "stop", "suggest", "auto":
			rev, e := strconv.ParseInt(r.PostFormValue("generation"), 10, 64)
			cap, ec := strconv.ParseInt(r.PostFormValue("ceiling"), 10, 64)
			if e != nil || ec != nil || cap != ceiling {
				err = store.ErrPlanChanged
				break
			}
			n := 10
			if action == "stop" {
				n = 0
			}
			err = c.us.ConfigureSplits(ctx, store.SplitSettings{Remaining: n, Automatic: action == "auto", Generation: rev, Ceiling: ceiling}, s.App.Now())
		case "apply", "skip", "undo":
			id, e := strconv.ParseInt(r.PostFormValue("id"), 10, 64)
			if e != nil || id < 1 {
				return store.ErrNotFound
			}
			err = c.us.DecideSplit(ctx, id, action, "Learner", s.App.Now())
		default:
			return store.ErrNotFound
		}
		if err == nil {
			return back(w, r, r.URL.RequestURI())
		}
		status = 409
		switch {
		case errors.Is(err, store.ErrSplitBusy):
			msg = "Finish your study session first. The question is still in use."
		case errors.Is(err, store.ErrPlanChanged), errors.Is(err, store.ErrNotFound):
			msg = "Nothing changed. A card may already exist, have changed or have new practice."
		default:
			return err
		}
	}
	settings, err := c.us.SplitSettings(ctx)
	if err != nil {
		return err
	}
	rows, err := c.us.Splits(ctx, q["card_id"], q["before"])
	if err != nil {
		return err
	}
	rows, next := splitPage(rows)
	return s.render(w, r, c, status, "repairs.html", map[string]any{
		"Title": "Question repairs", "Settings": settings, "Ceiling": ceiling, "Price": splitPrice(10 * ceiling),
		"Repairs": rows, "Next": next, "CardFilter": q["card_id"], "Error": msg,
	})
}

func (s *Server) apiSplits(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	q, ok := planQuery(r, "card_id", "before")
	if !ok {
		apiError(w, 400, "Use positive card_id and before values.")
		return nil
	}
	rows, err := a.us.Splits(r.Context(), q["card_id"], q["before"])
	if err != nil {
		return err
	}
	rows, next := splitPage(rows)
	return writePrivatePlan(w, r, 200, object{"splits": rows, "next_before": next})
}

func (s *Server) apiSplitPropose(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		CardID   int64  `json:"card_id"`
		Revision string `json:"revision"`
		repair.Split
	}
	if !apiDecode(w, r, &req, "Provide the card revision and two complete questions with answers.") {
		return nil
	}
	if req.CardID < 1 || !proposalID(req.Revision) || !req.Split.Valid(repair.Card{}) {
		apiError(w, 422, "Provide two distinct stand-alone questions, their answers and a reason.")
		return nil
	}
	id, err := a.us.ProposeSplit(r.Context(), req.CardID, req.Revision, req.Split, planActor(a), s.App.Now())
	if err != nil {
		return planAPIError(w, err)
	}
	return writePrivatePlan(w, r, 201, object{"id": id})
}
func (s *Server) apiSplitDecide(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		Action string `json:"action"`
	}
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if !apiDecode(w, r, &req, "Choose apply, skip or undo.") {
		return nil
	}
	if req.Action != "apply" && req.Action != "undo" && req.Action != "skip" {
		apiError(w, 422, "Choose apply, skip or undo.")
		return nil
	}
	err = a.us.DecideSplit(r.Context(), id, req.Action, planActor(a), s.App.Now())
	if errors.Is(err, store.ErrSplitBusy) {
		apiError(w, 409, "Finish studying this card first.")
		return nil
	}
	if err != nil {
		return planAPIError(w, err)
	}
	return writePrivatePlan(w, r, 200, object{"id": id})
}
