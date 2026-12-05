package web_test

import (
	"html"
	"strings"
	"testing"
)

// [S138-1] The landing page headline and metadata say “Remember everything.”
func TestStory_S138_1_TheLandingPageSaysRememberEverything(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	home := b.mustGet("/")

	// The page has a single headline.
	if n := strings.Count(home, "<h1"); n != 1 {
		t.Errorf("the landing page has %d h1 elements, want exactly 1", n)
	}
	has(t, home, `<h1 id="landing-title">Remember <em>everything.</em></h1>`)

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

	// The landing page still introduces the learning loop and shows a sample card.
	has(t, home,
		"Active recall and spaced repetition",
		`<a class="landing-cta" href="/signup">Start studying`,
		`<figure class="specimen"`,
		`<meta name="description" content="Scry gets what's worth knowing into your head and keeps it there, for the fewest minutes a day.">`,
		`<meta property="og:description" content="Scry gets what's worth knowing into your head and keeps it there, for the fewest minutes a day.">`)
}

func TestDesign_S138_1_HeadlineUsesLocalSerifAndTwoLines(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/landing.css")
	has(t, css, `url("/static/fonts/InstrumentSerif-Regular.woff2")`, `url("/static/fonts/InstrumentSerif-Italic.woff2")`)
	has(t, cssRule(t, css, ".hero-copy h1 em"), "display: block;")
}
