package web_test

import (
	"strings"
	"testing"
)

func TestStory_DAILY_4_SharedImprint(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	check := func(path string) {
		t.Helper()
		page := b.mustGet(path)
		has(t, page, `class="wordmark"`, `class="colophon"`, `data-plate="delphi"`, `class="questions"`, `/static/daily.css?`)
		hasNot(t, page, "speech is simulated", "no real charges or model")
		if strings.Count(page, "<footer ") != 1 {
			t.Errorf("%s footer count", path)
		}
		if path == "/signup" && (strings.Count(page, "7-day trial") != 1 || strings.Count(page, "no card needed") != 1) {
			t.Error("state the terms once")
		}
	}
	for _, p := range []string{"/", "/signup", "/signin"} {
		check(p)
	}
	b.signUp("daily4@example.com")
	b.addSet("kitchen-numbers")
	for _, p := range []string{"/study", "/shelf", "/learn", "/library", "/settings", "/settings/practice", "/billing"} {
		check(p)
	}
}
