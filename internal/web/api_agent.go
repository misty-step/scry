package web

import (
	"net/http"
	"strings"

	"scry/internal/app"
	"scry/internal/store"
)

const agentRoot = "/api/v1/agent"

type agentOperation struct {
	name, method, path, description string
	handler                         apiHandler
	plan                            bool
	params                          []object
	body                            object
	codes                           []int
}

func (s *Server) agentOperations() []agentOperation {
	scope := query("idea", "Idea ID (0 for all ideas).", object{"type": "integer", "minimum": 0})
	search := query("q", "Match all search words.", stringSchema)
	page := []object{search, scope, query("limit", "Page size, up to 200.", idSchema),
		query("offset", "Page offset.", object{"type": "integer", "minimum": 0})}
	edit := schema(object{"question": stringSchema, "answer": stringSchema, "idea": stringSchema, "exact": object{"type": "boolean"}})
	edit["minProperties"] = 1
	ops := []agentOperation{
		{"study_fit", "GET", "/decks/{id}/study-fit", fitHelp, s.apiStudyFit, true, nil, nil, []int{200, 404}},
		{"lesson_check", "POST", "/cards/{id}/check", checkHelp, s.apiLessonCheck, true, nil, checkRequest, []int{200, 400, 404, 409, 422, 503}},
		{"list_decks", "GET", "/decks", "List library ideas (the card groups Scry uses as decks).", s.apiIdeas, true, []object{search}, nil, []int{200}},
		{"list_cards", "GET", "/cards", "List cards with optional text search and idea scope.", s.apiItems, true, page, nil, []int{200, 400, 404}},
		{"search_cards", "GET", "/cards", "Search card questions, answers and idea titles.", s.apiItems, true, page, nil, []int{200, 400, 404}},
		{"get_next_study_card", "GET", "/study/next", "Start or continue Study and get the next spoiler-safe prompt.", s.apiDue, true, []object{scope}, nil, []int{200, 400, 404}},
		{"get_due_cards", "GET", "/study/due", "Start or continue interactive Study and get the waiting card and queue without answers.", s.apiDue, true, []object{scope}, nil, []int{200, 400, 404}},
		{"create_card", "POST", "/cards", "Create one card in a named idea. Name the subject, ask one standalone question and give the shortest complete answer. Expand unfamiliar abbreviations.", s.agentCreateCard, true, nil,
			schema(object{"question": stringSchema, "answer": stringSchema, "idea": stringSchema, "summary": stringSchema, "source": stringSchema, "exact": object{"type": "boolean"}}, "question", "answer", "idea"), []int{201, 400, 422}},
		{"update_card", "PATCH", "/cards/{id}", "Edit a card. Omitted fields keep their values.", s.apiItemEdit, true, nil, edit, []int{200, 400, 404, 422}},
		{"generate_visual_aid", "POST", "/cards/{id}/visual-aids", "Generate or edit a supplemental image or an unlabeled visual quiz with its annotated reveal.", s.agentGenerateVisualAid, true, nil,
			visualAidInputSchema, []int{201, 400, 402, 404, 409, 422, 503}},
		{"snooze_card", "POST", "/cards/{id}/snooze", "Snooze a card until tomorrow in the learner’s timezone.", s.apiItemSnooze, true, nil, nil, []int{200, 404}},
		{"delete_card", "DELETE", "/cards/{id}", "Remove a card. It can be restored for 30 days through the library.", s.apiItemRemove, true, nil, nil, []int{200, 404}},
		{"submit_review", "POST", "/study/review", "Grade the waiting card and return the verdict, feedback and schedule.", s.apiReviewAdd, true, nil,
			schema(object{"item_id": idSchema, "answer": stringSchema}, "item_id", "answer"), []int{200, 201, 400, 404, 409, 422, 503}},
		{"ask_tutor", "POST", "/tutor", "Get an explanation and worked example for one card and answer, with relevant references when available.", s.agentTutor, true, nil,
			schema(object{"card_id": idSchema, "answer": stringSchema}, "card_id", "answer"), []int{200, 400, 404, 422}},
		{"get_stats", "GET", "/stats", "Get library, study and plan statistics.", s.apiStats, false, []object{scope}, nil, []int{200, 400, 404}},
	}
	return append(ops, s.curriculumOperations()...)
}

