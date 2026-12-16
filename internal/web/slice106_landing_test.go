package web_test

import (
	"regexp"
	"strings"
	"testing"
)

// cssRule returns the declarations of the first rule whose selector is
// exactly sel, outside any media query's indentation.
func cssRule(t *testing.T, css, sel string) string {
	t.Helper()
	m := regexp.MustCompile(`(?m)^` + regexp.QuoteMeta(sel) + ` \{([^}]*)\}`).FindStringSubmatch(css)
	if m == nil {
		t.Fatalf("the style sheet has no %s rule", sel)
	}
	return m[1]
}

// [S106-1] The public page explains Scry and leads straight to real signup.
func TestS106_1_LandingInvitesSignupWithoutSimulatedPractice(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	home := b.mustGet("/")
	hero := between(t, home, `<section class="hero`, "</section>")
	lede := between(t, hero, `<p class="lede"`, "</p>")
	has(t, strings.ToLower(tagless(lede)), "learn", "questions")
	has(t, hero, `class="hero-act"`, `href="/signup"`, "Start the 7-day trial")
	hasNot(t, home, "data-specimen", "data-memory-field", "/static/field.js", "plain-list", "plain-row",
		"How Scry works", "Try a session", "Hanlon's razor", "Return to check", "data-answer-input", `action="/study/answer"`)
	for _, path := range []string{"/static/app.css", "/static/app.js"} {
		body, _ := staticAsset(t, w, path)
		hasNot(t, body, ".specimen", "data-specimen", "data-memory-field", ".plain-row")
	}
}

func TestDesign_IllustratedLandingIsDecorativeAndScoped(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	home := b.mustGet("/")
	has(t, home, "/static/playground/plates.js?v=", "/static/playground/press.css?v=")
	hero := between(t, home, `<section class="hero`, "</section>")
	footer := between(t, home, "<footer", "</footer>")
	for _, area := range []string{hero, footer} {
		// Static artwork remains available when the enhancement never runs.
		has(t, area, "<img", `alt=""`)
		canvas := between(t, area, "<canvas", ">")
		has(t, canvas, "data-plate", `aria-hidden="true"`)
	}
	has(t, hero, `data-plate="globe"`, "/static/playground/globe.jpg?v=")
	has(t, footer, `data-plate="delphi"`, "/static/playground/delphi.jpg?v=")
	hasNot(t, home, "Design playground", "/static/playground/press.js", "/static/playground/compare.css")
	plates, _ := staticAsset(t, w, "/static/playground/plates.js")
	has(t, plates, "root.dataset.print ||= 'fine'", "(prefers-reduced-motion: reduce)", "reduce.matches")
	press, _ := staticAsset(t, w, "/static/playground/press.css")
	has(t, press, "(prefers-reduced-motion: no-preference)", "details[open]::details-content", "--mb-reveal-dot", "transition: rotate")
	hasNot(t, press, "↗", ".return svg")
	for _, path := range []string{"/signin", "/signup"} {
		has(t, b.mustGet(path), `class="plate account-print"`, `data-plate="delphi"`)
	}
	b.signUp("landing-illustrations@example.com")
	b.addSet("kitchen-numbers")
	hasNot(t, between(t, b.mustGet("/study"), `<main id="main"`, "</main>"), "data-plate", "/static/playground/")
}
