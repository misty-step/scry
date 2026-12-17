package web

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/store"
)

// Keep the learner's regular API, agent aliases and MCP tools on one contract.
func (s *Server) curriculumOperations() []agentOperation {
	count := object{"type": "integer", "minimum": 0}
	short := func(n int) object { return object{"type": "string", "minLength": 1, "maxLength": n} }
	history := []object{
		query("after", "Last sequence read, initially zero.", count),
		query("item_id", "Only this card.", idSchema),
		query("limit", "Page size, default 50.", object{"type": "integer", "minimum": 1, "maximum": 200}),
	}
	proposal := schema(object{
		"revision": proposalIDSchema, "card_id": idSchema, "kind": enum("check", "prerequisite", "bridge", "advance", "edit"),
		"title": short(90), "reason": short(340), "counterpoint": short(340), "question": short(500),
		"answer": short(650), "lesson": short(650), "followup": short(340),
	}, "revision", "card_id", "kind", "title", "reason", "counterpoint", "question", "answer", "lesson", "followup")
	part := schema(object{"question": short(500), "answer": short(650)}, "question", "answer")
	return []agentOperation{
		{"list_splits", "GET", "/splits", "List question repairs with keys and decisions. Keep these away from recall.", s.apiSplits, true, []object{query("card_id", "One card.", idSchema), query("before", "Older than this split ID.", idSchema)}, nil, []int{200, 400}},
		{"propose_split", "POST", "/splits", "Suggest two independent questions supported by one original answer. Use card.revision from get_plan. Never applies automatically.", s.apiSplitPropose, true, nil, schema(object{"card_id": idSchema, "revision": proposalIDSchema, "first": part, "second": part, "reason": short(340)}, "card_id", "revision", "first", "second", "reason"), []int{201, 400, 404, 409, 422}},
		{"decide_split", "POST", "/splits/{id}/decisions", "With learner authorization apply, skip or undo one split. A conflict requires a fresh look.", s.apiSplitDecide, true, nil, schema(object{"action": enum("apply", "skip", "undo")}, "action"), []int{200, 400, 404, 409, 422}},
		{"get_plan", "GET", "/plan", "Read the practice plan and per-batch ceiling in microdollars. Supply card_id for the current card revision. No model call.", s.apiPracticePlan, true, []object{query("card_id", "Eligible card ID for a proposal.", idSchema)}, nil, []int{200, 400, 404}},
		{"get_history", "GET", "/history", "Page through private activity in observation order. Pass next_after as after to continue.", s.apiPlanHistory, true, history, nil, []int{200, 400}},
		{"set_goal", "POST", "/plan/goals", "Set the practice goal (up to 920 bytes) using goal.revision from get_plan. Send an empty goal to clear it.", s.apiPlanGoal, true, nil,
			schema(object{"focus": enum(planFocuses...), "goal": stringSchema, "revision": count}, "focus", "goal", "revision"), []int{200, 400, 409, 422}},
		{"schedule_analysis", "POST", "/plan/runs", "Only with learner approval, authorize up to batches × ceiling_micros. Send goal.run, goal.revision and the current top-level ceiling_micros from get_plan. Zero batches stops future work.", s.apiPlanRun, true, nil,
			schema(object{"run": count, "revision": count, "ceiling_micros": idSchema, "batches": object{"type": "integer", "minimum": 0, "maximum": 100}}, "run", "revision", "ceiling_micros", "batches"), []int{200, 400, 409, 422}},
		{"propose_change", "POST", "/proposals", "Suggest one reversible edit or exercise with card.revision from get_plan. Explain the evidence and a counterpoint. Keep solutions in answer, lesson and followup.", s.apiPlanPropose, true, nil, proposal, []int{201, 400, 404, 409, 422}},
		{"decide_proposal", "POST", "/proposals/{id}/decisions", "Apply, skip or undo a suggestion with goal.revision. To replace an exercise explicitly supply its planned.id as replace.", s.apiPlanDecide, true, nil,
			schema(object{"action": enum("apply", "skip", "undo"), "revision": count, "replace": proposalIDSchema}, "action", "revision"), []int{200, 400, 404, 409, 422}},
		{"check_proposal", "POST", "/proposals/{id}/check", "Answer a suggested question directly with revision (from goal) and answer. For a reserved exercise send {} to open or check_id and answer to submit. May use allowance. Does not change the review schedule.", s.apiPlanCheck, true, nil,
			schema(object{"check_id": stringSchema, "answer": stringSchema, "revision": count}), []int{200, 400, 404, 409, 422, 503}},
	}
}

