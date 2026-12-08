package web_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"scry/internal/ai"
)

type visualSpy struct {
	calls  atomic.Int64
	inputs chan ai.ImageRequest
	wait   chan struct{}
}

func (*visualSpy) EstimateCostCents() int64 { return 4 }

func (g *visualSpy) Generate(ctx context.Context, req ai.ImageRequest) (ai.ImageResult, error) {
	if g.calls.Add(1) == 1 && g.wait != nil {
		g.inputs <- req
		<-g.wait
	} else {
		g.inputs <- req
	}
	out, err := (ai.FakeImageGenerator{}).Generate(ctx, req)
	cost := int64(35000)
	out.CostMicros = &cost
	return out, err
}

func visualCard(t *testing.T, w *world, token, prompt string) int64 {
	t.Helper()
	code, out := w.api("POST", agentAPI+"/cards", token, fmt.Sprintf(`{"question":%q,"answer":"Krebs cycle","idea":"Systems"}`, prompt))
	if code != 201 {
		t.Fatalf("create card: %d %v", code, out)
	}
	return int64(out["id"].(float64))
}

func visualAttachment(t *testing.T, out map[string]any) map[string]any {
	t.Helper()
	views, ok := out["visual_aids"].([]any)
	if !ok || len(views) != 1 {
		t.Fatalf("expected one visual attachment: %v", out)
	}
	return views[0].(map[string]any)
}

func visualGET(t *testing.T, w *world, client *http.Client, token, path string, want int) []byte {
	t.Helper()
	req, err := http.NewRequest("GET", w.srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != want {
		t.Fatalf("media %s got %d, want %d: %s (%v)", path, resp.StatusCode, want, raw, err)
	}
	if want == http.StatusOK {
		if resp.Header.Get("Content-Type") != "image/png" || resp.Header.Get("X-Content-Type-Options") != "nosniff" ||
			!strings.Contains(resp.Header.Get("Content-Security-Policy"), "img-src 'self' data:;") ||
			!strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
			t.Fatalf("incorrect media headers: %v", resp.Header)
		}
		im, err := png.Decode(bytes.NewReader(raw))
		if err != nil || !bytes.HasPrefix(raw, []byte("\x89PNG\r\n\x1a\n")) || im.Bounds().Dx() == 0 {
			t.Fatalf("invalid PNG: %v", err)
		}
	}
	return raw
}

