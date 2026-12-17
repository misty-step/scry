package web_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"scry/internal/repair"
	"scry/internal/store"
)

const splitQ = "Who wrote Middlemarch, and in which century was it published?"
const splitA = "George Eliot. The nineteenth century."

func TestStory_SPLIT1_FlagCheckAndConsent(t *testing.T) {
	const owner = "review-split@example.test"
	w, b, token := agentWorld(t, owner)
	us := w.lib(owner)
	id := w.addCards(token, "Reading", splitQ, splitA)[0]
	ref := fmt.Sprintf("scry#%d", id)
	budget := w.app.SplitBudget()
	rev := repair.Card{Question: splitQ, Answer: splitA}.Revision()
	page := b.mustGet("/study")
	has(t, page, rev, "Suggest a split", "data-split-ceiling")
	flag := map[string]any{"note": store.QuestionFlagPrefix + "Asks more than one thing", "card_ref": ref, "path": "/study"}
	send := func() {
		t.Helper()
		if code, raw := b.fb1Post("/settings/feedback", flag, true); code != 201 {
			t.Fatal(code, raw)
		}
	}
	send()
	if rows, e := us.Splits(ctx, id, 0); e != nil || len(rows) != 0 {
		t.Fatal("a report alone enqueued paid work", rows, e)
	}
	flag["split"] = map[string]any{"ceiling": budget - 1, "revision": rev}
	send()
	if rows, _ := us.Splits(ctx, id, 0); len(rows) != 0 {
		t.Fatal("changed ceiling accepted")
	}
	flag["split"] = map[string]any{"ceiling": budget, "revision": rev}
	send()
	send()
	if rows, _ := us.Splits(ctx, id, 0); len(rows) != 1 || rows[0].State != "queued" {
		t.Fatal(rows)
	}
	if err := w.app.WorkSplit(ctx); err != nil {
		t.Fatal(err)
	}
	page = b.mustGet("/settings/repairs")
	has(t, page, "Apply split", "Who wrote Middlemarch?", "George Eliot.", "The nineteenth century.")
	rows, _ := us.Splits(ctx, id, 0)
	if len(rows) != 1 || rows[0].State != "suggested" {
		t.Fatal(rows)
	}
	code, body := b.post("/settings/repairs", "action", "apply", "id", fmt.Sprint(rows[0].ID))
	if code != 409 {
		t.Fatal("changed card in study", code)
	}
	has(t, body, "Finish your study session")
	current, _ := us.Item(ctx, id)
	if current.Prompt != splitQ || current.Sched.Reps != 0 {
		t.Fatal("changed question or grade")
	}
	code, _ = b.post("/settings/repairs", "action", "skip", "id", fmt.Sprint(rows[0].ID))
	if code != 200 {
		t.Fatal(code)
	}
	has(t, b.mustGet("/settings/repairs"), "Dismissed")
	if stale, _ := b.post("/settings/repairs", "action", "auto", "generation", "0", "ceiling", fmt.Sprint(budget-1)); stale != 409 {
		t.Fatal("accepted stale pricing", stale)
	}
	b.post("/settings/repairs", "action", "auto", "generation", "0", "ceiling", fmt.Sprint(budget))
	cfg, _ := us.SplitSettings(ctx)
	if !cfg.Automatic || cfg.Remaining != 10 {
		t.Fatal(cfg)
	}
	b.post("/settings/repairs", "action", "stop", "generation", "1", "ceiling", fmt.Sprint(budget))
	cfg, _ = us.SplitSettings(ctx)
	if cfg.Automatic || cfg.Remaining != 0 {
		t.Fatal(cfg)
	}
}

func TestStory_SPLIT2_AgentAndBrowserParity(t *testing.T) {
	const owner = "split-owner@example.test"
	w, b, token := agentWorld(t, owner)
	_, other := s139Learner(t, w, "someone-else@example.test")
	call := func(method, path, auth, body string, want int) map[string]any {
		t.Helper()
		code, obj := w.api(method, "/api/v1"+path, auth, body)
		if code != want {
			t.Fatalf("%s %s %d: %v", method, path, code, obj)
		}
		return obj
	}
	id := w.addCards(token, "Reading", splitQ, splitA)[0]
	plan := call("GET", fmt.Sprintf("/plan?card_id=%d", id), token, "", 200)
	rev := plan["card"].(map[string]any)["revision"].(string)
	req := fmt.Sprintf(`{"card_id":%d,"revision":%q,"first":{"question":"Who wrote Middlemarch?","answer":"George Eliot."},"second":{"question":"When was Middlemarch published?","answer":"The nineteenth century."},"reason":"Author and date can be answered independently."}`, id, rev)
	call("POST", "/splits", other, req, 404)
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
	has(t, fmt.Sprint(tool("propose_split", req)), "structuredContent", "id")
	has(t, fmt.Sprint(tool("list_splits", "{}")), "suggested", "Eliot")
	n := call("GET", "/agent/splits", token, "", 200)["splits"].([]any)[0].(map[string]any)["id"]
	call("POST", "/splits", token, req, 409)
	call("GET", "/splits", token, "", 200)
	hasNot(t, fmt.Sprint(call("GET", "/agent/splits", other, "", 200)), "Eliot")
	has(t, b.mustGet("/settings/repairs"), "Suggested by agent:", "Apply split")
	path := fmt.Sprintf("/splits/%.0f/decisions", n)
	call("POST", path, other, `{"action":"apply"}`, 404)
	call("POST", path, token, `{"action":"auto"}`, 422)
	call("POST", path, token, `{"action":"apply"}`, 200)
	has(t, b.mustGet("/settings/repairs"), "Undo split", "Second card")
	has(t, fmt.Sprint(tool("decide_split", fmt.Sprintf(`{"id":%.0f,"action":"undo"}`, n))), "structuredContent")
	has(t, b.mustGet("/settings/repairs"), "Undone")
}