var (
	planFocuses      = []string{"balanced", "foundations", "apply", "advance", "quality"}
	proposalIDSchema = object{"type": "string", "pattern": "^[0-9a-f]{32}$"}
)

func proposalID(s string) bool {
	return len(s) == 32 && strings.Trim(s, "0123456789abcdef") == ""
}

func planActor(a *apiCtx) string {
	if a.token.ID == 0 {
		return "Learner"
	}
	return "agent:" + a.token.Name
}

func planAPIError(w http.ResponseWriter, err error) error {
	if errors.Is(err, store.ErrPlanChanged) || errors.Is(err, app.ErrCheckExpired) {
		apiError(w, http.StatusConflict, "The practice plan changed. Reload it and try again.")
		return nil
	}
	if status, msg := checkFailure(err); status != 0 {
		apiError(w, status, msg)
		return nil
	}
	return err
}

func writePrivatePlan(w http.ResponseWriter, r *http.Request, status int, v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(redactAgentToken(r, raw))
	return nil
}

func planQuery(r *http.Request, keys ...string) (map[string]int64, bool) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return nil, false
	}
	out := map[string]int64{}
	for k, v := range q {
		if len(v) != 1 || !slices.Contains(keys, k) {
			return nil, false
		}
		n, e := strconv.ParseInt(v[0], 10, 64)
		if e != nil || n < 0 || n == 0 && k != "after" {
			return nil, false
		}
		out[k] = n
	}
	return out, true
}

func (s *Server) apiPlanHistory(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	q, ok := planQuery(r, "after", "item_id", "limit")
	if !ok || q["limit"] > 200 {
		apiError(w, 400, "Use after ≥ 0, a positive item_id and a limit from 1 to 200.")
		return nil
	}
	limit := int(q["limit"])
	if limit == 0 {
		limit = 50
	}
	next := q["after"]
	rows, err := a.us.Interactions(r.Context(), next, q["item_id"], limit)
	if err != nil {
		return err
	}
	if len(rows) > 0 {
		next = rows[len(rows)-1].Sequence
	}
	return writePrivatePlan(w, r, 200, object{"events": rows, "next_after": next})
}

func hideExerciseKey(p *store.Proposal) {
	if p != nil && p.Kind != "edit" {
		p.Answer, p.Lesson, p.Followup = "", "", ""
	}
}

func (s *Server) apiPracticePlan(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	q, ok := planQuery(r, "card_id")
	if !ok {
		apiError(w, 400, "Use one positive card_id or omit it.")
		return nil
	}
	return s.writePracticePlan(w, r, a, q["card_id"])
}

func (s *Server) writePracticePlan(w http.ResponseWriter, r *http.Request, a *apiCtx, id int64) error {
	out := struct {
		store.PracticePlan
		Card    *store.PlanCard `json:"card,omitempty"`
		Ceiling int64           `json:"ceiling_micros"`
	}{Ceiling: s.App.CurriculumBudget()}
	now := s.App.Now()
	if id != 0 {
		c, err := a.us.PlanCard(r.Context(), id, now)
		if err != nil {
			return err
		}
		out.Card = &c
	}
	plan, err := a.us.PracticePlan(r.Context(), now)
	if err != nil {
		return err
	}
	for i := range plan.Suggestions {
		hideExerciseKey(&plan.Suggestions[i])
	}
	hideExerciseKey(plan.Planned)
	out.PracticePlan = plan
	return writePrivatePlan(w, r, 200, out)
}

func (s *Server) apiPlanGoal(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		Revision *int64  `json:"revision"`
		Focus    string  `json:"focus"`
		Goal     *string `json:"goal"`
	}
	if !apiDecode(w, r, &req, `{"revision":0,"focus":"apply","goal":"Compare options"}`) {
		return nil
	}
	if req.Revision == nil || *req.Revision < 0 || req.Goal == nil || len(*req.Goal) > 920 || !slices.Contains(planFocuses, req.Focus) {
		apiError(w, 422, "Give the current revision, focus and goal of up to 920 bytes.")
		return nil
	}
	g := store.StudyGoal{Revision: *req.Revision, Focus: req.Focus, Goal: strings.TrimSpace(*req.Goal)}
	if err := a.us.SetStudyGoal(r.Context(), g, planActor(a)); err != nil {
		return planAPIError(w, err)
	}
	return s.writePracticePlan(w, r, a, 0)
}

