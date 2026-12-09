package web_test

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

// UX review 2026-12-03: one test per finding, named for it. F1, F4 and
// F11 (#553 [STUDY-1], #554 [FB-1]) stay covered by their own tests.

// cssBlock returns the body of the first block that opens with head.
func cssBlock(t *testing.T, css, head string) string {
	t.Helper()
	i := strings.Index(css, head)
	if i < 0 {
		t.Fatalf("app.css has no %q block", head)
	}
	body := css[i+len(head):]
	return body[:strings.Index(body, "\n}")]
}

// cssToken reads one custom property from a block of declarations.
func cssToken(t *testing.T, block, name string) string {
	t.Helper()
	m := regexp.MustCompile(`(?m)^\s*` + regexp.QuoteMeta(name) + `:\s*(#[0-9A-Fa-f]{6})\s*;`).FindStringSubmatch(block)
	if m == nil {
		t.Fatalf("token %s is not an opaque hex color in its block", name)
	}
	return m[1]
}

// contrast is the WCAG 2 contrast ratio of two opaque hex colors.
func contrast(a, b string) float64 {
	lum := func(hex string) float64 {
		v, _ := strconv.ParseUint(hex[1:], 16, 32)
		ch := func(c uint64) float64 {
			s := float64(c) / 255
			if s <= 0.03928 {
				return s / 12.92
			}
			return math.Pow((s+0.055)/1.055, 2.4)
		}
		return 0.2126*ch(v>>16&0xFF) + 0.7152*ch(v>>8&0xFF) + 0.0722*ch(v&0xFF)
	}
	la, lb := lum(a), lum(b)
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05)
}

// Feedback uses quiet type in a fixed corner while remaining a shell action.
func TestUX_F1_FeedbackIsFixedInTheCorner(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f1@example.com")
	page := b.mustGet("/library")
	footer := between(t, page, `<footer class="foot-app">`, "</footer>")
	hasNot(t, between(t, page, `<header class="top`, "</header>"), "data-feedback-open", `href="/billing"`)
	trigger := between(t, footer, `<button type="button" class="feedback-trigger"`, `</button>`)
	has(t, trigger, "data-feedback-open", `aria-label="Feedback"`, "icon-feedback", `<span data-feedback-label>Feedback</span>`)
	hasNot(t, trigger, "link quiet", `class="btn`)
	css, _ := staticAsset(t, w, "/static/app.css")
	rule := cssRule(t, css, ".feedback-trigger")
	has(t, rule, "gap: 6px;", "position: fixed;", "--feedback-lift", "font: 400 var(--meta)/1.4 var(--mono); color: var(--ink-muted); text-decoration: none;")
	has(t, css, ".feedback-trigger .icon { width: 16px; height: 16px; }", "  .feedback-trigger:hover { color: var(--ink); }")
	js, _ := staticAsset(t, w, "/static/feedback.js")
	has(t, js, `const label = trigger.querySelector("[data-feedback-label]") || trigger;`, `label.textContent = "Sent";`)
	hasNot(t, js, "trigger.textContent")
}

// F2: on a 390x844 phone the waiting card starts at the top of the sheet:
// no reserved session height (which made a short card's page taller than
// the screen) and no carried-over review scroll when the next card arrives.
func TestUX_F2_PhoneStudyCardStartsAtTheTopWithNothingToScroll(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	hasNot(t, css, "100dvh - 240px")
	phone := cssBlock(t, css, "/* ---- Phones: everything stacks, nothing scrolls sideways --------------- */\n\n@media (max-width: 760px) {")
	has(t, phone, ".in-session main.frame { padding-top: var(--s3); padding-bottom: var(--s3); }")
	if regexp.MustCompile(`\.session \{[^}]*min-height`).MatchString(phone) {
		t.Error("the phone session still reserves a min-height")
	}
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, js, `if (done || $("[data-asking]") || (opts && opts.top && $("[data-review]"))) window.scrollTo(0, 0);`)
}

