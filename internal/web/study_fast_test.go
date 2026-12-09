package web_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"scry/internal/ai"
)

// [DIAGRAM-STUDY-1] [LEARN-3] A card whose concept has a step diagram
// shows that animated diagram, not its supplemental PNG, in both visual
// slots of real Study: the Learn stage's plate and the review after an
// answer. The PNG stays stored (an upgrade, not a deletion).
func TestStory_LEARN_DiagramBeatsSupplementalPNGInStudy(t *testing.T) {
	email := "diagram-over-png@example.com"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	w.app.ImageGenerator = ai.FakeImageGenerator{}
	ids := w.addCards(token, "TCP three-way handshake", "What three segments open a TCP connection?", "SYN, SYN-ACK, ACK.")
	code, out := w.api("POST", fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, ids[0]), token,
		`{"prompt":"Draw the handshake.", "alt_text":"Two lifelines with three arrows."}`)
	if code != 201 {
		t.Fatalf("generate supplemental aid: %d %v", code, out)
	}
	if aids, err := w.lib(email).VisualAids(context.Background(), ids[0], true); err != nil || aids.Supplemental.ID == 0 {
		t.Fatalf("supplemental aid not stored: %v %v", aids, err)
	}

	// Learn stage: Show me (the diagnostic's stuck action) opens the
	// micro-intuition with the diagram in the plate slot.
	page := b.mustGet("/study")
	phase, id := learnStage(t, page)
	if phase != "diagnose" || id != ids[0] {
		t.Fatalf("Learn stage = %s on %d", phase, id)
	}
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "tell")
	has(t, page, `data-learn-diagram`)
	checkFigure(t, figureOf(t, page), "tcp-three-way-handshake", 5)
	hasNot(t, page, "/api/v1/visual-aids/", "data-plate-zoom")

	// Back to recall, answer: the review's visual slot is the diagram too.
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	has(t, page, "data-asking", `data-diagram-warm`)
	hasNot(t, page, "data-diagram-spec") // the waiting card warms the engine, never the spec
	_, page = b.post("/study/answer", "item_id", learnID(id), "answer", "SYN, SYN-ACK, ACK")
	has(t, page, "data-review", `data-review-diagram`)
	checkFigure(t, figureOf(t, page), "tcp-three-way-handshake", 5)
	hasNot(t, page, "/api/v1/visual-aids/")

	// A card without a diagram keeps its supplemental PNG in the review.
	other := w.addCards(token, "Spoons and cups", "How many teaspoons in a tablespoon?", "Three.")
	if code, out := w.api("POST", fmt.Sprintf("%s/cards/%d/visual-aids", agentAPI, other[0]), token,
		`{"prompt":"Draw three spoons.", "alt_text":"Three teaspoons beside one tablespoon."}`); code != 201 {
		t.Fatalf("generate fallback aid: %d %v", code, out)
	}
	if aids, _ := w.lib(email).VisualAids(context.Background(), other[0], true); aids.Supplemental.ID == 0 {
		t.Fatal("fallback aid missing")
	}
}