func (s *Server) apiPlanRun(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		Revision *int64 `json:"revision"`
		Run      *int64 `json:"run"`
		Batches  *int   `json:"batches"`
		Ceiling  int64  `json:"ceiling_micros"`
	}
	if !apiDecode(w, r, &req, `{"revision":0,"run":0,"batches":1,"ceiling_micros":1234}`) {
		return nil
	}
	if req.Revision == nil || *req.Revision < 0 || req.Run == nil || *req.Run < 0 || req.Batches == nil || *req.Batches < 0 || *req.Batches > 100 || req.Ceiling <= 0 {
		apiError(w, 422, "Give the current revision, run, ceiling_micros and 0 to 100 batches.")
		return nil
	}
	if req.Ceiling != s.App.CurriculumBudget() {
		return planAPIError(w, store.ErrPlanChanged)
	}
	if err := a.us.ScheduleAnalysis(r.Context(), *req.Run, *req.Revision, req.Ceiling, *req.Batches, planActor(a), s.App.Now()); err != nil {
		return planAPIError(w, err)
	}
	return s.writePracticePlan(w, r, a, 0)
}

func (s *Server) apiPlanPropose(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		Revision string `json:"revision"`
		ai.CurriculumAdvice
	}
	if !apiDecode(w, r, &req, "a proposal with card_id, card revision, kind, title, reason, counterpoint, question, answer, lesson and followup") {
		return nil
	}
	if !proposalID(req.Revision) {
		apiError(w, 422, "Use card.revision from the current plan.")
		return nil
	}
	p, err := s.App.Propose(r.Context(), a.user, req.Revision, req.CurriculumAdvice, planActor(a))
	if err != nil {
		return planAPIError(w, err)
	}
	hideExerciseKey(&p)
	return writePrivatePlan(w, r, 201, object{"proposal": p})
}

func (s *Server) apiPlanDecide(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id := r.PathValue("id")
	if !proposalID(id) {
		return store.ErrNotFound
	}
	var req struct {
		Revision *int64  `json:"revision"`
		Action   string  `json:"action"`
		Replace  *string `json:"replace"`
	}
	if !apiDecode(w, r, &req, `{"revision":0,"action":"apply"}`) {
		return nil
	}
	if req.Revision == nil || *req.Revision < 0 || !slices.Contains([]string{"apply", "skip", "undo"}, req.Action) {
		apiError(w, 422, "Give the current goal revision and choose apply, skip or undo.")
		return nil
	}
	replace := ""
	if req.Replace != nil {
		if req.Action != "apply" || !proposalID(*req.Replace) || *req.Replace == id {
			apiError(w, 422, "Use replace only when applying a different exercise.")
			return nil
		}
		replace = *req.Replace
	}
	if err := a.us.Decide(r.Context(), id, req.Action, replace, planActor(a), *req.Revision, s.App.Now()); err != nil {
		return planAPIError(w, err)
	}
	return s.writePracticePlan(w, r, a, 0)
}

func (s *Server) apiPlanCheck(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id := r.PathValue("id")
	if !proposalID(id) {
		return store.ErrNotFound
	}
	var req struct {
		Revision *int64  `json:"revision"`
		CheckID  *string `json:"check_id"`
		Answer   *string `json:"answer"`
	}
	if !apiDecode(w, r, &req, `{"revision":0,"answer":"…"}, {} or {"check_id":"…","answer":"…"}`) {
		return nil
	}
	if req.Revision != nil {
		if *req.Revision < 0 || req.CheckID != nil || req.Answer == nil {
			apiError(w, 422, "Send revision with answer only.")
			return nil
		}
		check, err := s.App.AnswerPractice(r.Context(), a.user, id, *req.Revision, *req.Answer, planActor(a))
		if err != nil {
			return planAPIError(w, err)
		}
		return writePrivatePlan(w, r, 200, check)
	}
	var token, answer string
	if req.CheckID != nil || req.Answer != nil {
		if req.CheckID == nil || req.Answer == nil || *req.CheckID == "" || len(*req.CheckID) > 256 {
			apiError(w, 422, "Send both check_id and answer.")
			return nil
		}
		token, answer = *req.CheckID, *req.Answer
	}
	check, err := s.App.PlanCheck(r.Context(), a.user, id, token, answer, planActor(a))
	if err != nil {
		return planAPIError(w, err)
	}
	return writePrivatePlan(w, r, 200, check)
}