// F3: a missing word in an exact text's word comparison is a pill whose
// text meets WCAG AA (4.5:1) and whose edge meets 3:1 against the page, in
// light and in dark, instead of a 1.2:1 #EEF17C underline.
func TestUX_F3_MissingWordsAreLegibleInLightAndDark(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	rule := cssRule(t, css, ".exact-comparison .x-missing")
	has(t, rule, "background: var(--missing-fill); color: var(--missing-ink);", "border-bottom: 2px solid var(--missing-edge);", "border-radius: var(--radius-control);")
	hasNot(t, rule, "underline", "close-fill")
	for _, mode := range []struct{ name, head string }{
		{"light", ":root {"},
		{"dark (system)", "@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=\"light\"]) {"},
		{"dark (setting)", ":root[data-theme=\"dark\"] {"},
	} {
		block := cssBlock(t, css, mode.head)
		page := cssToken(t, block, "--page")
		fill, ink, edge := cssToken(t, block, "--missing-fill"), cssToken(t, block, "--missing-ink"), cssToken(t, block, "--missing-edge")
		if c := contrast(ink, fill); c < 4.5 {
			t.Errorf("%s: missing word text is %.2f:1 on its pill, want >= 4.5", mode.name, c)
		}
		if c := contrast(edge, page); c < 3 {
			t.Errorf("%s: missing word edge is %.2f:1 on page, want >= 3", mode.name, c)
		}
	}
	// The old marker really was illegible: the bare highlighter on white.
	if c := contrast("#EEF17C", "#FFFFFF"); c > 1.3 {
		t.Fatalf("reference contrast %.2f", c)
	}
}

// F5: no loud boxed scry#N chip anywhere. Study and its review carry only
// the quiet Copy ID (no creator line or date); Library rows and the card's
// own page keep provenance and date with the same quiet Copy ID.
func TestUX_F5_QuietCopyIDInsteadOfBoxedReferenceChip(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f5@example.com")
	b.addSet("nato-alphabet")
	visibleRef := regexp.MustCompile(`>scry#\d+<`)
	study := b.mustGet("/study")
	it, _ := b.current(study)
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: "Nearly."}}
	review := b.answer(it, "almost")
	card := b.mustGet("/library/items/" + strconv.FormatInt(it.ID, 10))
	idea := b.mustGet(fmt.Sprintf("/library/ideas/%d", it.IdeaID))
	copyID := fmt.Sprintf(`<button type="button" class="copy-id" data-copy-ref="scry#%d" data-copy-id aria-label="Copy ID scry#%d" title="scry#%d">`, it.ID, it.ID, it.ID)
	for name, page := range map[string]string{"waiting": study, "review": review, "card page": card, "concept": idea} {
		hasNot(t, page, "ref-chip", `class="btn ref-chip`)
		if m := visibleRef.FindString(page); m != "" {
			t.Errorf("%s prints the raw reference %q", name, m)
		}
		// Copy ID is on the card's own page and nowhere else.
		if name == "card page" {
			has(t, page, copyID)
		} else {
			hasNot(t, page, "data-copy-id", "data-copy-ref", "Copy ID")
		}
	}
	for _, page := range []string{study, review} {
		hasNot(t, page, "data-card-meta", "card-creator", "By learner")
	}
	has(t, card, `class="card-creator">By `, "<time datetime=")
	css, _ := staticAsset(t, w, "/static/app.css")
	hasNot(t, css, ".ref-chip")
	has(t, cssRule(t, css, ".copy-id"), "border: 0;", "background: none;", "color: var(--ink-muted);")
}

