package web_test

import (
	"html"
	"strings"
	"testing"
)

func TestStory_S138_1_TheLandingPageSaysRememberEverything(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	home := b.mustGet("/")

	// The page's one h1 is the new headline, in Display type.
	if n := strings.Count(home, "<h1"); n != 1 {
		t.Errorf("the landing page has %d h1 elements, want exactly 1", n)
	}
	hero := between(t, home, `<section class="hero`, "</section>")
	headline := between(t, hero, `<h1 class="display"`, "</h1>")
	if got := strings.Join(strings.Fields(tagless(headline)), " "); got != "Remember everything." {
		t.Errorf("hero headline = %q, want Remember everything.", got)
	}

	// The browser tab and link previews.
	has(t, home, "<title>Remember everything · scry</title>",
		`<meta property="og:title" content="Remember everything · scry">`)

	// The old headline is gone from everything a visitor can see, in any
	// escaping.
	for _, form := range []string{"Keep what's worth knowing", "Keep what&#39;s worth knowing", "Keep what&rsquo;s worth knowing"} {
		hasNot(t, home, form)
	}
	if strings.Contains(html.UnescapeString(home), "Keep what's worth knowing") {
		t.Error("the landing page still contains \"Keep what's worth knowing\"")
	}

	has(t, home,
		`<meta name="description" content="Scry gets what's worth knowing into your head and keeps it there, for the fewest minutes a day.">`,
		`<meta property="og:description" content="Scry gets what's worth knowing into your head and keeps it there, for the fewest minutes a day.">`)
}

func TestDesign_S138_1_HeadlineKeepsDisplay(t *testing.T) {
	w := newWorld(t)
	sheet, _ := staticAsset(t, w, "/static/app.css")
	has(t, sheet, `--serif: "Instrument Serif",`)
	has(t, cssRule(t, sheet, ".display"), "font: 400 var(--display)/", "var(--serif);")
	press, _ := staticAsset(t, w, "/static/playground/press.css")
	has(t, cssRule(t, press, ".public-print .display"), "var(--serif)")
	has(t, cssRule(t, press, ".public-print .display span"), "display: block")
}