func TestVisualGenerationConcurrentRetryEditAndMCP(t *testing.T) {
	w := newWorld(t)
	spy := &visualSpy{inputs: make(chan ai.ImageRequest, 4), wait: make(chan struct{})}
	w.app.ImageGenerator = spy
	_, token := s139Learner(t, w, "visual-author@example.com")
	card := visualCard(t, w, token, "What process is illustrated?")
	path := fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, card)
	const payload = `{"prompt":"Draw the labeled cycle.", "alt_text":"Three labeled boxes connected by arrows."}`
	type result struct {
		code int
		body map[string]any
	}
	results := make(chan result, 2)
	send := func() {
		code, out := w.api("POST", path, token, payload)
		results <- result{code, out}
	}
	go send()
	<-spy.inputs
	go send()
	close(spy.wait)
	first, second := <-results, <-results
	code, retry := w.api("POST", path, token, payload)
	if first.code != 201 || second.code != 201 || code != 201 || spy.calls.Load() != 1 {
		t.Fatalf("concurrent/retry generation: %v, %v, %d %v, %d calls", first, second, code, retry, spy.calls.Load())
	}
	initial := visualAttachment(t, first.body)
	if visualAttachment(t, second.body)["id"] != initial["id"] || visualAttachment(t, retry)["id"] != initial["id"] {
		t.Fatal("identical requests returned different attachment IDs")
	}
	cachedCard := visualCard(t, w, token, "Name the process.")
	code, cached := w.api("POST", fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, cachedCard), token, payload)
	if code != 201 || visualAttachment(t, cached)["id"] == initial["id"] || spy.calls.Load() != 1 {
		t.Fatalf("cross-card reuse lost cache or attachment isolation: %d %v", code, cached)
	}
	original := visualGET(t, w, http.DefaultClient, token, initial["url"].(string), 200)
	source := int64(initial["id"].(float64))
	args := fmt.Sprintf(`"prompt":"Change the center highlight.","alt_text":"Three linked boxes with a highlighted center.","edit_source":%d,"layers":[%d]`, source, source)
	req, err := http.NewRequest("POST", w.srv.URL+"/mcp", strings.NewReader(fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"generate_visual_aid","arguments":{"id":%d,%s}}}`, card, args)))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var rpc map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&rpc); err != nil || resp.StatusCode != 200 || rpc["result"] == nil {
		t.Fatalf("MCP edit: %d %v %v", resp.StatusCode, rpc, err)
	}
	revision := visualAttachment(t, rpc["result"].(map[string]any)["structuredContent"].(map[string]any))
	edit := <-spy.inputs
	if len(edit.Images) != 2 || !bytes.Equal(original, edit.Images[0]) || !bytes.Equal(original, edit.Images[1]) || revision["id"] == initial["id"] {
		t.Fatal("edit source/layer or attachment identity is incorrect")
	}
	code, retry = w.api("POST", path, token, "{"+args+"}")
	if code != 201 || visualAttachment(t, retry)["id"] != revision["id"] || spy.calls.Load() != 2 {
		t.Fatalf("edit retry: %d %v, %d calls", code, retry, spy.calls.Load())
	}
	var jobs, spend int64
	if err := w.store.DB().QueryRow(`SELECT count(*), coalesce(sum(settled_cost_micros), 0) FROM visual_image_jobs`).Scan(&jobs, &spend); err != nil || jobs != 2 || spend != 70000 {
		t.Fatalf("settled spend: jobs %d, spend %d, err %v", jobs, spend, err)
	}
}

const visualQuizPayload = `{"role":"quiz_front","prompt":"Draw three connected boxes with no lettering.","alt_text":"Three connected boxes with the middle box highlighted.","reveal_prompt":"Label the process Krebs cycle.","reveal_alt_text":"The diagram labels the linked stages of the Krebs cycle."}`

func TestVisualD187BudgetCapBeforeAnyQuizDispatch(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.ImageBudgetCapCents = 7
	spy := &visualSpy{inputs: make(chan ai.ImageRequest, 4)}
	w.app.ImageGenerator = spy
	_, token := s139Learner(t, w, "visual-cap@example.com")
	id := visualCard(t, w, token, "What is illustrated?")
	path := fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, id)
	code, out := w.api("POST", path, token, visualQuizPayload)
	if code != 402 || spy.calls.Load() != 0 {
		t.Fatalf("over-cap quiz: %d %v, %d provider calls", code, out, spy.calls.Load())
	}
	var jobs int
	if err := w.store.DB().QueryRow(`SELECT count(*) FROM visual_image_jobs`).Scan(&jobs); err != nil || jobs != 0 {
		t.Fatalf("over-cap request created %d jobs: %v", jobs, err)
	}
}

func TestVisualQuizStudySpoilerGuardAndPNGDelivery(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "visual-quiz@example.com")
	_, other := s139Learner(t, w, "visual-other@example.com")
	card := visualCard(t, w, token, "Identify the illustrated Krebs cycle.")
	path := fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, card)
	code, denied := w.api("POST", path, other, visualQuizPayload)
	if code != 404 {
		t.Fatalf("foreign attachment: %d %v", code, denied)
	}
	code, out := w.api("POST", path, token, visualQuizPayload)
	if code != 201 {
		t.Fatalf("quiz generation: %d %v", code, out)
	}
	front := visualAttachment(t, out)
	frontURL := front["url"].(string)
	var revealID int64
	if err := w.store.DB().QueryRow(`SELECT id FROM card_visual_aids WHERE card_id = ? AND role = 'quiz_reveal'`, card).Scan(&revealID); err != nil {
		t.Fatal(err)
	}
	revealURL := "/api/v1/visual-aids/" + strconv.FormatInt(revealID, 10) + "/image"
	hasNot(t, fmt.Sprint(out), revealURL, "quiz_reveal", "Krebs cycle")
	visualGET(t, w, b.c, "", revealURL, 404)
	visualGET(t, w, http.DefaultClient, other, frontURL, 404)
	visualGET(t, w, http.DefaultClient, "", frontURL, 401)
	code, due := w.api("GET", agentAPI+"/study/next", token, "")
	if code != 200 || due["current"] == nil {
		t.Fatalf("no Study prompt: %d %v", code, due)
	}
	serialized, _ := json.Marshal(due)
	has(t, string(serialized), frontURL, "quiz_front", "middle box highlighted")
	hasNot(t, string(serialized), revealURL, "quiz_reveal", "Krebs cycle")
	page := b.mustGet("/study")
	has(t, page, frontURL, `alt="Three connected boxes with the middle box highlighted."`)
	hasNot(t, page, revealURL, "quiz_reveal", "Krebs cycle")
	frontPNG := visualGET(t, w, b.c, "", frontURL, 200)
	visualGET(t, w, http.DefaultClient, token, revealURL, 404)
	before := w.model.judgeCalls()
	code, review := w.api("POST", agentAPI+"/study/review", token, fmt.Sprintf(`{"item_id":%d,"answer":"Krebs cycle"}`, card))
	if code != 201 || review["expected"] != "Krebs cycle" || w.model.judgeCalls() != before+1 {
		t.Fatalf("review: %d %v", code, review)
	}
	has(t, fmt.Sprint(visualAttachment(t, review)), revealURL, "quiz_reveal", "Krebs cycle")
	page = b.mustGet("/study?on=1")
	has(t, page, revealURL, "Krebs cycle", `data-visual-role="quiz_reveal"`)
	revealPNG := visualGET(t, w, http.DefaultClient, token, revealURL, 200)
	if bytes.Equal(frontPNG, revealPNG) {
		t.Fatal("front and reveal are the same image")
	}
	visualGET(t, w, http.DefaultClient, other, revealURL, 404)
	w.api("GET", agentAPI+"/study/next", token, "")
	visualGET(t, w, http.DefaultClient, token, revealURL, 404)
}

func TestVisualBrowserSmoke(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 with Chrome, a display, and npm ci in scripts/")
	}
	w := newWorld(t)
	b, token := s139Learner(t, w, "visual-browser@example.com")
	cmd := exec.Command("node", "../../scripts/visual-aids-smoke.cjs", w.srv.URL)
	cmd.Env = append(os.Environ(), "SCRY_VISUAL_TEST_SESSION="+b.cookie(), "SCRY_VISUAL_TEST_TOKEN="+token)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("headed Chrome: %v\n%s", err, out)
	}
	t.Log(string(out))
}