func (op agentOperation) tool() object {
	fields := object{}
	var required []string
	for _, param := range op.params {
		key := param["name"].(string)
		fields[key] = param["schema"]
	}
	if strings.Contains(op.path, "{id}") {
		fields["id"] = idSchema
		if strings.HasPrefix(op.path, "/proposals/") {
			fields["id"] = proposalIDSchema
		}
		required = append(required, "id")
	}
	if op.body != nil {
		for key, value := range op.body["properties"].(object) {
			fields[key] = value
		}
		if keys, ok := op.body["required"].([]string); ok {
			required = append(required, keys...)
		}
	}
	if op.name == "search_cards" {
		fields["q"] = object{"type": "string", "minLength": 1}
		required = append(required, "q")
	}
	input := schema(fields, required...)
	if minFields, ok := op.body["minProperties"]; ok {
		input["minProperties"] = len(required) + minFields.(int)
	}
	return object{"name": op.name, "description": op.description, "inputSchema": input}
}

func (s *Server) registerAgentAPI(mux *http.ServeMux) {
	for _, op := range s.agentOperations() {
		if op.name == "search_cards" { // Same HTTP operation as list_cards.
			continue
		}
		mux.HandleFunc(op.method+" "+agentRoot+op.path, func(w http.ResponseWriter, r *http.Request) {
			if a := s.agentIdentity(w, r); a != nil {
				out := &agentResponse{header: make(http.Header), status: http.StatusOK}
				s.dispatchAgent(out, r, a, op)
				for key, values := range out.header {
					w.Header()[key] = values
				}
				w.WriteHeader(out.status)
				_, _ = w.Write(redactAgentToken(r, out.Bytes()))
			}
		})
	}
	mux.HandleFunc("GET "+agentRoot+"/capabilities", s.agentCapabilities)
	mux.HandleFunc(agentRoot+"/", func(w http.ResponseWriter, r *http.Request) {
		if s.agentIdentity(w, r) != nil {
			apiError(w, http.StatusNotFound, "Unknown agent endpoint or HTTP method.")
		}
	})
	mux.HandleFunc(mcpPath, s.mcp)
}

func (s *Server) agentIdentity(w http.ResponseWriter, r *http.Request) *apiCtx {
	if len(r.Header.Values("Authorization")) != 0 {
		w.Header().Set("WWW-Authenticate", "Bearer")
		t, ok := s.agentToken(w, r)
		if !ok {
			return nil
		}
		w.Header().Del("WWW-Authenticate")
		u, err := s.App.Store.UserByID(r.Context(), t.UserID)
		if err == nil {
			us := s.App.Store.For(u.ID)
			return &apiCtx{agentSurface: true, token: t, user: u, us: us, rc: &rc{user: u, us: us, signedIn: true}}
		}
	} else if c := s.loadSession(w, r); c.signedIn {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !validCSRF(r.Header.Get("X-CSRF-Token"), c.sess.CSRF) {
			apiError(w, http.StatusForbidden, "A session request needs the X-CSRF-Token header.")
			return nil
		}
		return &apiCtx{agentSurface: true, token: store.AgentToken{UserID: c.user.ID, Name: "learner"}, user: c.user, us: c.us, rc: c}
	}
	w.Header().Set("WWW-Authenticate", "Bearer")
	apiError(w, http.StatusUnauthorized, "Sign in or send a valid bearer API token.")
	return nil
}

func (s *Server) dispatchAgent(w http.ResponseWriter, r *http.Request, a *apiCtx, op agentOperation) {
	if op.plan {
		_, err := s.App.Plan(r.Context(), a.user.ID)
		if err != nil {
			s.serveAPI(w, r, a, func(http.ResponseWriter, *http.Request, *apiCtx) error { return err })
			return
		}
	}
	s.serveAPI(w, r, a, op.handler)
}

func (s *Server) agentCreateCard(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		Question string `json:"question"`
		Answer   string `json:"answer"`
		Idea     string `json:"idea"`
		Summary  string `json:"summary"`
		Source   string `json:"source"`
		Exact    bool   `json:"exact"`
	}
	if !apiDecode(w, r, &req, `{"question":"…", "answer":"…", "idea":"…"}`) {
		return nil
	}
	item := app.AgentItem{Question: req.Question, Answer: req.Answer, Idea: req.Idea, Summary: req.Summary, Exact: req.Exact}
	ids, err := s.App.AgentAdd(r.Context(), a.token, req.Source, []app.AgentItem{item})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, object{"id": ids[0]})
	return nil
}

func (s *Server) agentTutor(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var req struct {
		CardID int64   `json:"card_id"`
		Answer *string `json:"answer"`
	}
	if !apiDecode(w, r, &req, `{"card_id":12, "answer":"…"}`) {
		return nil
	}
	if req.CardID <= 0 || req.Answer == nil || len(*req.Answer) > 4000 {
		apiError(w, http.StatusUnprocessableEntity, "Provide a positive card_id and an answer of up to 4,000 bytes. An empty answer is allowed.")
		return nil
	}
	lesson, err := s.App.CardTutor(r.Context(), a.user, req.CardID, *req.Answer)
	if err != nil {
		return err
	}
	resources := make([]object, 0, len(lesson.Resources))
	for _, ref := range lesson.Resources {
		resources = append(resources, object{"title": ref.Title, "url": ref.URL, "source": ref.Source, "summary": ref.Summary, "format": ref.Format()})
	}
	writeJSON(w, http.StatusOK, object{"title": lesson.Title, "lesson": lesson.Lesson, "resources": resources})
	return nil
}

