package web_test

import (
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// Slice 141: the art-directed landing (PRODUCT.md [S141-1], [S141-2],
// [S141-3]; DESIGN.md, Landing). The headed proof (1440x900 light and dark,
// 390x844; 0 console, page, CSP or HTTP errors; 0 px of sideways overflow;
// the canvas drawn; the header clear, then veiled, then solid with its
// rule; the toggle 36x36 stepping Auto -> Light -> Dark -> Auto with no view
// transition; the footer's external links) is scripts/verify-slice141.mjs.

// stageHTML is the landing page's stage section.
func stageHTML(t *testing.T, home string) string {
	t.Helper()
	i := strings.Index(home, `<section class="hero stage"`)
	if i < 0 {
		t.Fatal("the landing page has no stage")
	}
	s := home[i:]
	return s[:strings.Index(s, "</section>")]
}

// [S141-1] "The first screen is a full-viewport stage ... a living sky of
// remembered things ... the words are plain: no acronyms or internal
// names."
func TestStory_S141_1_TheLandingOpensOnAFullViewportRecallStage(t *testing.T) {
	w := newWorld(t)
	res, err := http.Get(w.srv.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	home := w.browser().mustGet("/")
	stage := stageHTML(t, home)

	// The constellation is a decorative canvas behind the copy, drawn by a
	// first-party script that only the landing page loads.
	has(t, stage, `<canvas class="stage-canvas" data-constellation aria-hidden="true"></canvas>`)
	if !regexp.MustCompile(`<script src="/static/landing\.js\?v=[0-9a-f]+" defer></script>`).MatchString(home) {
		t.Error("the landing page does not load landing.js")
	}
	for _, path := range []string{"/signin", "/signup"} {
		hasNot(t, w.browser().mustGet(path), "landing.js", "data-constellation")
	}

	// The companion emblem: a prism eye over a recall arc, decorative.
	has(t, stage, `<svg class="emblem stage-emblem" viewBox="0 0 32 32" width="28" height="28" fill="none" aria-hidden="true" focusable="false">`,
		`class="emblem-pupil"`, `class="emblem-facet"`, `class="emblem-arc"`, `class="emblem-node"`)

	// The copy: one headline, a human lede, one filled action and the terms.
	has(t, stage, `<h1 class="display">Remember everything.</h1>`, "Whisper the answer or type it", "judged in a heartbeat",
		"stays yours for good", `<a class="btn btn-accent" href="/signup">Start the 7-day trial</a>`, "data-trial-terms")
	// The legend says the spacing in words a newcomer uses.
	has(t, stage, "tomorrow", "in 3 days", "next week", "next month", "next season", `href="#specimen"`)
	// No jargon or internal names anywhere a visitor reads on the page.
	visible := strings.ToLower(tagless(home))
	for _, word := range []string{"fsrs", "factory", "quintessence", "sm-2", "stability factor", "algorithm"} {
		if strings.Contains(visible, word) {
			t.Errorf("the landing page says %q", word)
		}
	}

	// Strict CSP: no inline script or style, no third-party script.
	raw := home
	if regexp.MustCompile(`<script(?:\s[^>]*)?>`).FindAllString(raw, -1) != nil {
		for _, tag := range regexp.MustCompile(`<script(?:\s[^>]*)?>`).FindAllString(raw, -1) {
			if !strings.Contains(tag, ` src="/static/`) {
				t.Errorf("an inline or third-party script: %s", tag)
			}
		}
	}
	hasNot(t, raw, "<style", ` style="`)
	p := res.Header.Get("Content-Security-Policy")
	if !strings.Contains(p, "script-src 'self'") || !strings.Contains(p, "style-src 'self'") || strings.Contains(p, "unsafe-inline") {
		t.Errorf("landing CSP = %q", p)
	}

	// Full viewport, full bleed, with the copy over the canvas.
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, cssRule(t, css, ".stage"), "min-height: 100vh; min-height: 100svh;", "overflow: hidden;", "background: var(--stage-ground);")
	has(t, cssRule(t, css, ".stage-canvas"), "position: absolute; inset: 0;", "pointer-events: none;")
	has(t, css, ".is-landing main.frame { max-width: none; padding: 0; }", ":root[data-theme=\"dark\"] .stage { --stage-ground: #0C0A12; }")
	has(t, cssRule(t, css, ".emblem-pupil, .emblem-node"), "fill: var(--mark-top);")

	// The sky: five log-spaced orbits that bloom on their own beat, the
	// pointer's lantern, a still frame under reduced motion, paused off
	// screen or in a hidden tab, colours read from the theme tokens.
	js, _ := staticAsset(t, w, "/static/landing.js")
	has(t, js, `label: "tomorrow", days: 1`, `label: "next season", days: 90`, "Math.log(1 + o.days)",
		"o.next = t + o.beat", `"pointermove"`, `"(prefers-reduced-motion: reduce)"`, "function still1()",
		"new IntersectionObserver(", `"visibilitychange"`, "requestAnimationFrame(frame)", `getPropertyValue(name)`, `"--accent"`)
	hasNot(t, js, "http://", "https://", "eval(", "innerHTML")
}

// [S141-2] "The top bar sits clear over the stage and turns into the solid
// page ground with its hairline once I scroll past it; a compact control
// beside Sign in steps Auto, Light, Dark and back to Auto."
func TestStory_S141_2_HeaderRevealsAndThemeToggleSteps(t *testing.T) {
	w := newWorld(t)
	home := w.browser().mustGet("/")
	header := home[strings.Index(home, `<header class="top`):strings.Index(home, "</header>")]
	has(t, header, `<header class="top frame top-stage">`, `<nav class="nav" aria-label="Account"><a href="/signin">Sign in</a></nav>`,
		`<button type="button" class="theme-toggle" data-theme-toggle aria-label="Theme: Auto. Switch to Light." title="Theme: Auto" hidden>`,
		`class="tt-icon tt-auto"`, `class="tt-icon tt-light"`, `class="tt-icon tt-dark"`)
	has(t, home, `<html lang="en" data-public>`, `<body class="is-landing">`)
	// Only the landing stage carries it; sign-in keeps its own header.
	signin := w.browser().mustGet("/signin")
	hasNot(t, signin, "data-theme-toggle", "top-stage")
	has(t, signin, `data-public`)

	css, _ := staticAsset(t, w, "/static/app.css")
	top := cssRule(t, css, ".top.top-stage")
	has(t, top, "position: absolute;", "background-color: transparent; border-bottom-color: transparent;",
		"transition: background-color var(--motion-arrive) var(--ease), border-color var(--motion-arrive) var(--ease);")
	has(t, css, ".stage-live .top.top-stage { position: fixed; }",
		".top.top-stage.is-veiled { background-color: color-mix(in srgb, var(--page) 82%, transparent); }",
		".top.top-stage.is-solid { background-color: var(--page); border-bottom-color: var(--line); }")
	hasNot(t, css, "backdrop-filter")
	has(t, cssRule(t, css, ".theme-toggle"), "width: 36px; height: 36px;", "border: 1px solid var(--line);")
	has(t, cssRule(t, css, ".theme-toggle::after"), "inset: -4px;") // a 44 px target

	// The reveal: veiled inside the stage, solid once it has gone by.
	land, _ := staticAsset(t, w, "/static/landing.js")
	has(t, land, `top.classList.toggle("is-veiled", y > 4 && !past);`, `top.classList.toggle("is-solid", past);`, `root.classList.add("stage-live");`)

	// The toggle: Auto -> Light -> Dark -> Auto, this browser's own choice,
	// applied before first paint, its theme-color kept in step, and never a
	// view transition.
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, js, `PUBLIC_NEXT = { auto: "light", light: "dark", dark: "auto" }`, `var PUBLIC_THEME_KEY = "scry:public-theme"`)
	apply := funcBody(t, js, "applyPublicTheme")
	has(t, apply, `root.setAttribute("data-mode-choice", choice);`, `root.removeAttribute("data-theme");`, `syncThemeColor(choice === "auto" ? "system" : choice);`,
		`"Theme: " + name + ". Switch to " + next + "."`)
	init := funcBody(t, js, "initPublicTheme")
	has(t, init, `root.hasAttribute("data-public")`, "b.hidden = false;", "choice = PUBLIC_NEXT[choice]", "localStorage.setItem(PUBLIC_THEME_KEY, choice)")
	for _, body := range []string{apply, init, funcBody(t, js, "publicTheme")} {
		hasNot(t, body, "startViewTransition")
	}
	has(t, funcBody(t, js, "init"), "initPublicTheme();")
}

