package web

import (
	"encoding/json"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	agentSkill "scry/skills/scry"
)

// [AX-4] This table owns registration and both public catalogs. Keep the
// descriptions here, next to the handler, not in a separate static spec.
type discoveryRoute struct {
	pattern, summary string
	handler          http.HandlerFunc
	guarded          apiHandler
	access           access
	codes            []int
	query            []object
	body             object
}

type access int

const (
	publicAPI access = iota
	bearerAPI
	activePlanAPI
)

const (
	healthPath      = "/healthz"
	healthAlias     = "/api/health"
	indexPath       = "/index.md"
	skillPath       = "/skill.md"
	skillBundlePath = "/skills/scry/SKILL.md"
	llmsPath        = "/llms.txt"
	openAPIPath     = "/openapi.json"
	apiRoot         = "/api/v1"
	jsonType        = "application/json"
	bearerHelp      = "Authorization: Bearer <token>. Create a personal API token in Scry Settings → API Tokens."
	rateHelp        = "No per-token HTTP rate limit is enforced. Speech returns 429 when the monthly audio budget cannot admit a recording. Honor Retry-After if present. Study allowance exhaustion is 402."
	bodyHelp        = "For JSON requests send one value (up to 1 MiB), with no unknown fields, nulls or trailing values. Use an object except where an array is documented."
)