// F6: Edit card, Snooze and Delete are one quiet icon-and-label treatment
// in the waiting card and in its review: the same unbordered .utility
// controls, never bare underlined links in one state and bordered boxes in
// the other.
func TestUX_F6_CardToolsLookTheSameWaitingAndInReview(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f6@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	it, _ := b.current(page)
	waiting := between(t, page, "data-card-utilities", "data-manage-status")
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "Not it."}}
	review := between(t, b.answer(it, "nope"), `class="review-foot card-utilities"`, "data-manage-status")
	// The open Edit card form's own Save button is not a card tool.
	review = regexp.MustCompile(`(?s)<form method="post" action="/study/edit".*?</form>`).ReplaceAllString(review, "")
	for name, row := range map[string]string{"waiting": waiting, "review": review} {
		has(t, row, `<button class="utility" data-snooze aria-keyshortcuts="S"><svg class="icon icon-snooze"`, `Snooze</button>`,
			`<button class="utility" data-delete><svg class="icon icon-bin"`, `Delete</button>`)
		for _, bad := range []string{`class="btn`, `class="link`, "manage-btn", "wide"} {
			if strings.Contains(row, bad) {
				t.Errorf("%s card tools use %q", name, bad)
			}
		}
	}
	has(t, review, `<summary class="utility edit-toggle" data-edit-toggle aria-keyshortcuts="E"><svg class="icon icon-pencil"`)
	css, _ := staticAsset(t, w, "/static/app.css")
	rule := cssRule(t, css, ".utility")
	has(t, rule, "gap: var(--s2);", "border: 0;", "background: transparent;", "font: 500 var(--body)/1.35 var(--text); color: var(--ink-body);")
	hasNot(t, rule, "text-decoration: underline", "width: 100%")
	// The tools' icons start on the column edge: the row hangs its padding
	// into the gutter. Copy ID left Study, and its Study-only rules with it.
	has(t, cssRule(t, css, ".utility-main"), "margin-inline-start: calc(-1 * var(--s2));")
	hasNot(t, css, ".card-utilities > .copy-id-cell", ".session .copy-id")
	for name, row := range map[string]string{"waiting": waiting, "review": review} {
		if strings.Contains(row, "data-copy-id") || strings.Contains(row, "Copy ID") {
			t.Errorf("%s card tools still hold Copy ID", name)
		}
	}
}

// F7: the Full comparison below the fold reads at the main comparison's
// own scale (Body 16 px, weight 400), never Title 24 px / 500.
func TestUX_F7_FullComparisonIsNotLouderThanTheMainComparison(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	main := cssRule(t, css, ".review-compare .compare-answer,\n.review-compare .compare-answer[data-submitted]")
	full := cssRule(t, css, ".exact-comparison .long-text")
	has(t, main, "font: 400 var(--body)/1.5 var(--text);")
	has(t, full, "font: 400 var(--body)/1.55 var(--text);")
	hasNot(t, full, "var(--title)", "500")
}

// F8: after an Almost verdict on a card whose answer runs to ~110
// characters, the review shows the canonical answer itself, inline.
func TestUX_F8_AlmostShowsTheCorrectAnswerTextInline(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "f8@example.com")
	answer := "Opportunity cost is the value of the best alternative you give up when you choose one option over another one.\n" +
		strings.Repeat("For instance, time spent here cannot be spent elsewhere. ", 8) + "That is the forgone alternative."
	body := fmt.Sprintf(`{"items":[{"question":"What is opportunity cost?","answer":%q,"idea":"Choices"}]}`, answer)
	if st, _ := w.api("POST", "/api/v1/items", token, body); st != http.StatusCreated {
		t.Fatal(st)
	}
	it, ok := b.current(b.mustGet("/study"))
	if !ok || it.Answer != answer {
		t.Fatalf("waiting card = %+v", it)
	}
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: "Close: the alternative you give up is missing."}}
	review := b.answer(it, "what you pay for a choice")
	has(t, review, `data-verdict="close"`, `<dd class="compare-answer" data-core-answer><span data-canonical>`+answer+`</span></dd>`)
	hasNot(t, review, "Full correct answer")
}

