package web_test

import (
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// S3: the signed-in chrome. The header is centred on Study; Library and
// Create sit in one quiet More menu; one 36 px Auto / Light / Dark toggle;
// Settings is four calm groups; the footer is the studio footer.

var s3Pages = []string{"/study", "/library", "/learn", "/settings", "/billing", "/shelf"}

func TestS3_Nav_StudyLeadsAndLibraryAndCreateSitInMore(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("s3-nav@example.com")
	b.addSet("kitchen-numbers")
	navRE := regexp.MustCompile(`(?s)<nav class="nav" aria-label="Main">(.*?)</nav>`)
	for _, path := range s3Pages {
		page := b.mustGet(path)
		m := navRE.FindStringSubmatch(page)
		if m == nil {
			t.Fatalf("%s has no main navigation", path)
		}
		nav := m[1]
		// Study comes first, with its key, before anything else.
		if !strings.HasPrefix(strings.TrimSpace(nav), `<a href="/study"`) {
			t.Errorf("%s: Study is not the first thing in the navigation", path)
		}
		has(t, nav, `<kbd class="nav-key" aria-hidden="true">g s</kbd>`)
		// Library and Create live in the More menu, a native <details> that
		// opens without script, each with its key.
		more := between(t, nav, `<details class="nav-more" data-nav-more`, `</details>`)
		has(t, more, `<summary class="nav-more-toggle" aria-controls="nav-more-menu">`, `<span class="nav-label">More</span>`,
			`<a href="/library"`, `<a href="/learn"`, ">g l</kbd>", ">g n</kbd>")
		before := nav[:strings.Index(nav, "<details")]
		hasNot(t, before, `href="/library"`, `href="/learn"`)
		// Settings stays in the bar, after More.
		after := nav[strings.Index(nav, "</details>"):]
		has(t, after, `<a class="nav-settings" href="/settings"`)
		// More reads as current on Library (the starter shelf is part of it) and Create only.
		current := strings.Contains(more[:strings.Index(more, ">")], "data-current")
		if want := path == "/library" || path == "/learn" || path == "/shelf"; current != want {
			t.Errorf("%s: More marked current = %v, want %v", path, current, want)
		}
	}
	// Every route still answers, and every key still goes where it went.
	for _, path := range []string{"/library", "/learn"} {
		has(t, b.mustGet(path), `aria-current="page"`)
	}
	js := readStatic(t, "app.js")
	has(t, js, `var go = { s: "/study", l: "/library", n: "/learn", b: "/billing" };`, "function initNavMore()",
		`if (more.open && !more.contains(e.target)) more.open = false;`, `summary.focus({ preventScroll: true });`)
	css := readStatic(t, "app.css")
	has(t, css, ".nav > a[href=\"/study\"] {\n  font: 500 15px/1.4 var(--text);", ".nav-menu {", "grid-template-columns: repeat(3, minmax(0, 1fr));")
}

func TestS3_ThemeToggle_OneCompactAutoLightDarkToggle(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("s3-theme@example.com")
	b.addSet("kitchen-numbers")
	for _, path := range s3Pages {
		page := b.mustGet(path)
		if n := strings.Count(page, "data-theme-toggle "); n != 1 {
			t.Errorf("%s has %d theme toggles, want 1", path, n)
		}
		top := between(t, page, `<header class="top`, "</header>")
		has(t, top, `data-theme-toggle-form`, `name="next" value="`+path+`"`,
			`value="light" data-theme-toggle data-mode="system" aria-label="Appearance: Auto. Switch to Light"`,
			"icon-theme-auto", "icon-sun", "icon-moon")
	}
	css := readStatic(t, "app.css")
	rule := cssRule(t, css, ".theme-toggle")
	has(t, rule, "width: 36px; height: 36px;")
	has(t, css, `.theme-toggle[data-mode="system"] .icon-theme-auto,`, `.theme-toggle[data-mode="dark"] .icon-moon { display: block; }`)

	// Auto -> Light -> Dark -> Auto, each saved and drawn by the server.
	for _, step := range []struct{ to, mode, next string }{
		{"light", "light", "dark"}, {"dark", "dark", "system"}, {"system", "system", "light"},
	} {
		_, page := b.post("/settings/theme", "theme", step.to, "next", "/library")
		if b.path != "/library" {
			t.Fatalf("the toggle's plain save ended at %s, want /library", b.path)
		}
		has(t, page, `value="`+step.next+`" data-theme-toggle data-mode="`+step.mode+`"`)
		if step.mode != "system" {
			has(t, page, `<html lang="en" data-theme="`+step.mode+`"`)
		} else {
			hasNot(t, page, `<html lang="en" data-theme=`)
		}
	}
	// The toggle applies at once and never starts a view transition.
	js := readStatic(t, "app.js")
	toggle := js[strings.Index(js, "var THEME_NEXT"):strings.Index(js, "function initNavMore()")]
	has(t, toggle, `var THEME_NEXT = { system: "light", light: "dark", dark: "system" };`, `toggle.addEventListener("submit"`, "saveTheme();", "syncThemeColor(theme);")
	hasNot(t, toggle, "startViewTransition")
}

func TestS3_Settings_FourCalmGroups(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("s3-settings@example.com")
	page := b.mustGet("/settings")
	index := between(t, page, `<nav class="setting-index" aria-label="Settings groups">`, "</nav>")
	has(t, index, `href="#study-scheduling"`, `href="#voice-tokens"`, `href="#appearance-notifications"`, `href="#account-billing"`)
	order := []string{
		`id="study-scheduling"`, "Study profile", `id="voice-tokens"`, `id="voice-title">Voice`, "API Tokens",
		`id="appearance-notifications"`, "Appearance</h3>", "Reminders</h3>", `id="account-billing"`, "Signed in as", "Your data</h3>",
	}
	at := 0
	for _, want := range order {
		i := strings.Index(page[at:], want)
		if i < 0 {
			t.Fatalf("Settings is missing %q after position %d", want, at)
		}
		at += i
	}
	has(t, page, "GET /api/v1/study/batch?limit=10", `data-copy="[data-api-example]"`, `href="/billing">Plan, usage and card</a>`)
	// The mode is one segmented control of three words with their icons.
	has(t, between(t, page, `<fieldset class="choices choices-segmented">`, "</fieldset>"), "Auto", "Light", "Dark", "icon-theme-auto", "icon-sun", "icon-moon")

	// A new token is shown once, with a Copy button that copies it from the
	// page rather than printing it a third time.
	_, made := b.post("/settings/tokens", "name", "Muse")
	token := tokenRE.FindString(made)
	if token == "" {
		t.Fatal("no token on the page")
	}
	if n := strings.Count(made, token); n != 2 {
		t.Errorf("the new token appears %d times, want 2 (its line and the curl example)", n)
	}
	has(t, made, `<p class="mono token-value" id="new-token">`, `data-copy="#new-token"`, "Copy token")
	js := readStatic(t, "app.js")
	has(t, js, "function initCopy()", "navigator.clipboard.writeText(target.textContent.trim());", `label.textContent = said;`)
}

func TestS3_Footer_TheStudioFooter(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("s3-footer@example.com")
	b.addSet("kitchen-numbers")
	extRE := regexp.MustCompile(`<a href="https?://[^"]+"[^>]*>`)
	for _, path := range s3Pages {
		page := b.mustGet(path)
		footer := between(t, page, `<footer class="foot-app">`, "</footer>")
		has(t, footer, "data-studio-foot", `class="foot-bar"`, "data-feedback-open", `href="/billing"`, `action="/signout"`,
			`<p class="foot-keys">`, "<kbd>g</kbd> <kbd>s</kbd> Study", `class="foot-mark"`, "data-studio-note",
			`<nav class="foot-index" aria-label="Everywhere in Scry">`, `href="/library"`, `href="/learn"`, `<dl class="foot-colophon">`,
			"test mode · no real charges or model · speech is simulated")
		links := extRE.FindAllString(footer, -1)
		if len(links) < 3 {
			t.Errorf("%s: the colophon has %d external links", path, len(links))
		}
		for _, a := range links {
			if !strings.Contains(a, `target="_blank" rel="noopener noreferrer"`) {
				t.Errorf("%s: external link without target/rel: %s", path, a)
			}
		}
		// The mark stays once, in the header (S113-3).
		hasNot(t, footer, `<svg class="mark"`)
	}
	css := readStatic(t, "app.css")
	has(t, css, ".foot-studio {", ".foot-mark > .foot-ruler::after {", "background: var(--accent);", `url("/static/tick-h.svg")`)
	// Footer craft stays inside the anti-slop rules (no shadow, no gradient).
	foot := css[strings.Index(css, "/* The studio footer"):strings.Index(css, "/* ---- S3: Settings")]
	hasNot(t, foot, "shadow", "gradient", "blur(")
	for _, svg := range []string{"/static/tick-h.svg", "/static/tick-h-major.svg"} {
		if s, ct := staticAsset(t, w, svg); ct != "image/svg+xml" || !strings.Contains(s, "<svg") {
			t.Errorf("%s = %q", svg, ct)
		}
	}
}

// The chrome stays inside the strict policy: no inline script or style in
// the layout, and the policy on a signed-in page allows neither.
func TestS3_Chrome_StrictCSP(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("s3-csp@example.com")
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+"/settings", nil)
	res, err := b.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	policy := res.Header.Get("Content-Security-Policy")
	if policy == "" || strings.Contains(policy, "'unsafe-inline'") || strings.Contains(policy, "'unsafe-eval'") {
		t.Errorf("signed-in policy = %q", policy)
	}

}
