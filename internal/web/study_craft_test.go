package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestStudyCraft_SettingsContainsBillingAtTheExistingRoute(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("settings-billing@example.com")
	b.addSet("nato-alphabet")
	general := b.mustGet("/settings")
	has(t, between(t, general, `aria-label="Settings sections">`, "</nav>"),
		`href="/settings" aria-current="page">General`, `href="/billing">Billing`)
	billing := b.mustGet("/billing")
	has(t, between(t, billing, `aria-label="Settings sections">`, "</nav>"),
		`href="/settings">General`, `href="/billing" aria-current="page">Billing`)
	hasNot(t, between(t, billing, `aria-label="Main">`, "</nav>"), `href="/settings"`) // two tabs; Settings is in the footer
	has(t, billing, `id="billing" aria-labelledby="billing-title"`, "History", "Your plan, what you have used and what you have been charged.")
	for _, path := range []string{"/study", "/library", "/learn", "/shelf", "/settings", "/billing", "/billing/card"} {
		page := b.mustGet(path)
		footer := between(t, page, `<footer class="foot-app">`, "</footer>")
		has(t, footer, "data-feedback-open", `action="/signout"`)
		hasNot(t, footer, `href="/billing"`, ">Billing<")
		hasNot(t, page[:strings.Index(page, "</main>")], "data-feedback-open")
	}
}

func TestStudyCraft_ReviewUsesTheSameComparisonForAllAnswerShapes(t *testing.T) {
	canonical := "Recall gets harder after some forgetting.\nThat effort strengthens memory."
	for _, tc := range []struct {
		name, submitted string
	}{
		{"idk beside a multiline answer", "idk"},
		{"numeric answer beside a multiline answer", "42"},
		{"both answers have multiple lines", "Recall takes effort.\nEffort helps you remember."},
		{"a longer single line beside multiple lines", "Recalling information brings it to mind before the next practice session."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			b, token := s139Learner(t, w, "adaptive@example.com")
			body := fmt.Sprintf(`{"items":[{"question":"Why space recall?","answer":%q,"idea":"Learning"}]}`, canonical)
			if status, _ := w.api("POST", "/api/v1/items", token, body); status != http.StatusCreated {
				t.Fatalf("create card = %d", status)
			}
			item, ok := b.current(b.mustGet("/study"))
			if !ok {
				t.Fatal("no waiting card")
			}
			review := b.answer(item, tc.submitted)
			comparison := between(t, review, `class="compare review-compare"`, "data-card-utilities")
			has(t, comparison, "Your answer", "Correct answer", "data-submitted>"+tc.submitted, "data-canonical>"+canonical)
			hasNot(t, comparison, "Full answer", "Full correct answer")
			has(t, between(t, review, `data-shortcuts>`, "</details>"), "Keyboard shortcuts", "<kbd>Space</kbd>")
		})
	}
}

func TestStudyCraft_CheckingIndicatorRespectsReducedMotion(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("checking-indicator@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	has(t, page, `role="status" aria-live="polite" data-status`)
	has(t, page, `data-voice hidden`, `data-mic aria-label="Speak answer"`)
	css, _ := staticAsset(t, w, "/static/app.css")
	hasNot(t, css, "dot-ripple", "--motion-ripple")
	has(t, css, "@keyframes think-wave", "animation: think-wave",
		"@media (prefers-reduced-motion: reduce) {\n  .think-wave i { animation: none;",
		".answer-status .wait-words { position: absolute;")
	hasNot(t, between(t, page, `<main id="main"`, "</main>"), "data-memory-field", "data-plate")
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, funcBody(t, js, "initStudy"), "hold(trigger);", "input.readOnly = true;", "release(trigger);",
		`slow = thinkAfter(status, revealing ? "Revealing answer" : "Checking answer");`)
}