// F9: Topics, Create, Billing, Settings and Done share one page title:
// Display type with the destination's icon, and one header rhythm. Topics
// carries its totals line where the others carry a purpose line.
func TestUX_F9_PageTitlesShareOneScaleAndRhythm(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f9@example.com")
	b.addSet("nato-alphabet")
	for path, want := range map[string]string{
		"/library":          `<h1 class="display page-title"><svg class="icon icon-library"`,
		"/learn":            `<h1 class="display page-title"><svg class="icon icon-create"`,
		"/billing":          `<h1 class="display page-title"><svg class="icon icon-settings"`,
		"/settings":         `<h1 class="display page-title"><svg class="icon icon-settings"`,
	} {
		page := b.mustGet(path)
		head := between(t, page, `<header class="page-head`, `</header>`)
		has(t, head, want)
		if path == "/billing" {
			head = between(t, page, `id="billing-title">`, "</header>")
		}
		if path == "/library" {
			has(t, head, `</svg>Topics</h1>`, `<p class="topics-totals meta" data-topics-totals>`)
			hasNot(t, head, `<p class="purpose">`)
		} else {
			has(t, head, `<p class="purpose">`)
		}
		hasNot(t, page, `<h1 class="title`)
	}
	done := b.finish(func(it store.Item) string { return it.Answer })
	has(t, done, `<header class="page-head"><h1 class="display page-title" tabindex="-1"><svg class="icon icon-cards"`)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, ".page-head { display: grid; gap: var(--s2); margin-bottom: var(--s5); }",
		".page-title { display: flex; align-items: center; gap: 0.3em; }",
		".page-title .icon { width: 0.6em; height: 0.6em; color: var(--ink-muted); }")
}

// F10, on Topics (the Knowledge Map is retired): a starter set's Topic,
// all of whose cards sit in its Concepts, reports its Concepts' cards
// instead of reading as empty.
func TestUX_F10_TopicCountsItsConceptsCards(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f10@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/library")
	root := between(t, page, `<span>NATO phonetic alphabet</span>`, `</ol>`)
	hasNot(t, root, "No cards yet", "0 cards")
	has(t, root, "3 concepts · 26 cards", "3 queued · 0 learning · 0 maintaining")
	for _, name := range []string{"Letters A–I", "Letters J–R", "Letters S–Z"} {
		has(t, root, name)
	}
}

// F12: Done names the next review in plain words, not the algorithm.
func TestUX_F12_DoneSaysNextReviewWithoutAlgorithmJargon(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f12@example.com")
	b.addSet("nato-alphabet")
	done := b.finish(func(it store.Item) string { return it.Answer })
	has(t, done, `data-session-done`, `<span class="meta"><svg class="icon icon-calendar"`, `</svg>Next review</span>`)
	hasNot(t, done, "FSRS")
}

// F13: the "? Why" dock control keeps 8 px between its icon and its word.
func TestUX_F13_WhyIconNeverTouchesItsWord(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("f13@example.com")
	b.addSet("nato-alphabet")
	it, _ := b.current(b.mustGet("/study"))
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "Not it."}}
	review := b.answer(it, "nope")
	has(t, review, `data-explain aria-expanded="false" aria-controls="explanation"><span data-explain-label>Why?</span><svg class="icon icon-chevron"`)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, cssRule(t, css, ".review-dock .dock-secondary, .review-dock .struggle-btn"), "gap: var(--s2);")
}

// F14: seeded test mode never prints the demo account's email or password,
// neither on /signin (before or after a failed attempt) nor in the logs.
func TestUX_F14_NoDemoCredentialsOnSigninOrInSeedLogs(t *testing.T) {
	w := newWorld(t)
	if err := w.app.SeedDemo(context.Background()); err != nil {
		t.Fatal(err)
	}
	b := w.browser()
	_, signin := b.get("/signin")
	_, failed := b.post("/signin", "email", "someone@example.com", "password", "wrong-password")
	for _, page := range []string{signin, failed} {
		has(t, page, "Sign in")
		hasNot(t, page, app.DemoEmail, app.DemoPassword, "demo account")
	}
	logs := w.logs.String()
	has(t, logs, `"msg":"demo data seeded"`)
	hasNot(t, logs, app.DemoEmail, app.DemoPassword)
	// The seeded account still works for whoever reads the constants.
	b.post("/signin", "email", app.DemoEmail, "password", app.DemoPassword)
	if b.path != "/study" {
		t.Errorf("demo sign-in landed on %s", b.path)
	}
}
