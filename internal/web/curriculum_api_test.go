package web_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"scry/internal/cli"
)

// [PLAN-2] A suggested exercise can be answered with the goal revision alone.
func TestStory_PLAN2_DirectPracticeAPI(t *testing.T) {
	const email = "direct-api@example.com"
	w, b, token := agentWorld(t, email)
	id := w.addCards(token, "Economics", "What is opportunity cost?", "The best alternative given up.")[0]
	us := w.lib(email)
	if err := us.ScheduleAnalysis(ctx, 0, 0, w.app.CurriculumBudget(), 1, "Learner", w.now()); err != nil {
		t.Fatal(err)
	}
	if err := w.app.WorkCurriculum(ctx); err != nil {
		t.Fatal(err)
	}
	plan, err := us.PracticeChoices(ctx, w.now())
	if err != nil || len(plan.Suggestions) != 1 || plan.Suggestions[0].Card.ID != id {
		t.Fatal(err, plan)
	}
	p := plan.Suggestions[0]
	path := "/api/v1/proposals/" + p.ID + "/check"
	for _, request := range []struct {
		body string
		want int
	}{
		{`{"revision":0}`, 422},
		{`{"revision":0,"answer":"cost","check_id":"a"}`, 422},
		{`{"revision":1,"answer":"cost"}`, 409},
		{`{"revision":0,"answer":"cost"}`, 200},
	} {
		status, out := w.api("POST", path, token, request.body)
		if status != request.want {
			t.Fatalf("%s got %d: %v", request.body, status, out)
		}
		if status == 200 {
			has(t, fmt.Sprint(out), p.Answer, p.Question)
		}
	}
	has(t, b.mustGet("/plan/"+p.ID+"/result"), p.Answer)
	other, _ := s139Learner(t, w, "other-direct@example.com")
	if status, _ := other.get("/plan/" + p.ID + "/result"); status != 404 {
		t.Fatalf("result crossed accounts: %d", status)
	}
}

