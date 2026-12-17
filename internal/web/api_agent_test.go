package web_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
)

const agentAPI = "/api/v1/agent"

func TestAX6_AgentRESTCoreWorkflow(t *testing.T) {
	w := newWorld(t)
	_, token := s139Learner(t, w, "agent-rest@example.com")
	_, other := s139Learner(t, w, "agent-other@example.com")
	call := func(method, path, auth, body string, want int) map[string]any {
		t.Helper()
		status, out := w.api(method, agentAPI+path, auth, body)
		if status != want {
			t.Fatalf("%s %s got %d, want %d: %v", method, path, status, want, out)
		}
		return out
	}
	for _, path := range []string{"/decks", "/cards", "/study/due", "/stats", "/capabilities"} {
		call("GET", path, "", "", 401)
	}
	spec := call("GET", "/capabilities", token, "", 200)
	if spec["openapi"] != "3.1.0" || len(spec["x-mcp"].(map[string]any)["tools"].([]any)) != 25 {
		t.Fatalf("capabilities: %v", spec)
	}
	card := call("POST", "/cards", token, fmt.Sprintf(`{"question":%q,"answer":%q,"idea":"Learning Science"}`, ericssonPrompt, ericssonAnswer), 201)
	id := int64(card["id"].(float64))
	path := fmt.Sprintf("/cards/%d", id)
	review := fmt.Sprintf(`{"item_id":%d,"answer":"idk"}`, id)
	tutor := fmt.Sprintf(`{"card_id":%d,"answer":"idk"}`, id)
	call("GET", "/decks", token, "", 200)
	if got := call("GET", "/cards?q=Ericsson", token, "", 200)["total"]; got != float64(1) {
		t.Fatalf("search total: %v", got)
	}
	if got := call("GET", "/cards?q=Ericsson", other, "", 200)["total"]; got != float64(0) {
		t.Fatalf("card leaked into another library: %v", got)
	}
	call("GET", "/stats", token, "", 200)
	call("PATCH", path, other, `{"answer":"stolen"}`, 404)
	call("POST", path+"/snooze", other, "", 404)
	call("DELETE", path, other, "", 404)
	call("POST", "/tutor", other, tutor, 404)
	call("POST", "/study/review", other, review, 404)
	call("POST", "/cards", token, `{"question":"x","answer":null,"idea":"X"}`, 400)
	due := call("GET", "/study/due", token, "", 200)
	if due["current"] == nil {
		t.Fatal("no current card")
	}
	calls := w.model.judgeCalls()
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: tutorRubric}}
	out := call("POST", "/study/review", token, review, 201)
	graded := out["review"].(map[string]any)
	if graded["verdict"] != "incorrect" || graded["reason"] == "" || strings.Contains(fmt.Sprint(out), "The answer gets the concept wrong") {
		t.Fatalf("review feedback: %v", out)
	}
	out = call("POST", "/study/review", token, review, 200)
	if out["already_reviewed"] != true || w.model.judgeCalls() != calls+1 || strings.Contains(fmt.Sprint(out), tutorRubric) {
		t.Fatalf("review retry: %v", out)
	}
	out = call("POST", "/tutor", token, tutor, 200)
	has(t, fmt.Sprint(out), "You skipped this one", ericssonAnswer, "violin teacher", "10.1037/0033-295X.100.3.363")
	hasNot(t, fmt.Sprint(out), "rubric", "Dunlosky", "Misses[0]")
	call("PATCH", path, token, `{"answer":"Target a weakness and adjust using feedback."}`, 200)
	call("POST", path+"/snooze", token, "", 200)
	call("DELETE", path, token, "", 200)
	call("POST", "/tutor", token, tutor, 404)
}

