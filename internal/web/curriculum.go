package web

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"scry/internal/store"
)

func (s *Server) practicePlan(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx := r.Context()
	ceiling := s.App.CurriculumBudget()
	status, message := http.StatusOK, ""
	if r.Method == http.MethodPost {
		get := r.PostFormValue
		rev, err := strconv.ParseInt(get("revision"), 10, 64)
		if err != nil {
			return store.ErrNotFound
		}
		switch action := get("action"); action {
		case "goal":
			err = c.us.SetStudyGoal(ctx, store.StudyGoal{Focus: get("focus"), Goal: strings.TrimSpace(get("goal")), Revision: rev}, "Learner")
		case "run":
			run, e := strconv.ParseInt(get("run"), 10, 64)
			n, f := strconv.Atoi(get("batches"))
			if e != nil || f != nil || get("ceiling") != strconv.FormatInt(ceiling, 10) {
				err = store.ErrPlanChanged
			} else {
				err = c.us.ScheduleAnalysis(ctx, run, rev, ceiling, n, "Learner", s.App.Now())
			}
		case "apply", "undo", "skip":
			err = c.us.Decide(ctx, get("proposal"), action, get("replace"), "Learner", rev, s.App.Now())
		default:
			return store.ErrNotFound
		}
		if err == nil {
			if get("action") == "goal" {
				return back(w, r, "/settings/practice?saved=focus")
			}
			if (get("action") == "skip" || get("action") == "apply") && proposalID(get("proposal")) {
				return back(w, r, "/settings/practice?changed="+get("proposal"))
			}
			return back(w, r, "/settings/practice")
		}
		if !errors.Is(err, store.ErrPlanChanged) && !errors.Is(err, store.ErrNotFound) {
			return err
		}
		status, message = http.StatusConflict, "No changes made. Check the latest suggestions and finish any open review before editing."
	}
	plan, err := c.us.PracticePlan(ctx, s.App.Now())
	if err != nil {
		return err
	}
	var receipt *store.PlanDecision
	var activity []store.PlanDecision
	for i, d := range plan.Recent {
		if d.State == "planned" {
			continue
		}
		activity = append(activity, d)
		if d.ID == r.URL.Query().Get("changed") && (d.State == "applied" || d.State == "skipped") {
			receipt = &plan.Recent[i]
		}
	}
	var pick *store.Proposal
	var alternatives []store.Proposal
	selected := r.URL.Query().Get("pick")
	for i := range plan.Suggestions {
		p := &plan.Suggestions[i]
		if p.ID == selected {
			pick = p
		} else {
			alternatives = append(alternatives, *p)
		}
	}
	if selected != "" && pick == nil {
		message = "That suggestion has changed. You can choose another."
	}
	var evidence []store.PlanEvidence
	if pick != nil {
		evidence, err = c.us.PlanEvidence(ctx, pick.Card.ID, c.user.Location())
		if err != nil {
			return err
		}
	}
	type option struct{ Value, Label string }
	focus := []option{{"balanced", "Balanced"}, {"foundations", "Fill gaps"}, {"apply", "Apply ideas"}, {"advance", "Go further"}, {"quality", "Improve cards"}}
	var costs []option
	for _, n := range []int64{1, 6, 25, 100} {
		costs = append(costs, option{fmt.Sprint(n), fmt.Sprintf("Up to %d cards · $%.4f max", 6*n, float64((n*ceiling+99)/100)/10000)})
	}
	return s.render(w, r, c, status, "plan.html", map[string]any{
		"Title": "Study · Settings", "Nav": "settings", "StudySection": true, "Plan": plan, "Pick": pick, "Others": alternatives,
		"FocusSaved": r.URL.Query().Get("saved") == "focus", "Receipt": receipt, "Activity": activity, "Evidence": evidence, "Focus": focus, "Costs": costs, "Ceiling": ceiling, "Message": message,
	})
}

func (s *Server) practiceCheck(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	// Never generate a new billable check on an old bookmark. Only a
	// form that already received its check ID can use the legacy path.
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		id := r.PathValue("proposal")
		if !proposalID(id) {
			return store.ErrNotFound
		}
		return back(w, r, "/plan?pick="+id)
	}
	token, answer := r.PostFormValue("check_id"), r.PostFormValue("answer")
	if token == "" {
		return store.ErrNotFound
	}
	check, err := s.App.PlanCheck(r.Context(), c.user, r.PathValue("proposal"), token, answer, "Learner")
	status, message := http.StatusOK, ""
	if err != nil {
		if errors.Is(err, store.ErrPlanChanged) || errors.Is(err, store.ErrNotFound) {
			return back(w, r, "/settings/practice")
		}
		status, message = checkFailure(err)
		if status == 0 {
			return err
		}
		if status == http.StatusServiceUnavailable || status == http.StatusUnprocessableEntity {
			check.ID = token
		}
	}
	return s.render(w, r, c, status, "lesson-check.html", map[string]any{
		"Title": "Practice", "Nav": "library", "Check": check, "Draft": answer, "Message": message,
		"Return": "/study", "ReturnLabel": "Back to study", "Lesson": "",
	})
}
