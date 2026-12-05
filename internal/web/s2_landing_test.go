package web_test

import (
	"regexp"
	"strings"
	"testing"
)

// S2, the unauthenticated landing (the juice-1 direction; NOTES.md): a
// 100svh dark stage with the recall constellation, a floating island that
// reveals on scroll, an Auto -> Light -> Dark colour toggle, the Specimen on
// the drafting band, How Scry works as a bento, the voice panel, a closing
// statement, the Misty Step panel and the architectural footer. Everything
// is served by Scry under a 'self' CSP, with no inline script or style.

func TestS2_LandingStageIslandAndFooter(t *testing.T) {
	w := newWorld(t)
	home := w.browser().mustGet("/")

	// Page-only assets, content-hashed, from Scry itself.
	if !regexp.MustCompile(`<link rel="stylesheet" href="/static/landing\.css\?v=[0-9a-f]{12}">`).MatchString(home) ||
		!regexp.MustCompile(`<script src="/static/landing\.js\?v=[0-9a-f]{12}"></script>`).MatchString(home) {
		t.Error("the landing page does not load its own landing.css and landing.js")
	}
	has(t, home, `<body class="landing">`, `data-landing-nav`, `top-landing`)

	// The stage: the constellation canvas (decorative), the scry lockup with
	// its companion emblem, then the S138-1 headline, and a cue to the
	// Specimen on the drafting band.
	has(t, home, `<div class="hero-stage" data-hero-stage>`,
		`<canvas class="hero-constellation" data-constellation aria-hidden="true"></canvas>`,
		`<p class="hero-lockup" aria-hidden="true"><span>scry</span><svg class="emblem"`,
		`<a class="hero-cue" href="#specimen">`, `<div class="specimen-band" id="specimen">`)
	if strings.Index(home, "hero-lockup") > strings.Index(home, "<h1") {
		t.Error("the lockup must sit above the headline")
	}

	// The island: section links, the 36 px colour toggle starting on Auto,
	// and Sign in once.
	header := home[strings.Index(home, `<header class="top`):strings.Index(home, "</header>")]
	has(t, header, `<nav class="landing-links" aria-label="Sections"><a href="#how">How it works</a><a href="#voice">Your voice</a><a href="#mission">Misty Step</a></nav>`,
		`<button type="button" class="theme-toggle" data-theme-toggle data-mode="auto" aria-label="Colour mode: Auto. Switch to Light."`,
		`class="tt-auto"`, `class="tt-light"`, `class="tt-dark"`)

	// The sections and their anchors.
	has(t, home, `<section class="landing-intro" id="how"`, `<section class="voice-panel" id="voice"`,
		`<section class="mission-panel" id="mission"`, `<a class="cta-start" href="/signup">Start scrying`,
		`<h2 class="statement" data-reveal>Learn it once.<br>Keep it.</h2>`)

	// The waveform is SVG geometry: 44 bars, the middle quarter bright.
	bars := regexp.MustCompile(`<rect class="wave-bar( is-bright)? wave-g[0-3]" x="[0-9.]+" y="[0-9.]+" width="3.5" height="[0-9.]+" rx="1.75"/>`).FindAllStringSubmatch(home, -1)
	bright := 0
	for _, b := range bars {
		if b[1] != "" {
			bright++
		}
	}
	if len(bars) != 44 || bright != 10 {
		t.Errorf("waveform has %d bars, %d bright; want 44 and 10", len(bars), bright)
	}

	// The architectural footer keeps the public footer's promise and the
	// test-mode line, adds the stone and the ghost wordmark.
	foot := home[strings.Index(home, `<footer class="foot-public site-foot"`):]
	has(t, foot, `data-public-foot>Made by Misty Step · Your library and history are yours alone: nobody else can see them.</p>`,
		"test mode · no real charges or model · speech is simulated", `class="site-foot-stone"`,
		`<p class="site-foot-ghost" data-ghost aria-hidden="true">scry scry scry</p>`)

	// Every external link opens in a new tab, safely; nothing external is
	// loaded; no inline script or style; no internal jargon.
	for _, a := range regexp.MustCompile(`<a [^>]*href="https?://[^"]*"[^>]*>`).FindAllString(home, -1) {
		if !strings.Contains(a, `target="_blank" rel="noopener noreferrer"`) {
			t.Errorf("external link without target/rel: %s", a)
		}
	}
	if regexp.MustCompile(`<script(?:\s[^>]*)?>`).FindAllString(home, -1) != nil {
		for _, s := range regexp.MustCompile(`<script(?:\s[^>]*)?>`).FindAllString(home, -1) {
			if !strings.Contains(s, " src=") {
				t.Errorf("inline script: %s", s)
			}
		}
	}
	hasNot(t, home, "<style", ` style="`, "fonts.googleapis", "fonts.gstatic", "FSRS", "Factory", "Quintessence")
}

// The pages behind sign-in and the other public pages are untouched: no
// landing assets, the quiet hairline public footer.
func TestS2_OtherPagesKeepTheirChrome(t *testing.T) {
	w := newWorld(t)
	signin := w.browser().mustGet("/signin")
	hasNot(t, signin, "landing.css", "landing.js", "data-theme-toggle", "site-foot", `class="landing"`)
	has(t, signin, `<footer class="foot frame foot-public">`)
}

// landing.css keeps app.css's house rules, and landing.js never uses a view
// transition and cycles Auto -> Light -> Dark.
func TestS2_LandingAssetsKeepTheHouseRules(t *testing.T) {
	w := newWorld(t)
	css, ct := staticAsset(t, w, "/static/landing.css")
	if !strings.HasPrefix(ct, "text/css") {
		t.Errorf("landing.css Content-Type = %q", ct)
	}
	lower := strings.ToLower(css)
	for _, bad := range []string{"linear-gradient", "radial-gradient", "conic-gradient", "box-shadow", "text-shadow", "drop-shadow",
		"backdrop-filter", "blur(", "will-change", "violet", "purple", "#7c3aed", "fonts.googleapis", "@import", "font-family"} {
		if strings.Contains(lower, bad) {
			t.Errorf("landing.css contains %q", bad)
		}
	}
	for _, u := range regexp.MustCompile(`url\(([^)]+)\)`).FindAllStringSubmatch(css, -1) {
		if !strings.HasPrefix(strings.Trim(u[1], `"'`), "/static/") {
			t.Errorf("landing.css loads %s from outside Scry", u[1])
		}
	}
	has(t, css, "width: 36px; height: 36px;", "min-height: 100svh;", "prefers-reduced-motion: reduce",
		".landing .top-landing.is-revealed { background-color: var(--page); border-color: var(--line); }")

	js, _ := staticAsset(t, w, "/static/landing.js")
	hasNot(t, js, "startViewTransition", "eval(", "innerHTML")
	has(t, js, `var MODES = ["auto", "light", "dark"];`, `root.removeAttribute("data-theme")`, `nav.classList.toggle("is-revealed"`,
		"prefers-reduced-motion: reduce", "IntersectionObserver")
}