func (s *Server) agentCapabilities(w http.ResponseWriter, r *http.Request) {
	if s.agentIdentity(w, r) == nil {
		return
	}
	tools := []object{}
	paths := map[string]object{}
	for _, op := range s.agentOperations() {
		tool := op.tool()
		path := agentRoot + op.path
		tool["http"] = object{"method": op.method, "path": path}
		tools = append(tools, tool)
		if op.name == "search_cards" {
			continue
		}
		access := bearerAPI
		if op.plan {
			access = activePlanAPI
		}
		route := discoveryRoute{summary: op.description, access: access, codes: op.codes, query: op.params, body: op.body}
		if paths[path] == nil {
			paths[path] = object{}
		}
		entry := route.operation(strings.ToLower(op.method), path)
		entry["operationId"] = op.name
		responses := entry["responses"].(object)
		if op.method != http.MethodGet {
			responses["403"] = object{"description": "Session CSRF token is missing or invalid.", "content": content(jsonType, object{"$ref": "#/components/schemas/Error"})}
		}
		switch op.name {
		case "create_card":
			responses["201"].(object)["content"] = content(jsonType, schema(object{"id": idSchema}, "id"))
		case "generate_visual_aid":
			responses["201"].(object)["content"] = content(jsonType, schema(object{"visual_aids": array(visualAidSchema)}, "visual_aids"))
		case "submit_review":
			for _, code := range []string{"200", "201"} {
				responses[code].(object)["content"] = content(jsonType, agentSubmittedReviewSchema)
			}
		case "study_fit":
			responses["200"].(object)["content"] = content(jsonType, fitResponse)
		case "lesson_check":
			responses["200"].(object)["content"] = content(jsonType, checkResponse)
		case "ask_tutor":
			responses["200"].(object)["content"] = content(jsonType, agentTutorSchema)
		}
		paths[path][strings.ToLower(op.method)] = entry
	}
	writeJSON(w, http.StatusOK, object{
		"openapi": "3.1.0", "info": object{"title": "Scry Agent API", "version": "1"}, "paths": paths,
		"servers":  []object{{"url": s.discoveryOrigin(r)}},
		"security": []object{{"bearerAuth": []string{}}, {"scrySession": []string{}}},
		"components": object{"securitySchemes": object{
			"bearerAuth":  object{"type": "http", "scheme": "bearer"},
			"scrySession": object{"type": "apiKey", "in": "cookie", "name": cookieName, "description": "Use __session with Clerk. Send X-CSRF-Token with session POST, PATCH and DELETE requests."},
		}, "schemas": object{"Error": schema(object{"error": stringSchema}, "error")}},
		"x-mcp": object{"url": mcpPath, "transport": "streamable-http", "protocolVersion": mcpVersion, "tools": tools},
	})
}

var visualAidSchema = schema(object{"id": idSchema, "role": enum(store.VisualSupplemental, store.VisualQuizFront, store.VisualQuizReveal),
	"url": stringSchema, "alt_text": stringSchema}, "id", "role", "url", "alt_text")

var agentSubmittedReviewSchema = object{
	"type": "object", "required": []string{"review", "question", "expected"},
	"properties": object{
		"review": object{"type": "object", "required": []string{"id", "item_id", "verdict", "reason", "judged_by"},
			"properties": object{"id": idSchema, "item_id": idSchema, "verdict": enum("correct", "almost", "incorrect"),
				"reason": object{"type": "string", "description": "One-line learner-facing feedback."}, "judged_by": enum("model", "exact")}},
		"question": stringSchema, "expected": stringSchema, "schedule": object{"type": "object"},
		"already_reviewed": object{"type": "boolean"}, "visual_aids": array(visualAidSchema),
	},
}

var agentTutorSchema = schema(object{
	"title": stringSchema,
	"lesson": schema(object{
		"why": stringSchema, "explanation": stringSchema, "simpler": stringSchema,
		"steps": array(schema(object{"label": stringSchema, "body": stringSchema}, "label", "body")),
	}, "explanation", "steps"),
	"resources": array(schema(object{"title": stringSchema, "url": stringSchema, "source": stringSchema, "summary": stringSchema, "format": stringSchema}, "title", "url")),
}, "title", "lesson", "resources")
