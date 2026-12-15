package web_test

import (
	"regexp"
	"strings"
	"testing"
)

// tagless strips markup, leaving the text a reader sees.
func tagless(s string) string { return regexp.MustCompile(`<[^>]*>`).ReplaceAllString(s, "") }

func TestStory_S135_1_TheLandingPageIsCleanOnAPhone(t *testing.T) {
	w := newWorld(t)
	home := w.browser().mustGet("/")
	hero := between(t, home, `<section class="hero`, "</section>")
	header := between(t, home, `<header class="top`, "</header>")
	has(t, header, `href="/signin">Sign in</a>`)
	if n := strings.Count(home, `href="/signin"`); n != 1 {
		t.Errorf("%d sign-in links, want one in the header", n)
	}
	if n := strings.Count(home, `href="/signup"`); n != 1 {
		t.Errorf("%d sign-up links, want one in the hero", n)
	}
	if n := strings.Count(hero, "<a ") + strings.Count(hero, "<button"); n != 1 {
		t.Errorf("%d hero actions, want one signup link", n)
	}
	has(t, hero, `<a class="btn btn-accent" href="/signup">Start the 7-day trial`)
	if n := strings.Count(home, "btn-accent"); n != 1 {
		t.Errorf("%d filled accent controls, want one", n)
	}
	hasNot(t, hero, "Sign in", "<form", "<input", "<textarea")

	// The terms read exactly so, each phrase kept whole, the separator glued
	// to the phrase before it so the line can break only after a " · ".
	m := regexp.MustCompile(`(?s)<p [^>]*data-trial-terms[^>]*>(.*?)</p>`).FindStringSubmatch(hero)
	if m == nil {
		t.Fatal("the hero has no trial terms line")
	}
	if got := tagless(m[1]); got != "7 days free · no card needed · $5/month after" {
		t.Errorf("trial terms = %q", got)
	}
	phrases := regexp.MustCompile(`<span class="nowrap">([^<]*)</span>`).FindAllStringSubmatch(m[1], -1)
	want := []string{"7 days free", " ·", "no card needed", " ·", "$5/month after"}
	if len(phrases) != len(want) {
		t.Fatalf("terms phrases = %q", phrases)
	}
	for i, p := range phrases {
		if p[1] != want[i] {
			t.Errorf("phrase %d = %q, want %q", i, p[1], want[i])
		}
	}
	hasNot(t, hero, "if you keep it", "$5 a month")
}

func TestDesign_S135_1_LandingOnPhones(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, cssRule(t, css, ".nowrap"), "white-space: nowrap;")
	has(t, cssRule(t, css, ".trial-terms-line"), "text-wrap: balance;")
	press, _ := staticAsset(t, w, "/static/playground/press.css")
	has(t, cssRule(t, press, ".public-print .hero"), "min-height: calc(100svh - var(--mast) - var(--tools))")
	has(t, cssRule(t, press, ".plate"), "pointer-events: none")
	phone := between(t, press, "@media (max-width: 760px)", "\n}")
	has(t, between(t, phone, ".public-print .hero {", "}"), "flex-direction: column")
	has(t, between(t, phone, ".hero-act .btn {", "}"), "width: 100%", "min-height:")
}
