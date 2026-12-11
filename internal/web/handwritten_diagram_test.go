package web_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// figureOf returns the step-diagram figure's markup on a page.
func figureOf(t *testing.T, page string) string {
	t.Helper()
	start := strings.Index(page, `<figure class="diagram"`)
	if start < 0 {
		t.Fatal("no step diagram on the page")
	}
	end := strings.Index(page[start:], "</figure>")
	return page[start : start+end]
}

// The diagram's words and controls are server-rendered: stops, transport,
// tabular counter, one live caption line, the escaped JSON spec, and no
// inline style (Scry's CSP has no style-src 'unsafe-inline').
func checkFigure(t *testing.T, fig, id string, steps int) {
	t.Helper()
	has(t, fig, `data-diagram-id="`+id+`"`, `data-diagram-prev`, `data-diagram-play`, `data-diagram-next`, `data-diagram-replay`,
		`aria-keyshortcuts="ArrowLeft"`, `aria-keyshortcuts="ArrowRight"`, `aria-keyshortcuts="Space"`,
		`class="meta diagram-count" data-diagram-count aria-hidden="true"><span data-diagram-now>1</span> / `+strconv.Itoa(steps),
		`aria-live="polite"`, `<script type="application/json" data-diagram-spec>`, `data-rough-src="/static/rough.js?v=`, `data-engine-src="/static/diagram.js?v=`)
	if n := strings.Count(fig, `data-diagram-go=`); n != steps {
		t.Errorf("%d step stops, want %d", n, steps)
	}
	hasNot(t, fig, "style=", "<script src", "http://", "https://", "Maintaining", "Again", "Knew it")
}

// [DIAGRAM-1] A concept with a step diagram shows it, steppable, on its
// concept page, in Study's Learn stage (in the plate's place) and in the
// gallery of built-ins; a concept without one is unchanged.
func TestStory_DIAGRAM1_StepDiagramOnConceptStudyAndGallery(t *testing.T) {
	email := "diagrams@example.com"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	ids := w.addCards(token, "TCP three-way handshake", "What three segments open a TCP connection?", "SYN, SYN-ACK, ACK.")
	it, err := w.lib(email).Item(context.Background(), ids[0])
	if err != nil {
		t.Fatal(err)
	}
	idea := strconv.FormatInt(it.IdeaID, 10)

	concept := b.mustGet("/concepts/" + idea)
	checkFigure(t, figureOf(t, concept), "tcp-three-way-handshake", 5)
	has(t, concept, `<strong data-diagram-label>Listen.</strong> <span data-diagram-words>The server listens on port 443.`)
	// The drawer fragment stays plate-free (DESIGN.md, Concept tutor).
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+"/concepts/"+idea+"/tutor", nil)
	req.Header.Set("Accept", "text/html")
	if _, fragment := b.do(req); strings.Contains(fragment, "data-diagram") {
		t.Error("the tutor drawer fragment must not carry the diagram")
	}

	// Study: the Queued card opens its Learn stage; Just tell me shows the
	// diagram in the plate slot, with no self-grading control anywhere.
	page := b.mustGet("/study")
	phase, id := learnStage(t, page)
	if phase != "diagnose" || id != ids[0] {
		t.Fatalf("Learn stage = %s on %d", phase, id)
	}
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "tell")
	if phase, _ := learnStage(t, page); phase != "teach" {
		t.Fatalf("Just tell me opened %q", phase)
	}
	has(t, page, `class="learn-teach has-plate"`, `data-learn-diagram`)
	checkFigure(t, figureOf(t, page), "tcp-three-way-handshake", 5)
	hasNot(t, page, "data-plate-pending", ">Hard<", ">Easy<", ">Good<")

	// The gallery: every built-in diagram, one at a time.
	gallery := b.mustGet("/diagrams")
	for _, slug := range []string{"b-tree-node-split", "raft-leader-election", "tcp-three-way-handshake"} {
		has(t, gallery, `href="/diagrams/`+slug+`"`)
	}
	raft := b.mustGet("/diagrams/raft-leader-election")
	has(t, raft, `<h1 class="diagram-page-title" id="diagram-title">Raft leader election</h1>`, `aria-current="page">Raft leader election`)
	checkFigure(t, figureOf(t, raft), "raft-leader-election", 5)
	if status, _ := b.get("/diagrams/no-such-diagram"); status != http.StatusNotFound {
		t.Errorf("unknown diagram: %d", status)
	}

	// No eyebrow labels above the headings these pages add.
	eyebrow := regexp.MustCompile(`(?s)<(p|span|div)[^>]*>[A-Z ·]{4,}</(p|span|div)>\s*<h1`)
	for _, p := range []string{concept, raft} {
		if eyebrow.MatchString(p) {
			t.Error("an uppercase eyebrow sits above a heading")
		}
	}

	// A concept with no diagram keeps its page as it was.
	other := w.addCards(token, "Spoons and cups", "How many teaspoons in a tablespoon?", "Three.")
	oit, _ := w.lib(email).Item(context.Background(), other[0])
	hasNot(t, b.mustGet("/concepts/"+strconv.FormatInt(oit.IdeaID, 10)), "data-diagram")
}