// Serve identical response schemas for the bearer and agent catalogs.
var curriculumResponses = func() map[string]object {
	n := object{"type": "integer", "minimum": 0}
	yes := object{"type": "boolean"}
	card := schema(object{
		"card_id": idSchema, "idea_id": idSchema, "topic": stringSchema, "prompt": stringSchema,
		"pinned": yes, "attempts": n, "correct": n, "latest_review_id": n, "revision": proposalIDSchema, "foundation_for": idSchema,
	}, "card_id", "revision", "prompt")
	proposal := schema(object{
		"id": proposalIDSchema, "from": stringSchema, "card": card, "kind": stringSchema,
		"title": stringSchema, "reason": stringSchema, "counterpoint": stringSchema, "question": stringSchema,
		"answer": stringSchema, "lesson": stringSchema, "followup": stringSchema, "other_card_id": idSchema,
	}, "id", "from", "card", "kind", "title", "reason", "counterpoint", "question")
	goal := schema(object{
		"focus": enum(planFocuses...), "goal": stringSchema, "revision": n, "run": n, "state": stringSchema,
		"remaining": n, "requested": n, "ceiling_micros": n,
	}, "focus", "goal", "revision", "run", "state", "remaining", "requested", "ceiling_micros")
	decision := schema(object{
		"id": proposalIDSchema, "title": stringSchema, "card_id": idSchema, "state": stringSchema, "actor": stringSchema,
		"at": n, "later_recall": stringSchema, "practice_result": stringSchema, "assisted": object{"type": "boolean"},
	}, "id", "card_id", "state", "actor", "at")
	plan := schema(object{
		"card": card, "goal": goal, "ceiling_micros": idSchema, "cards": n, "reviewed": n, "reviews": n, "analyzed": n,
		"suggestions": array(proposal), "planned": proposal, "recent": array(decision),
	}, "goal", "ceiling_micros", "cards", "reviewed", "reviews", "analyzed", "suggestions", "recent")
	event := schema(object{
		"sequence": idSchema, "at": n, "actor": stringSchema, "kind": stringSchema, "idea_id": idSchema, "item_id": idSchema,
		"review_id": idSchema, "session_id": idSchema, "effect": stringSchema, "duration_ms": n, "backfilled": yes,
		"timing": schema(object{"elapsed_ms": n, "visible_ms": n, "hidden_ms": n, "typing_ms": n}),
	}, "sequence", "at", "actor", "kind", "backfilled")
	check := schema(object{
		"check_id": stringSchema, "question": stringSchema, "claim": stringSchema,
		"result": schema(object{"verdict": enum("right", "close", "missed"), "reason": stringSchema,
			"assisted": object{"type": "boolean"}, "reference": stringSchema, "lesson": stringSchema, "followup": stringSchema}, "verdict", "reason", "reference"),
	}, "check_id", "question")
	out := map[string]object{}
	for _, base := range []string{apiRoot, agentRoot} {
		for _, path := range []string{"/plan", "/plan/goals", "/plan/runs", "/proposals/{id}/decisions"} {
			out[base+path] = plan
		}
		part := schema(object{"question": stringSchema, "answer": stringSchema}, "question", "answer")
		split := schema(object{"id": idSchema, "card_id": idSchema, "original": part, "proposal": schema(object{"first": part, "second": part, "reason": stringSchema}, "first", "second", "reason"), "state": stringSchema, "source": stringSchema, "actor": stringSchema, "child_id": idSchema, "created": n, "changed": n}, "id", "card_id", "original", "proposal", "state", "source", "actor", "created", "changed")
		out[base+"/splits"] = schema(object{"splits": array(split), "next_before": n}, "splits", "next_before")
		out[base+"/splits/{id}/decisions"] = schema(object{"id": idSchema}, "id")
		out[base+"/history"] = schema(object{"events": array(event), "next_after": n}, "events", "next_after")
		out[base+"/proposals"] = schema(object{"proposal": proposal}, "proposal")
		out[base+"/proposals/{id}/check"] = check
	}
	return out
}()