func (s *Server) discoveryRoutes() []discoveryRoute {
	idea := query("idea", "Idea ID (0 for all ideas).", object{"type": "integer", "minimum": 0})
	search := query("q", "Match all search words.", stringSchema)
	routes := []discoveryRoute{
		{"GET " + healthPath, "Readiness, build and adapter status", s.healthz, nil, publicAPI, []int{200, 503}, nil, nil},
		{"GET " + healthAlias, "Alias for " + healthPath, s.healthz, nil, publicAPI, []int{200, 503}, nil, nil},
		{"GET " + indexPath, "Markdown edition of the Scry home page", s.markdownIndex, nil, publicAPI, []int{200}, nil, nil},
		{"GET " + llmsPath, "Plain-text API guide", s.llms, nil, publicAPI, []int{200}, nil, nil},
		{"GET " + skillPath, "Built-in Scry Agent Skill", s.agentSkill, nil, publicAPI, []int{200}, nil, nil},
		{"GET " + skillBundlePath, "Built-in Scry Agent Skill (bundle path)", s.agentSkill, nil, publicAPI, []int{200}, nil, nil},
		{"GET " + openAPIPath, "OpenAPI 3.1 description", s.openAPI, nil, publicAPI, []int{200}, nil, nil},
		{"GET " + apiRoot, "Discovery links; browsers redirect to /llms.txt", s.apiDiscovery, nil, publicAPI, []int{200, 302}, nil, nil},
		{"GET /api/v1/ideas", "List ideas (topics) in outline order", nil, s.apiIdeas, activePlanAPI, []int{200}, []object{search}, nil},
		{"GET /api/v1/ideas/map", "Get the Knowledge Map's concepts, card counts, mastery and typed connections", nil, s.apiKnowledgeMap, activePlanAPI, []int{200}, nil, nil},
		{"POST /api/v1/ideas", "Start an idea with study materials before adding cards", nil, s.apiConceptCreate, activePlanAPI, []int{201, 400, 404, 422}, nil, conceptCreateSchema},
		{"PATCH /api/v1/ideas/{id}", "Pin a concept for Study, update ideaResources or link and unlink existing ideas by ID", nil, s.apiConceptPatch, activePlanAPI, []int{200, 400, 404, 422}, nil, conceptPatchSchema},
		{"GET /api/v1/ideas/{id}/study-fit", fitHelp, nil, s.apiStudyFit, activePlanAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/items/{id}/check", checkHelp, nil, s.apiLessonCheck, activePlanAPI, []int{200, 400, 404, 409, 422, 503}, nil, checkRequest},
		{"GET /api/v1/ideas/{id}", "Get an idea, its cards, resources and related ideas", nil, s.apiIdea, activePlanAPI, []int{200, 404}, nil, nil},
		{"DELETE /api/v1/ideas/{id}", "Remove an idea and its descendants and cards; restorable for 30 days", nil, s.apiIdeaRemove, activePlanAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/ideas/{id}/restore", "Restore a recently removed idea", nil, s.apiIdeaRestore, bearerAPI, []int{200, 404}, nil, nil},
		{"GET /api/v1/ideas/{id}/diagram", "Get the idea's hand-drawn step diagram (its own, else a curated match)", nil, s.apiDiagramGet, activePlanAPI, []int{200, 404}, nil, nil},
		{"PUT /api/v1/ideas/{id}/diagram", "Attach or replace the idea's step diagram (diagram_steps_v1, validated)", nil, s.apiDiagramPut, activePlanAPI, []int{200, 400, 404, 422}, nil, diagramSchema},
		{"DELETE /api/v1/ideas/{id}/diagram", "Remove the idea's own step diagram", nil, s.apiDiagramDelete, activePlanAPI, []int{200, 404}, nil, nil},
		{"GET /api/v1/items", "List, search and page through cards (ref, created_by and created_at included)", nil, s.apiItems, activePlanAPI, []int{200, 400, 404}, []object{search, idea,
			query("due", "Filter to cards due today with 1 or true.", enum("0", "1", "false", "true")),
			query("limit", "Page size (50 by default; capped at 200).", object{"type": "integer", "minimum": 0}),
			query("offset", "Number of cards to skip (default 0).", object{"type": "integer", "minimum": 0})}, nil},
		{"POST /api/v1/items", "Add 1–50 cards directly to the library, all or none. Read each question without its heading. Name the subject and ask for one fact. Keep the answer short and complete.", s.apiAdd, nil, activePlanAPI, []int{201, 400, 404, 422}, nil, addCardsSchema},
		{"POST /api/v1/suggestions", "Compatibility alias for POST /api/v1/items", s.apiAdd, nil, activePlanAPI, []int{201, 400, 404, 422}, nil, addCardsSchema},
		{"GET /api/v1/items/{id}", "Get a card with its schedule, review history and related content", nil, s.apiItem, activePlanAPI, []int{200, 404}, nil, nil},
		{"PATCH /api/v1/items/{id}", "Edit question, answer, idea or exact; omitted fields stay unchanged", nil, s.apiItemEdit, activePlanAPI, []int{200, 400, 404, 422}, nil, object{"type": "object", "properties": cardFields, "additionalProperties": false, "minProperties": 1}},
		{"DELETE /api/v1/items/{id}", "Remove a card; restorable for 30 days", nil, s.apiItemRemove, activePlanAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/items/{id}/restore", "Restore a recently removed card", nil, s.apiItemRestore, bearerAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/items/{id}/snooze", "Snooze a card until tomorrow", nil, s.apiItemSnooze, activePlanAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/items/{id}/again", "Practice the exact text just answered without changing its schedule", nil, s.apiAgain, activePlanAPI, []int{201, 400, 404, 409, 422}, nil, schema(object{"answer": stringSchema}, "answer")},
		{"GET /api/v1/removed", "List recently removed cards and ideas", nil, s.apiRemoved, bearerAPI, []int{200}, nil, nil},
		{"GET /api/v1/starter-sets", "List starter sets", nil, s.apiShelf, activePlanAPI, []int{200}, nil, nil},
		{"POST /api/v1/starter-sets/{slug}", "Add a starter set by slug; repeated adds change nothing", nil, s.apiShelfAdd, activePlanAPI, []int{200, 201, 404}, nil, nil},
		{"GET /api/v1/due", "Start or continue Study: get the waiting card (current) and queue, without answers", nil, s.apiDue, activePlanAPI, []int{200, 400, 404}, []object{idea}, nil},
		{"POST " + studySpeechPath, "Transcribe a spoken draft without grading or scheduling", nil, s.apiStudySpeech, activePlanAPI, []int{200, 413, 415, 429, 503}, nil, nil},
		{"GET " + studyBatchPath, "Get a due-card page with canonical answers, source metadata and current FSRS state", nil, s.apiStudyBatch, activePlanAPI, []int{200, 400, 404}, []object{studyLimitQuery, idea, studyCursorQuery, studyExcludeQuery}, nil},
		{"POST " + studyReviewPath, "Save one agent-graded review and optionally prefetch due cards", nil, s.apiAgentReviewAdd, activePlanAPI, []int{200, 201, 400, 404, 409, 422}, []object{prefetchQuery, includeNextQuery, idea}, studyInput},
		{"POST " + studyReviewsPath, "Atomically save 1–25 agent-graded reviews in input order and optionally prefetch due cards", nil, s.apiAgentReviewsAdd, activePlanAPI, []int{200, 400, 404, 409, 422}, []object{prefetchQuery, includeNextQuery, idea, voiceLimitQuery}, studyReviewsInput},
		{"POST /api/v1/reviews", "Grade the waiting card and return its verdict, reason, schedule and next card; a retry returns the saved judgment", nil, s.apiReviewAdd, activePlanAPI, []int{200, 201, 400, 404, 409, 422, 503}, []object{prefetchQuery, includeNextQuery, idea}, schema(object{"item_id": idSchema, "answer": stringSchema}, "item_id", "answer")},
		{"GET /api/v1/reviews/{id}", "Get a saved review and its judgment", nil, s.apiReviewGet, activePlanAPI, []int{200, 404}, nil, nil},
		{"POST /api/v1/reviews/{id}/explain", "Ask why a non-exact answer got its verdict", nil, s.apiExplain, activePlanAPI, []int{200, 404, 422, 503}, nil, nil},
		{"POST /api/v1/reviews/{id}/ask", "Ask a follow-up about a pending Almost or Incorrect review", nil, s.apiReviewAsk, activePlanAPI, []int{200, 400, 402, 404, 409, 422, 503}, nil, schema(object{"ask": object{"type": "string", "minLength": 1, "maxLength": 300}}, "ask")},
		{"GET /api/v1/feedback", "List your feedback (newest first, 5 per page, including optional base64 PNG; use next_before to continue)", nil, s.apiFeedbackList, bearerAPI, []int{200, 400}, []object{query("before", "Return submissions with IDs below this cursor.", idSchema)}, nil},
		{"POST /api/v1/feedback", "Save a feedback note with a page path, optional own card ref and optional base64 PNG (returns id)", nil, s.apiFeedbackAdd, bearerAPI, []int{201, 400, 404, 422}, nil, feedbackBody},
		{"GET /api/v1/stats", "Get library counts, scoped working set, learner-wide new card allowance and plan", nil, s.apiStats, bearerAPI, []int{200, 400, 404}, []object{idea}, nil},
		{"GET /api/v1/export", "Download the learner's data or cards", nil, s.apiExport, bearerAPI, []int{200}, []object{query("format", "Export format (default json).", enum("json", "md", "markdown", "csv"))}, nil},
	}
	for _, op := range s.curriculumOperations() {
		routes = append(routes, discoveryRoute{op.method + " " + apiRoot + op.path, op.description, nil, op.handler, activePlanAPI, op.codes, op.params, op.body})
	}
	return routes
}

func (s *Server) registerDiscovery(mux *http.ServeMux) {
	for _, route := range s.discoveryRoutes() {
		handler := route.handler // public routes and the legacy card-add handler
		if route.guarded != nil {
			handler = s.api(route.access == activePlanAPI, route.guarded)
		}
		mux.HandleFunc(route.pattern, handler) // ServeMux also routes HEAD to GET.
	}
}

func (s *Server) discoveryOrigin(r *http.Request) string {
	if s.BaseURL != "" {
		return strings.TrimRight(s.BaseURL, "/")
	}
	if s.App.Cfg.TestMode {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		return (&url.URL{Scheme: scheme, Host: r.Host}).String()
	}
	return "https://scry.mistystep.io"
}

var discoveryLinks = object{"index": indexPath, "llms": llmsPath, "openapi": openAPIPath, "health": healthPath, "skill": skillPath, "agent_capabilities": agentRoot + "/capabilities", "mcp": mcpPath}

func (s *Server) apiDiscovery(w http.ResponseWriter, r *http.Request) {
	w.Header().Add("Vary", "Accept")
	for _, field := range r.Header.Values("Accept") {
		for _, value := range strings.Split(field, ",") {
			media, params, err := mime.ParseMediaType(strings.TrimSpace(value))
			if err != nil || media != "text/html" {
				continue
			}
			q, err := strconv.ParseFloat(params["q"], 64)
			if params["q"] == "" || (err == nil && q > 0 && q <= 1) {
				http.Redirect(w, r, llmsPath, http.StatusFound)
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, discoveryLinks)
}

func quickstarts(origin string) string {
	return fmt.Sprintf(`## Quickstart (Bash; the token is not echoed)

export SCRY_URL='%s'
read -rsp 'Scry API token: ' SCRY_API_TOKEN; echo
export SCRY_API_TOKEN

### curl

curl -fsS -H "Authorization: Bearer $SCRY_API_TOKEN" "$SCRY_URL/api/v1/stats"

### scry-cli (with scry-cli on PATH)

scry-cli health
scry-cli stats --json
scry-cli --help
`, strings.ReplaceAll(origin, "'", `'"'"'`))
}

type statusDoc struct {
	code int
	text string
}

var statusDocs = []statusDoc{
	{200, "OK"}, {201, "Created"}, {302, "See the plain-text API guide"},
	{400, "Malformed request or query parameter"}, {401, "Missing, invalid or revoked token"},
	{402, "No active plan or study allowance exhausted"}, {404, "Resource not found in this library or on the starter shelf"},
	{409, "Study or idempotency conflict; may include the waiting card as current"},
	{413, "Recording exceeds the duration or byte limit"}, {415, "Expected a valid PCM WAV recording"},
	{422, "Validation failed; may include field"}, {429, "Recording would exceed the monthly speech budget"},
	{500, "Unexpected server error"}, {503, "Service unavailable (for grading: nothing recorded; retry the same answer)"},
}

func (s *Server) agentSkill(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodHead {
		fmt.Fprint(w, agentSkill.Markdown)
	}
}

func (s *Server) markdownIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodHead {
		return
	}
	fmt.Fprintf(w, `# Scry

Remember what matters in about five minutes a day. Scry uses active recall and
spaced repetition to ask what is due. Type or speak your answer and get an
immediate judgment with a one-line reason. Texts marked exact are checked
word for word. Your library and study history are private.

[Start a trial](/signup) · [Sign in](/signin)

- [API guide](%s)
- [OpenAPI description](%s)
`, llmsPath, openAPIPath)
	fmt.Fprint(w, "\n"+agentStudyGuide)
	fmt.Fprintln(w, "\nNative Streamable HTTP MCP is available at /mcp. The authenticated REST and MCP manifest is at /api/v1/agent/capabilities.")
}

func (s *Server) llms(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	origin := s.discoveryOrigin(r)
	fmt.Fprintf(w, "# Scry API\n\n> Private libraries and spaced-repetition study.\n\nBase URL: %s\n\n%s\n\n%s", origin, bearerHelp, quickstarts(origin))
	fmt.Fprint(w, "\n"+agentStudyGuide)
	fmt.Fprintln(w, "\nNative Streamable HTTP MCP is available at /mcp. The authenticated REST and MCP manifest is at /api/v1/agent/capabilities.")
	fmt.Fprintln(w, "\n## Agent Skill\n\n- [Scry Agent Skill](/skill.md): API, CLI, MCP and atomic card craft.")
	fmt.Fprintln(w, "\n## Public (no token; GET and HEAD)")
	for _, route := range s.discoveryRoutes() {
		if route.access == publicAPI {
			fmt.Fprintf(w, "- %s — %s\n", route.pattern, route.summary)
		}
	}
	fmt.Fprintln(w, "\n## Bearer token required\n\nAn active plan is required unless noted. Request and parameter schemas: /openapi.json.")
	for _, route := range s.discoveryRoutes() {
		if route.access == publicAPI {
			continue
		}
		note := ""
		if route.access == bearerAPI {
			note = " (any plan state)"
		}
		fmt.Fprintf(w, "- %s — %s%s\n", route.pattern, route.summary, note)
	}
	fmt.Fprintf(w, "\n## Requests and errors\n\n%s\nAPI errors use {\"error\": \"a human-readable message\"} and may include extra fields.\n", bodyHelp)
	for _, status := range statusDocs {
		fmt.Fprintf(w, "- %d: %s\n", status.code, status.text)
	}
	fmt.Fprintln(w, "\n"+rateHelp)
}

// Small JSON Schema/OpenAPI builders; no generated files or runtime dependencies.
type object = map[string]any

var (
	stringSchema = object{"type": "string"}
	idSchema     = object{"type": "integer", "format": "int64", "minimum": 1}
	cardFields   = object{"question": stringSchema, "answer": stringSchema, "idea": stringSchema, "exact": object{"type": "boolean"}}
	resource     = schema(object{"title": stringSchema, "kind": stringSchema, "url": stringSchema, "body": stringSchema})
	card         = schema(object{"question": stringSchema, "answer": stringSchema, "idea": stringSchema,
		"exact": object{"type": "boolean"}, "summary": stringSchema, "resources": array(resource), "ideaResources": array(resource),
		"relatedTags": array(stringSchema), "relatedIdeas": array(stringSchema),
		"sourceMaterialId": object{"type": "integer", "minimum": 1, "description": "ID of attached material from the named idea (the source for this card)."}}, "question", "answer", "idea")
	addCardsSchema = schema(object{"source": stringSchema, "items": object{"type": "array", "items": card, "minItems": 1, "maxItems": 50}}, "items")
)

func schema(properties object, required ...string) object {
	s := object{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

func array(items object) object { return object{"type": "array", "items": items} }

func enum(values ...string) object { return object{"type": "string", "enum": values} }

func query(name, description string, schema object) object {
	return object{"name": name, "in": "query", "description": description, "schema": schema}
}

func content(media string, schema object) object { return object{media: object{"schema": schema}} }

func (route discoveryRoute) operation(method, path string) object {
	parameters := append([]object(nil), route.query...)
	pathIDSchema := idSchema
	if strings.Contains(path, "/proposals/{id}/") {
		pathIDSchema = proposalIDSchema
	}
	if strings.HasPrefix(path, "/api/v1/items/{id}") {
		pathIDSchema = object{"oneOf": []object{idSchema, {"type": "string", "pattern": "^scry#[1-9][0-9]*$", "description": "URL-encode # as %23."}}}
	}
	for _, p := range []struct {
		name   string
		schema object
	}{{"id", pathIDSchema}, {"slug", stringSchema}} {
		if strings.Contains(path, "{"+p.name+"}") {
			parameters = append(parameters, object{"name": p.name, "in": "path", "required": true, "schema": p.schema})
		}
	}

	responses, codes := object{}, route.codes
	op := object{"summary": route.summary, "responses": responses}
	if len(parameters) > 0 {
		op["parameters"] = parameters
	}
	if route.access == publicAPI {
		op["security"] = []object{}
	} else {
		codes = append(append([]int(nil), codes...), 401, 500)
		if route.access == activePlanAPI {
			codes = append(codes, 402)
			op["description"] = "Requires an active plan."
		} else {
			op["description"] = "Works on any plan state."
		}
	}
	if path == studySpeechPath {
		op["requestBody"] = object{"required": true, "description": speechBodyHelp, "content": content("audio/wav", object{"type": "string", "format": "binary"})}
	} else if route.body != nil {
		op["requestBody"] = object{"required": true, "description": bodyHelp, "content": content(jsonType, route.body)}
	}
	for _, status := range statusDocs {
		code := status.code
		if !slices.Contains(codes, code) {
			continue
		}
		response := object{"description": status.text}
		switch {
		case code == 302:
			response["headers"] = object{"Location": object{"schema": object{"type": "string", "const": llmsPath}}}
		case method == "head": // HEAD has no response body.
		case code >= 400 && route.access != publicAPI:
			response["content"] = content(jsonType, object{"$ref": "#/components/schemas/Error"})
		case code == http.StatusCreated && (path == apiRoot+"/splits" || path == agentRoot+"/splits"):
			response["content"] = content(jsonType, schema(object{"id": idSchema}, "id"))
		case curriculumResponses[path] != nil:
			response["content"] = content(jsonType, curriculumResponses[path])
		case path == studySpeechPath:
			response["content"] = content(jsonType, schema(object{"text": stringSchema, "caught": object{"type": "boolean"}}, "text", "caught"))
		case path == studyBatchPath:
			response["content"] = content(jsonType, studyBatchResponse)
		case path == studyReviewPath:
			response["content"] = content(jsonType, schema(object{"review": studyReviewResult, "prefetch": studyBatchResponse}, "review"))
		case path == studyReviewsPath:
			response["content"] = content(jsonType, schema(object{"reviews": array(studyReviewResult), "prefetch": studyBatchResponse, "next_batch": studyBatchResponse}, "reviews"))
		case path == "/api/v1/reviews" && method == "post":
			response["content"] = content(jsonType, object{"type": "object", "properties": object{"prefetch": studyBatchResponse}})
		case path == "/api/v1/ideas" && method == "post" && code == http.StatusCreated:
			response["headers"] = object{"Location": object{"schema": stringSchema}}
			response["content"] = content(jsonType, conceptDetailSchema)
		case path == "/api/v1/ideas/{id}/study-fit" && code == http.StatusOK:
			response["content"] = content(jsonType, fitResponse)
		case path == "/api/v1/items/{id}/check" && code == http.StatusOK:
			response["content"] = content(jsonType, checkResponse)
		case path == "/api/v1/ideas/{id}/diagram" && method != "delete" && code == http.StatusOK:
			response["content"] = content(jsonType, diagramResponse)
		case path == "/api/v1/ideas/{id}" && (method == "get" || method == "patch") && code == http.StatusOK:
			response["content"] = content(jsonType, conceptDetailSchema)
		case path == "/api/v1/feedback" && code == http.StatusCreated:
			response["content"] = content(jsonType, schema(object{"id": idSchema}, "id"))
		case path == "/api/v1/feedback" && code == http.StatusOK:
			response["content"] = content(jsonType, feedbackListResponse)
		case path == llmsPath || path == skillPath || path == skillBundlePath:
			response["content"] = content("text/plain", stringSchema)
		case path == indexPath:
			response["content"] = content("text/markdown", stringSchema)
		default:
			c := content(jsonType, object{"type": "object"})
			if path == apiRoot {
				c = content(jsonType, object{"type": "object", "example": discoveryLinks})
			}
			if path == "/api/v1/export" {
				c["text/markdown"], c["text/csv"] = object{"schema": stringSchema}, object{"schema": stringSchema}
			}
			response["content"] = c
		}
		responses[strconv.Itoa(code)] = response
	}
	return op
}

func (s *Server) openAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", jsonType)
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	paths := map[string]object{}
	for _, route := range s.discoveryRoutes() {
		method, path, _ := strings.Cut(route.pattern, " ")
		if paths[path] == nil {
			paths[path] = object{}
		}
		paths[path][strings.ToLower(method)] = route.operation(strings.ToLower(method), path)
		if route.access == publicAPI && method == http.MethodGet {
			paths[path]["head"] = route.operation("head", path)
		}
	}
	origin := s.discoveryOrigin(r)
	doc := object{
		"openapi": "3.1.0",
		"info":    object{"title": "Scry API", "version": "1", "description": bearerHelp + "\n\n" + rateHelp + "\n\n" + quickstarts(origin) + "\n" + agentStudyGuide},
		"servers": []object{{"url": origin}}, "paths": paths, "externalDocs": object{"url": origin + llmsPath},
		"security": []object{{"bearerAuth": []string{}}},
		"components": object{
			"securitySchemes": object{"bearerAuth": object{"type": "http", "scheme": "bearer", "description": bearerHelp}},
			"schemas":         object{"Error": object{"type": "object", "required": []string{"error"}, "properties": object{"error": stringSchema}}},
		},
	}
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(doc)
}