// [S141-2] A signed-in learner's mode is Settings': no toggle, no public
// marker, so the browser's landing choice never overrides it.
func TestStory_S141_2_SignedInPagesKeepTheirSettingsMode(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard("s141@example.com")
	page := b.mustGet("/settings")
	hasNot(t, page, "data-public", "data-theme-toggle", "grand-foot")
}

// [S141-3] "The landing page ends on a full-bodied footer ... links that
// leave Scry open in a new tab ... the privacy commitment stays."
func TestStory_S141_3_TheLandingEndsOnAGrandFooter(t *testing.T) {
	w := newWorld(t)
	home := w.browser().mustGet("/")
	i := strings.Index(home, `<footer class="foot-public grand" data-grand-foot>`)
	if i < 0 {
		t.Fatal("the landing page has no grand footer")
	}
	foot := home[i : strings.Index(home[i:], "</footer>")+i]
	has(t, foot, `<p class="grand-line">Learn it once.<br>Keep it for good.</p>`,
		`<a class="btn grand-btn" href="/signup">Start the 7-day trial`,
		`<nav class="grand-links" aria-label="Footer">`, `href="#specimen"`, `href="#how"`, `href="/llms.txt"`,
		`data-public-foot>Made by Misty Step · Your library and history are yours alone: nobody else can see them.</p>`,
		`class="meta grand-craft">Set in Geist and Geist Mono`, `<a class="meta grand-up" href="#main">`,
		`<p class="grand-word" data-grand-word><span>s</span><span>c</span><span>r</span><span>y</span></p>`,
		`<svg class="emblem grand-emblem"`, "test mode · no real charges or model")
	// The footer's action is bordered: the hero keeps the one accent fill.
	hasNot(t, foot, "btn-accent", ">Sign in<")
	if n := strings.Count(home, "btn-accent"); n != 1 {
		t.Errorf("%d filled accent controls, want 1", n)
	}
	// Every external link opens in a new tab, safely, and says so.
	links := regexp.MustCompile(`<a href="(https?://[^"]+)"([^>]*)>(.*?)</a>`).FindAllStringSubmatch(foot, -1)
	if len(links) < 3 {
		t.Fatalf("%d external footer links, want at least 3", len(links))
	}
	for _, l := range links {
		if !strings.Contains(l[2], `target="_blank"`) || !strings.Contains(l[2], `rel="noopener noreferrer"`) {
			t.Errorf("external link %s: %q", l[1], l[2])
		}
		has(t, l[3], `<span class="sr"> (opens in a new tab)</span>`)
	}
	if n := strings.Count(home, `target="_blank"`); n != len(links) {
		t.Errorf("%d new-tab links, want only the %d external ones", n, len(links))
	}
	// The in-page links land on real targets.
	has(t, home, `<section class="bench" id="specimen"`, `<section class="plain-list" id="how"`)
	for _, path := range []string{"/llms.txt", "/openapi.json"} {
		if status, _ := w.browser().get(path); status != http.StatusOK {
			t.Errorf("footer link %s = %d", path, status)
		}
	}

	// Other public pages keep the quiet hairline footer.
	signin := w.browser().mustGet("/signin")
	has(t, signin, `<footer class="foot frame foot-public">`)
	hasNot(t, signin, "data-grand-foot")

	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, ".grand { position: relative; overflow: hidden; background: var(--grand-ground);")
	has(t, css, "--grand-ground: #0B1015;", "--grand-ground: #08070D;", ".foot-public.grand { padding-top: 0; }")
	has(t, cssRule(t, css, ".grand-word"), "font: 600 clamp(140px, 28vw, 400px)/0.8 var(--text);", "margin: 0 0 -0.14em -0.05em;")
	has(t, css, ".grand-word span:hover { font-weight: 800; color: var(--grand-accent); }")
	land, _ := staticAsset(t, w, "/static/landing.js")
	has(t, land, `foot.addEventListener("pointermove"`, "if (still.matches) return;")
}