// [DIAGRAM-2] An agent can attach any concept its own diagram_steps_v1
// spec. The server validates it strictly (400 for shape, 422 naming the
// field for a broken rule), keeps it private to the learner, and renders
// learner text only as escaped data: markup in a spec never becomes HTML.
func TestStory_DIAGRAM2_AttachedSpecIsValidatedPrivateAndEscaped(t *testing.T) {
	email := "spec@example.com"
	w, b, token := agentWorld(t, email)
	ids := w.addCards(token, "Two boxes", "What does A point at?", "B.")
	it, _ := w.lib(email).Item(context.Background(), ids[0])
	path := "/api/v1/ideas/" + strconv.FormatInt(it.IdeaID, 10) + "/diagram"

	if status, _ := w.api("GET", path, token, ""); status != http.StatusNotFound {
		t.Fatalf("no diagram yet: %d", status)
	}
	xss := `</script><img src=x onerror=alert(1)>`
	spec := map[string]any{
		"schema": "diagram_steps_v1", "id": "two-boxes", "concept": "Two boxes", "viewBox": []int{560, 420},
		"alt": "Box A points at box B. " + xss,
		"elements": []any{
			map[string]any{"id": "a", "kind": "box", "at": []int{120, 200}, "w": 120, "h": 50, "text": "<b>A</b>", "face": "hand"},
			map[string]any{"id": "b", "kind": "box", "at": []int{440, 200}, "w": 120, "h": 50, "text": "B", "on": 2},
			map[string]any{"id": "ab", "kind": "arrow", "from": []int{180, 200}, "to": []int{380, 200}, "on": 2, "draw": true},
		},
		"steps": []any{
			map[string]any{"label": "A", "caption": "Box A stands alone. " + xss},
			map[string]any{"label": "B", "caption": "A points at B.", "tone": map[string]any{"ab": "signal"}},
		},
	}
	raw, _ := json.Marshal(spec)
	status, out := w.api("PUT", path, token, string(raw))
	if status != http.StatusOK || out["source"] != "idea" {
		t.Fatalf("PUT: %d %v", status, out)
	}

	// Broken shape is 400; a broken rule is 422 with the field.
	bad := strings.Replace(string(raw), `"alt"`, `"onload":"x","alt"`, 1)
	if status, _ := w.api("PUT", path, token, bad); status != http.StatusBadRequest {
		t.Errorf("unknown field: %d", status)
	}
	spec["steps"].([]any)[1].(map[string]any)["tone"] = map[string]any{"nope": "signal"}
	raw2, _ := json.Marshal(spec)
	status, out = w.api("PUT", path, token, string(raw2))
	if status != http.StatusUnprocessableEntity || !strings.Contains(out["field"].(string), "steps[1].tone.nope") {
		t.Errorf("dangling reference: %d %v", status, out)
	}

	// Private: another learner's token cannot read or write it.
	other := "other@example.com"
	ob := w.browser()
	ob.signUp(other)
	otherToken := w.token(other)
	if status, _ := w.api("GET", path, otherToken, ""); status != http.StatusNotFound {
		t.Errorf("another learner read the diagram: %d", status)
	}
	if status, _ := w.api("PUT", path, otherToken, string(raw)); status != http.StatusNotFound {
		t.Errorf("another learner wrote the diagram: %d", status)
	}

	// Rendered: the stored spec draws on the concept page, and markup in it
	// stays text (escaped in HTML and in the JSON script block).
	conceptPath := "/concepts/" + strconv.FormatInt(it.IdeaID, 10)
	checkFigure(t, figureOf(t, b.mustGet(conceptPath)), "two-boxes", 2)
	// The raw bytes, not the harness's unescaped text.
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+conceptPath, nil)
	res, err := b.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	page := string(body)
	hasNot(t, page, xss, "<img src=x", "<b>A</b>")
	has(t, figureOf(t, page), `\u003c/script\u003e\u003cimg src=x onerror=alert(1)\u003e`, `&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;`)

	if status, _ := w.api("DELETE", path, token, ""); status != http.StatusOK {
		t.Errorf("DELETE: %d", status)
	}
	if status, _ := w.api("DELETE", path, token, ""); status != http.StatusNotFound {
		t.Errorf("second DELETE: %d", status)
	}
	hasNot(t, b.mustGet("/concepts/"+strconv.FormatInt(it.IdeaID, 10)), "data-diagram")
}

