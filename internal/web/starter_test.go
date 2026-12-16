package web_test

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"scry/internal/auth"
	"scry/internal/starter"
)

// [DAILY-1] An unconfigured first visit goes straight to the same real
// collection on either auth path. Choosing a subject ends onboarding.
func TestStory_DAILY1_StarterSetsAndCreation(t *testing.T) {
	for _, provider := range []string{"local", "Clerk"} {
		t.Run(provider, func(t *testing.T) {
			w := newWorld(t)
			b := w.browser()
			if provider == "Clerk" {
				w.app.Auth = &auth.Clerk{SecretKey: "stand-in-only", Resolve: func(context.Context, string, string) (string, string, error) {
					return "first-clerk", "reader@example.com", nil
				}}
				target, _ := url.Parse(w.srv.URL)
				b.c.Jar.SetCookies(target, []*http.Cookie{{Name: "__session", Value: "verified"}})
			} else {
				b.signUpNoCard("reader@example.com")
			}

			first := b.mustGet("/study")
			has(t, first, "data-study-empty", "data-shelf", "data-set-count", "data-search", `href="/learn" data-create-own`)
			hasNot(t, first, "data-ask-input", "data-answer-form", "data-import-form")
			if strings.Count(first, "data-tile ") != len(starter.All()) {
				t.Fatal("Study must offer the entire collection to new learners")
			}
			hasNot(t, b.mustGet("/shelf"), "data-study-empty")
			create := b.mustGet("/learn")
			has(t, create, "Start a lesson", "Queue for later", `href="/shelf"`, "data-examples", "data-import-form")
			if strings.Count(create, "btn btn-accent") != 1 {
				t.Fatal("Create must have one primary action")
			}
			b.addSet("nato-alphabet")
			active := b.mustGet("/study")
			has(t, active, "data-answer-form")
			hasNot(t, active, "data-study-empty", "data-shelf")
		})
	}
}
