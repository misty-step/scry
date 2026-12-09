package web_test

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The masthead is one piece of markup: the header's own tag and the
// wordmark (the canonical L3-S3 mark beside lowercase "scry") are byte for
// byte the same on Study, Topics, Learn and Concept Studio, so the wordmark
// never moves when a concept opens.
func TestDesign_MastheadWordmarkIdenticalOnEveryRouteIncludingStudio(t *testing.T) {
	w := newWorld(t)
	b, card := seedStudio(t, w, "masthead@example.com")
	headerRE := regexp.MustCompile(`<header class="[^"]*">`)
	wordmarkRE := regexp.MustCompile(`(?s)<a class="wordmark" href="/" aria-label="scry, home">.*?</a>`)
	routes := []string{"/study", "/library", "/learn", fmt.Sprintf("/concepts/%d/studio", card.IdeaID)}
	var wantHeader, wantMark string
	for _, route := range routes {
		page := b.mustGet(route)
		header, mark := headerRE.FindString(page), wordmarkRE.FindString(page)
		if header == "" || mark == "" {
			t.Fatalf("%s: no masthead (header %q, wordmark %q)", route, header, mark)
		}
		if !strings.Contains(mark, `<svg class="mark" viewBox="0 0 32 32" width="24" height="24"`) ||
			!strings.HasSuffix(mark, `<span class="wordmark-text">scry</span></a>`) {
			t.Errorf("%s: wordmark is not the canonical mark and lowercase scry: %s", route, mark)
		}
		if wantHeader == "" {
			wantHeader, wantMark = header, mark
			continue
		}
		if header != wantHeader {
			t.Errorf("%s header %s, want %s as on %s", route, header, wantHeader, routes[0])
		}
		if mark != wantMark {
			t.Errorf("%s wordmark differs from %s:\n%s\n%s", route, routes[0], mark, wantMark)
		}
	}
	// Studio's stylesheet never restyles the shared masthead's box: no
	// height, width, padding or wordmark rules of its own. (Its return link
	// may take the phone's second row, as tall as the navigation's.)
	css, err := os.ReadFile("static/studio.css")
	if err != nil {
		t.Fatal(err)
	}
	for _, rule := range regexp.MustCompile(`[^{}\n]*\{[^}]*\}`).FindAllString(string(css), -1) {
		sel := rule[:strings.Index(rule, "{")]
		if regexp.MustCompile(`\.top(-app)?\s*$`).MatchString(sel) && regexp.MustCompile(`(min-|max-)?height|width|padding|margin`).MatchString(rule[len(sel):]) {
			t.Errorf("studio.css resizes the masthead: %s", strings.TrimSpace(rule))
		}
		if strings.Contains(sel, ".wordmark") || strings.Contains(sel, ".mark") || strings.Contains(sel, ".brand") && !strings.Contains(rule, "{ flex-basis: 100%; }") {
			t.Errorf("studio.css restyles the wordmark: %s", strings.TrimSpace(rule))
		}
	}
}

// No colored side stripe anywhere: a selected outline row (Topics' outline
// and the phone Ideas picker share it) is a tonal pill, and no stylesheet
// draws a left border in accent, signal, ink or any tone. Neutral hairline
// dividers (var(--line), var(--ink-ghost)) stay.
func TestDesign_NoColoredLeftBorderStripes(t *testing.T) {
	files, err := filepath.Glob("static/*.css")
	if err != nil || len(files) == 0 {
		t.Fatalf("no stylesheets: %v", err)
	}
	decl := regexp.MustCompile(`border-(?:left|inline-start)(?:-color)?\s*:\s*([^;}]+)`)
	neutral := regexp.MustCompile(`^(?:0|none|\d+px\s+(?:solid|dashed)\s+(?:transparent|var\(--line\)|var\(--ink-ghost\)))$`)
	for _, f := range files {
		css, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range decl.FindAllStringSubmatch(string(css), -1) {
			if v := strings.TrimSpace(m[1]); !neutral.MatchString(v) {
				t.Errorf("%s: colored left border %q", f, strings.TrimSpace(m[0]))
			}
		}
	}
	app, _ := os.ReadFile("static/app.css")
	if !strings.Contains(string(app), ".outline-row[aria-current] { background: color-mix(in srgb, var(--accent) 9%, var(--page)); color: var(--ink); }") {
		t.Error("the selected outline row is not a tonal pill")
	}
	b := newWorld(t).browser()
	b.signUp("pill@example.com")
	b.addSet("kitchen-numbers")
	page := b.mustGet("/library")
	has(t, page, `class="idea-picker"`, `class="outline-row`, `aria-current`)
}