func TestStory_PLAN2_CurriculumAPI(t *testing.T) {
	w := newWorld(t)
	_, token := s139Learner(t, w, "planner-api@example.com")
	_, other := s139Learner(t, w, "another-planner@example.com")
	call := func(method, path, auth, body string, want int) map[string]any {
		t.Helper()
		code, out := w.api(method, "/api/v1"+path, auth, body)
		if code != want || out == nil {
			t.Fatalf("%s %s got %d want %d: %v", method, path, code, want, out)
		}
		return out
	}
	for _, path := range []string{"/plan", "/history", "/agent/plan", "/agent/history"} {
		call("GET", path, "", "", 401)
	}
	for _, path := range []string{"/plan?card_id=0", "/plan?card_id=2&card_id=3", "/history?limit=201", "/history?after=-1", "/history?item_id=bad", "/history?extra=yes"} {
		call("GET", path, token, "", 400)
	}
	id := int(call("POST", "/agent/cards", token, `{"question":"What is opportunity cost?","answer":"Initial key.","idea":"Tradeoffs"}`, 201)["id"].(float64))
	path := fmt.Sprintf("/plan?card_id=%d", id)
	plan := call("GET", path, token, "", 200)
	hasNot(t, fmt.Sprint(plan), "Initial key.")
	cardRev := plan["card"].(map[string]any)["revision"].(string)
	call("GET", path, other, "", 404)
	proposal := fmt.Sprintf(`{"revision":%q,"card_id":%d,"kind":"check","title":"Free tickets","reason":"This question tests a definition.","counterpoint":"The definition alone might be enough.","question":"You attend a free concert instead of a film. What did you give up?","answer":"Value of watching the film.","lesson":"Tickets can be free yet still take your time.","followup":"Try three options next."}`, cardRev, id)
	call("POST", "/proposals", other, proposal, 404)
	call("POST", "/proposals", token, strings.Replace(proposal, cardRev, strings.Repeat("0", 32), 1), 409)
	call("POST", "/proposals", token, strings.Replace(proposal, "Free tickets", "", 1), 422)
	call("POST", "/proposals", token, proposal+" {}", 400)
	p := call("POST", "/proposals", token, proposal, 201)["proposal"].(map[string]any)
	uid := p["id"].(string)
	assertHidden := func(m map[string]any) {
		t.Helper()
		has(t, fmt.Sprint(m), "agent:session miner", "Free tickets")
		hasNot(t, fmt.Sprint(m), "Initial key.", "Value of watching", "Tickets can be", "three options", token)
	}
	assertHidden(p)
	assertHidden(call("GET", "/agent/plan", token, "", 200))
	decide := "/proposals/" + uid + "/decisions"
	check := "/proposals/" + uid + "/check"
	call("POST", "/proposals/bad/decisions", token, `{"action":"skip","revision":0}`, 404)
	call("POST", decide, token, `{"action":"apply"}`, 422)
	call("POST", decide, token, `{"action":"apply","revision":2}`, 409)
	call("POST", decide, token, `{"action":"skip","revision":0,"replace":"bad"}`, 422)
	call("POST", decide, token, `{"action":"skip","revision":0}`, 200)
	call("POST", decide, token, `{"action":"undo","revision":0}`, 200)
	call("POST", check, token, `{}`, 404)
	// Use the exact ID from REST over MCP, including an invalid path.
	tool := func(name, args string) map[string]any {
		t.Helper()
		body := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, name, args)
		req, _ := http.NewRequest("POST", w.srv.URL+"/mcp", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, e := w.srv.Client().Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer resp.Body.Close()
		var got map[string]any
		if e := json.NewDecoder(resp.Body).Decode(&got); e != nil {
			t.Fatal(e)
		}
		return got
	}
	has(t, fmt.Sprint(tool("decide_proposal", `{"id":"../bad","revision":0,"action":"apply"}`)), "-32602")
	res := tool("decide_proposal", fmt.Sprintf(`{"id":%q,"revision":0,"action":"apply"}`, uid))
	assertHidden(res)
	has(t, fmt.Sprint(res), "planned")
	call("POST", check, other, `{}`, 404)
	call("POST", check, token, `{"answer":"abc"}`, 422)
	call("POST", check, token, `{"check_id":""}`, 422)
	call("POST", check, token, `{"check_id":"wrong","answer":"film"}`, 409)
	ask := tool("check_proposal", fmt.Sprintf(`{"id":%q}`, uid))
	has(t, fmt.Sprint(ask), "check_id", uid, "concert")
	hasNot(t, fmt.Sprint(ask), "Value of watching", "three options")
	judged := w.model.judgeCalls()
	body := fmt.Sprintf(`{"check_id":%q,"answer":"The film."}`, uid)
	for range 2 {
		checked := call("POST", check, token, body, 200)
		has(t, fmt.Sprint(checked), "Value of watching", "Tickets can be", "three options")
	}
	if w.model.judgeCalls() != judged+1 {
		t.Fatal("practice replay graded twice")
	}
	call("POST", check, token, strings.ReplaceAll(body, "The film.", "Changed."), 409)
	after := call("GET", "/plan", token, "", 200)
	if after["planned"] != nil || after["reviews"] != float64(0) {
		t.Fatalf("scored practice: %v", after)
	}
	has(t, fmt.Sprint(after["recent"]), "practiced")
	filter := fmt.Sprintf("/history?item_id=%d&limit=1", id)
	page := call("GET", filter, token, "", 200)
	if len(page["events"].([]any)) != 1 || page["next_after"] == float64(0) {
		t.Fatalf("history: %v", page)
	}
	empty := call("GET", filter, other, "", 200)
	if len(empty["events"].([]any)) != 0 {
		t.Fatal("history leaked")
	}
	next := call("GET", filter+fmt.Sprintf("&after=%.0f", page["next_after"]), token, "", 200)
	hasNot(t, fmt.Sprint(next), "The film.", "Initial key.", "Value of watching")
	if len(next["events"].([]any)) != 0 && next["next_after"].(float64) <= page["next_after"].(float64) {
		t.Fatal("cursor failed to advance")
	}
}