func TestAX6_AgentMCPHandshakeToolsAndIsolation(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "agent-mcp@example.com")
	_, other := s139Learner(t, w, "agent-mcp-other@example.com")
	send := func(auth, body string, want int) map[string]any {
		t.Helper()
		req, err := http.NewRequest("POST", w.srv.URL+"/mcp", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if auth != "" {
			req.Header.Set("Authorization", "Bearer "+auth)
		}
		resp, err := w.srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var got map[string]any
		if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		code := resp.StatusCode
		if code != want {
			t.Fatalf("MCP got %d, want %d: %v", code, want, got)
		}
		return got
	}
	rpc := func(method, params string) string {
		return fmt.Sprintf(`{"jsonrpc":"2.0","id":"request-1","method":%q,"params":%s}`, method, params)
	}
	tool := func(auth, name, args string) map[string]any {
		t.Helper()
		return send(auth, rpc("tools/call", fmt.Sprintf(`{"name":%q,"arguments":%s}`, name, args)), 200)
	}
	send("", rpc("tools/list", "{}"), 401)
	send("scry_invalid", rpc("tools/list", "{}"), 401)
	init := send(token, rpc("initialize", `{"protocolVersion":"unknown"}`), 200)
	has(t, fmt.Sprint(init), "2025-11-25", "request-1", "jsonrpc:2.0")
	req, _ := http.NewRequest("POST", w.srv.URL+"/mcp", strings.NewReader(`{"jsonrpc":"2.0","method":"notifications/initialized"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	code, body := b.do(req)
	if code != 202 || body != "" {
		t.Fatalf("notification: %d %q", code, body)
	}
	req.Header.Set("Origin", "https://evil.example")
	req.Body, _ = req.GetBody()
	if code, _ := b.do(req); code != 403 {
		t.Fatalf("cross-origin MCP status: %d", code)
	}
	list := send(token, rpc("tools/list", "{}"), 200)
	spec := list["result"].(map[string]any)["tools"].([]any)
	if len(spec) != 25 {
		t.Fatalf("wrong MCP tool count: %v", list)
	}
	for _, name := range []string{"list_decks", "list_cards", "search_cards", "get_due_cards", "get_next_study_card", "generate_visual_aid", "create_card", "update_card", "snooze_card", "delete_card", "submit_review", "ask_tutor", "get_stats", "study_fit", "lesson_check", "get_plan", "get_history", "set_goal", "schedule_analysis", "propose_change", "decide_proposal", "check_proposal", "list_splits", "propose_split", "decide_split"} {
		has(t, fmt.Sprint(spec), "name:"+name, "additionalProperties:false")
	}
	for _, malformed := range []struct{ body, code string }{{"{", "-32700"}, {"[]", "-32600"}, {rpc("unknown", "{}"), "-32601"}, {rpc("tools/list", "null"), "-32602"}} {
		has(t, fmt.Sprint(send(token, malformed.body, 200)), "code:"+malformed.code)
	}
	for _, args := range []string{`{"question":"q","answer":null,"idea":"Idea"}`, `{"question":12}`, `{"question":"q","answer":"a","idea":"Idea","unexpected":true}`} {
		has(t, fmt.Sprint(tool(token, "create_card", args)), "code:-32602")
	}
	created := tool(token, "create_card", `{"question":"Say hello","answer":"Hello","idea":"Greetings","exact":true}`)
	if created["result"] == nil {
		t.Fatalf("MCP create: %v", created)
	}
	content := func(out map[string]any) map[string]any {
		t.Helper()
		if out["result"] == nil {
			t.Fatalf("expected tool result: %v", out)
		}
		return out["result"].(map[string]any)["structuredContent"].(map[string]any)
	}
	id := int64(content(created)["id"].(float64))
	card := fmt.Sprintf(`{"id":%d}`, id)
	has(t, fmt.Sprint(tool(other, "delete_card", card)), "isError:true", "status:404")
	has(t, fmt.Sprint(tool(token, "list_decks", "{}")), "Greetings")
	has(t, fmt.Sprint(tool(token, "search_cards", `{"q":"Say hello"}`)), "Say hello", "total:1")
	due := content(tool(token, "get_due_cards", "{}"))
	if current, ok := due["current"].(map[string]any); !ok || current["id"] != float64(id) || current["answer"] != nil {
		t.Fatalf("spoiler-safe due response: %v", due)
	}
	graded := tool(token, "submit_review", fmt.Sprintf(`{"item_id":%d,"answer":"Hello"}`, id))
	has(t, fmt.Sprint(graded), "judge", "exact", "correct")
	has(t, fmt.Sprint(tool(token, "ask_tutor", fmt.Sprintf(`{"card_id":%d,"answer":"?"}`, id))), "You skipped this one")
	has(t, fmt.Sprint(tool(token, "update_card", fmt.Sprintf(`{"id":%d,"question":"Greet someone"}`, id))), "Greet someone")
	has(t, fmt.Sprint(tool(token, "snooze_card", card)), "snoozed:true")
	has(t, fmt.Sprint(tool(token, "get_stats", "{}")), "library")
	if out := tool(token, "delete_card", card); out["result"].(map[string]any)["isError"] == true {
		t.Fatalf("MCP delete: %v", out)
	}
	lessonCard := content(tool(token, "create_card", `{"question":"What does a barometer measure?","answer":"Air pressure.","idea":"Weather"}`))
	lessonID := int64(lessonCard["id"].(float64))
	lessonItem, err := w.lib("agent-mcp@example.com").Item(ctx, lessonID)
	if err != nil {
		t.Fatal(err)
	}
	fit := content(tool(token, "study_fit", fmt.Sprintf(`{"id":%d}`, lessonItem.IdeaID)))
	if num(fit["unseen"]) != 1 || fit["next"] != nil {
		t.Fatalf("MCP study fit: %v", fit)
	}
	ask := content(tool(token, "lesson_check", fmt.Sprintf(`{"id":%d}`, lessonID)))
	hasNot(t, fmt.Sprint(ask), "Air pressure.")
	checked := content(tool(token, "lesson_check", fmt.Sprintf(`{"id":%d,"check_id":%q,"answer":"Atmospheric pressure."}`, lessonID, ask["check_id"])))
	has(t, fmt.Sprint(checked), "Air pressure.", "verdict")
	leak := send(token, strings.Replace(rpc("ping", "{}"), "request-1", token, 1), 200)
	hasNot(t, fmt.Sprint(leak), token)
	hasNot(t, w.logs.String(), token, other)
	tokens, err := w.lib("agent-mcp@example.com").Tokens(ctx)
	if err != nil || len(tokens) != 1 {
		t.Fatalf("tokens: %v %v", tokens, err)
	}
	if err := w.lib("agent-mcp@example.com").RevokeToken(ctx, tokens[0].ID, w.now()); err != nil {
		t.Fatal(err)
	}
	send(token, rpc("tools/list", "{}"), 401)
}

func TestAX6_AgentSessionAndCSRF(t *testing.T) {
	w := newWorld(t)
	b, _ := s139Learner(t, w, "agent-session@example.com")
	b.mustGet(agentAPI + "/decks")
	for _, path := range []string{agentAPI + "/cards", "/mcp"} {
		payload := `{"question":"What is two plus two?","answer":"Four","idea":"Math"}`
		want := 201
		if path == "/mcp" {
			payload = `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`
			want = 200
		}
		req, _ := http.NewRequest("POST", w.srv.URL+path, strings.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		if code, body := b.do(req); code != 403 || !json.Valid([]byte(body)) {
			t.Fatalf("missing CSRF on %s: %d %q", path, code, body)
		}
		req.Body, _ = req.GetBody()
		req.Header.Set("X-CSRF-Token", b.csrf)
		if code, body := b.do(req); code != want {
			t.Fatalf("session call on %s: %d %q", path, code, body)
		}
		req.Body = io.NopCloser(strings.NewReader(payload))
		req.Header.Set("Authorization", "Bearer scry_invalid")
		if code, body := b.do(req); code != 401 || strings.Contains(body, "scry_invalid") {
			t.Fatalf("invalid bearer with session on %s: %d %q", path, code, body)
		}
	}
}

func TestAX6_AgentPlanGate(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "agent-expired@example.com"
	b.signUpNoCard(email)
	token, err := w.app.CreateAgentToken(ctx, w.user(email).ID, "expired")
	if err != nil {
		t.Fatal(err)
	}
	w.advance(8 * 24 * time.Hour)
	for _, test := range []struct {
		method, path string
		want         int
	}{
		{"GET", "/decks", 402}, {"GET", "/cards", 402}, {"GET", "/study/due", 402},
		{"POST", "/cards", 402}, {"PATCH", "/cards/1", 402}, {"POST", "/cards/1/snooze", 402},
		{"DELETE", "/cards/1", 402}, {"POST", "/study/review", 402}, {"POST", "/tutor", 402},
		{"GET", "/capabilities", 200}, {"GET", "/stats", 200},
	} {
		if code, out := w.api(test.method, agentAPI+test.path, token, "{}"); code != test.want {
			t.Errorf("%s %s got %d, want %d: %v", test.method, test.path, code, test.want, out)
		}
	}
}