// [DIAGRAM-3] Strict first-party CSP holds on every diagram surface: the
// engine and Rough.js are vendored same-origin scripts (Rough.js with its
// MIT notice), Kalam is a self-hosted OFL face used only inside plates, and
// nothing loads from a CDN, evals code or writes inline styles.
func TestStory_DIAGRAM3_CSPSafeVendoredAssets(t *testing.T) {
	email := "csp-diagram@example.com"
	w, b, token := agentWorld(t, email)
	ids := w.addCards(token, "Raft leader election", "How does a follower become a candidate?", "Its timer runs out.")
	it, _ := w.lib(email).Item(context.Background(), ids[0])
	fetch := func(path string) (*http.Response, string) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
		res, err := b.c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("%s: %d", path, res.StatusCode)
		}
		return res, string(body)
	}
	for _, path := range []string{"/concepts/" + strconv.FormatInt(it.IdeaID, 10), "/diagrams", "/diagrams/tcp-three-way-handshake"} {
		res, _ := fetch(path)
		csp := res.Header.Get("Content-Security-Policy")
		for _, want := range []string{"script-src 'self' 'sha256-", "style-src 'self';", "font-src 'self';", "img-src 'self' data:;"} {
			if !strings.Contains(csp, want) {
				t.Errorf("%s: CSP %q lacks %q", path, csp, want)
			}
		}
		for _, bad := range []string{"unsafe-eval", "unsafe-inline", "cdn", "unpkg", "googleapis"} {
			if strings.Contains(csp, bad) {
				t.Errorf("%s: CSP allows %q", path, bad)
			}
		}
	}
	_, rough := fetch("/static/rough.js")
	has(t, rough, "Rough.js 4.6.6", "MIT License", "Copyright (c) 2019 Preet Shihn", "var rough=function()")
	_, engine := fetch("/static/diagram.js")
	for _, script := range []string{rough, engine} {
		hasNot(t, script, "eval(", "new Function", `setAttribute("style"`, "innerHTML =", ".innerHTML=", "insertAdjacentHTML", "document.write", "cdn.", "googleapis", "unpkg")
	}
	has(t, engine, "prefers-reduced-motion: reduce", "ArrowRight", "ArrowLeft", "strokeDashoffset")
	for _, font := range []string{"/static/fonts/Kalam-400.woff2", "/static/fonts/Kalam-700.woff2"} {
		if res, _ := fetch(font); res.Header.Get("Content-Type") != "font/woff2" {
			t.Errorf("%s served as %q", font, res.Header.Get("Content-Type"))
		}
	}
	_, ofl := fetch("/static/fonts/OFL.txt")
	has(t, ofl, "Kalam", "Indian Type Foundry", "SIL Open Font License")

	// Kalam is declared once per weight and used only inside step-diagram
	// plates; the step counter uses tabular figures.
	_, css := fetch("/static/app.css")
	uses := regexp.MustCompile(`(?m)^([^{}\n]*)\{[^{}]*font-family:\s*"Kalam"`).FindAllStringSubmatch(css, -1)
	for _, u := range uses {
		sel := strings.TrimSpace(u[1])
		if sel != "@font-face" && !strings.HasPrefix(sel, ".diagram ") {
			t.Errorf("Kalam is used outside a diagram plate: %q", sel)
		}
	}
	if len(uses) != 3 {
		t.Errorf("Kalam declarations/uses = %d, want 2 faces and 1 plate rule", len(uses))
	}
	has(t, css, ".diagram-count { margin-inline-start: auto;", "font-variant-numeric: tabular-nums;", "@media (prefers-reduced-motion: reduce) {\n  .diagram .el")
}