func TestStory_PLAN1_CurriculumAPIAllowance(t *testing.T) {
	w := newWorld(t)
	_, token := s139Learner(t, w, "planner-runs@example.com")
	run := func(body string, want int, args ...string) map[string]any {
		t.Helper()
		var out, errs bytes.Buffer
		env := map[string]string{"SCRY_URL": w.srv.URL, "SCRY_API_TOKEN": token}
		got := cli.Run(cli.Env{Args: append([]string{"--json"}, args...), Getenv: func(k string) string { return env[k] }, Stdin: strings.NewReader(body), Stdout: &out, Stderr: &errs})
		if got != want {
			t.Fatalf("cli %v got %d, want %d. %s %s", args, got, want, out.String(), errs.String())
		}
		if want != 0 {
			return nil
		}
		var result map[string]any
		if err := json.Unmarshal(out.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	added := run("", 0, "items", "add", "--question", "What is opportunity cost?", "--answer", "The value of the best alternative.", "--idea", "Economics")
	id := fmt.Sprint(added["ids"].([]any)[0])
	run("", 0, "history", "--after", "0", "--item", id, "--limit", "20")
	plan := run("", 0, "plan", "--card", id)
	ceiling := int64(plan["ceiling_micros"].(float64))
	if ceiling != w.app.CurriculumBudget() {
		t.Fatal("inaccurate ceiling")
	}
	run(`{"revision":0,"focus":"apply"}`, cli.ExitRefused, "plan", "goals")
	run(`{"revision":null,"focus":"apply","goal":"x"}`, cli.ExitRefused, "plan", "goals")
	run(`{"revision":0,"focus":"apply","goal":"Compare tradeoffs"}`, 0, "plan", "goals")
	run(`{"revision":0,"focus":"apply","goal":"Outdated"}`, cli.ExitRefused, "plan", "goals")
	body := func(n, b int, c int64) string {
		return fmt.Sprintf(`{"revision":1,"run":%d,"batches":%d,"ceiling_micros":%d}`, n, b, c)
	}
	run(body(0, 1, ceiling+1), cli.ExitRefused, "plan", "runs")
	run(body(0, 101, ceiling), cli.ExitRefused, "plan", "runs")
	run(body(0, 2, ceiling), 0, "plan", "runs")
	run(body(0, 2, ceiling), cli.ExitRefused, "plan", "runs")
	run(body(1, 0, ceiling), 0, "plan", "runs")
	if err := w.app.WorkCurriculum(t.Context()); err != nil {
		t.Fatal(err)
	}
	stopped := run("", 0, "plan")
	if stopped["analyzed"] != float64(0) {
		t.Fatal("ran a stopped batch")
	}
	run(body(2, 1, ceiling), 0, "plan", "runs")
	if err := w.app.WorkCurriculum(t.Context()); err != nil {
		t.Fatal(err)
	}
	done := run("", 0, "plan")
	if done["analyzed"] != float64(1) {
		t.Fatalf("missing batch: %v", done)
	}
	has(t, fmt.Sprint(done), "One free evening", "Compare tradeoffs", "complete")
	hasNot(t, fmt.Sprint(done), "value of attending", "Even free tickets")
	prop := done["suggestions"].([]any)[0].(map[string]any)["id"].(string)
	run(`{"action":"apply","revision":1}`, 0, "proposals", prop, "decisions")
	check := run("{}", 0, "proposals", prop, "check")
	has(t, fmt.Sprint(check), "concert")
	hasNot(t, fmt.Sprint(check), "value of attending")
}