// [LEARN-1] One stuck action: a tutor question offers Answer and Show me,
// never "I don't know" beside "Just tell me". In the diagnostic Show me
// posts to /study/learn/move (to=tell); in a check it is the unjudged
// skip on /study/learn/answer. Both routes keep their semantics.
func TestStory_LEARN_OneStuckActionNoTwins(t *testing.T) {
	email := "one-stuck@example.com"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	ids := w.addCards(token, "Second-order thinking", "What is second-order thinking?", "Asking what happens next, and after that.")
	page := b.mustGet("/study")
	if phase, id := learnStage(t, page); phase != "diagnose" || id != ids[0] {
		t.Fatalf("Learn stage = %s on %d", phase, id)
	}
	ask := page[strings.Index(page, `class="learn-ask"`):]
	ask = ask[:strings.Index(ask, "</section>")]
	if n := strings.Count(ask, "data-learn-stuck"); n != 1 {
		t.Fatalf("%d stuck actions in the diagnostic, want 1", n)
	}
	has(t, ask, `form="learn-tell" data-learn-stuck aria-keyshortcuts="? T"`, "<span>Show me</span>", `action="/study/learn/move" id="learn-tell"`)
	hasNot(t, ask, "I don’t know", "I don't know", "Just tell me", "data-learn-skip", "data-learn-tell")

	// Show me in the diagnostic: the micro-intuition (to=tell).
	_, page = b.post("/study/learn/move", "item_id", learnID(ids[0]), "to", "tell")
	if phase, _ := learnStage(t, page); phase != "teach" {
		t.Fatalf("Show me opened %q", phase)
	}
	// Into a devil's-advocate check: Show me is the honest unjudged skip.
	_, page = b.post("/study/learn/move", "item_id", learnID(ids[0]), "to", "check")
	if phase, _ := learnStage(t, page); phase != "check" {
		t.Fatalf("check opened %q", phase)
	}
	ask = page[strings.Index(page, `class="learn-ask"`):]
	ask = ask[:strings.Index(ask, "</section>")]
	if n := strings.Count(ask, "data-learn-stuck"); n != 1 {
		t.Fatalf("%d stuck actions in a check, want 1", n)
	}
	has(t, ask, `name="skip" value="1" formnovalidate data-learn-stuck`)
	hasNot(t, ask, "I don’t know", "Just tell me")
	_, page = b.post("/study/learn/answer", "item_id", learnID(ids[0]), "step", "0", "skip", "1")
	has(t, page, "No answer given. The point:")
}

// [STUDYFAST-1] The thinking state is a dither waveform with elapsed
// seconds in tabular figures, said once to screen readers, held still
// under reduced motion; it replaces the static "Thinking…" text.
func TestStory_STUDYFAST_ThinkingWaveform(t *testing.T) {
	w := newWorld(t)
	js, _ := staticAsset(t, w, "/static/app.js")
	css, _ := staticAsset(t, w, "/static/app.css")
	body := funcBody(t, js, "thinking")
	has(t, body, `wave.className = "think-wave";`, `wave.setAttribute("aria-hidden", "true");`, "i < 12",
		`secs.setAttribute("aria-hidden", "true");`, `Math.floor((clock() - t0) / 1000) + "s"`)
	has(t, js, `thinking(status, "Thinking", started); }, WAIT_DELAY)`)
	hasNot(t, js, `"Thinking…"`, "Reviewing your answer…", "Taking a little longer…")
	has(t, css, ".think-secs { min-width: 3ch; color: var(--ink-muted); font-variant-numeric: tabular-nums; }",
		`mask: url("/static/dither.svg") 0 0 / 2px 2px;`, "animation: think-wave 1.2s steps(4, jump-none) infinite alternate;",
		"@media (prefers-reduced-motion: reduce) {\n  .think-wave i { animation: none;")
	if status, svg := w.browser().get("/static/dither.svg"); status != 200 || !strings.Contains(svg, "<svg") {
		t.Fatalf("dither tile: %d", status)
	}
}

// [STUDYFAST-2] Snooze is optimistic: it paints the prefetched next card
// at once (no view-transition wait), toasts, confirms with the server and
// rolls back with the typed answer only if the request fails.
func TestStory_STUDYFAST_OptimisticSnoozeAndPrefetch(t *testing.T) {
	w := newWorld(t)
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, js, `if (kind === "snooze" && $("[data-session]")) { snoozeNow(form, button); return; }`)
	body := funcBody(t, js, "snoozeNow")
	has(t, body, "var cached = studyBuffer.get(key);", `swap(cached, "/study?on=1", { vt: "now" });`,
		`snoozeToast("Snoozed until tomorrow.")`, "var saved = snapshot();", "swap(saved, back, { draft: draft });",
		"tell(line, manageWords.snooze[1]);", `pending.removeAttribute("data-unconfirmed-card");`, "prefetchStudy(pending);")
	// A rollback clones the page; it never re-parses markup (CSP-safe).
	hasNot(t, funcBody(t, js, "snapshot"), "DOMParser", "outerHTML")
	has(t, js, `var fig = $("[data-diagram]") || $("[data-diagram-warm]");`)
}
