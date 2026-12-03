package web_test

import (
	"fmt"
	"net/http"
	"regexp"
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
	has(t, between(t, billing, `aria-label="Main">`, "</nav>"), `href="/settings" aria-current="page"`)
	has(t, billing, `id="billing" aria-labelledby="billing-title"`, "History", "Your plan, what you have used and what you have been charged.")
	for _, path := range []string{"/study", "/library", "/learn", "/shelf", "/settings", "/billing", "/billing/card"} {
		page := b.mustGet(path)
		footer := between(t, page, `<footer class="foot-app">`, "</footer>")
		has(t, footer, "data-feedback-open", `href="/billing"`, `action="/signout"`)
		hasNot(t, page[:strings.Index(page, "</main>")], "data-feedback-open")
	}
}

func TestStudyCraft_ReviewAdaptsComparisonToAnswerShape(t *testing.T) {
	canonical := "Recall gets harder after some forgetting.\nThat effort strengthens memory."
	for _, tc := range []struct {
		name, submitted, layout string
	}{
		{"idk beside a multiline answer", "idk", "compact"},
		{"numeric answer beside a multiline answer", "42", "compact"},
		{"both answers have multiple lines", "Recall takes effort.\nEffort helps you remember.", "balanced"},
		{"a longer single line beside multiple lines", "Recalling information brings it to mind before the next practice session.", "stacked"},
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
			has(t, review, `data-comparison="`+tc.layout+`"`, canonical)
			has(t, between(t, review, `data-shortcuts>`, "</details>"), "Keyboard shortcuts", "<kbd>Space</kbd>")
		})
	}
}

func TestStudyCraft_CheckingIndicatorRespectsReducedMotion(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("checking-indicator@example.com")
	b.addSet("nato-alphabet")
	has(t, b.mustGet("/study"), `data-checking-indicator aria-hidden="true"`, `role="status" aria-live="polite" data-status`)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, "animation: checking-in 200ms var(--ease-out) both;", "@keyframes checking-spin { to { transform: rotate(1turn); } }",
		".shortcuts-popover, .checking-indicator, .checking-indicator .icon { transition: none; animation: none !important; }")
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, funcBody(t, js, "initStudy"), "hold(check);", "input.readOnly = true;", "release(check);",
		`waitWord(status, "checking")`, `waitWord(status, "still checking")`)
}

// DESIGN.md, Card utilities: Copy ID is a plain text button in the utility
// bar's body type, "turning ink on hover and focus", with no hairline box,
// border, chip, pill or fill. Only Snooze, Delete (and Edit card) take the
// sunken hover fill.
func TestStudyCraft_CopyIDTurnsInkOnHoverAndFocusWithoutAFill(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	has(t, css, ".session .copy-id { margin: 0; color: var(--ink-body); }\n.session .copy-id:focus-visible { color: var(--ink); }",
		".session .copy-id:hover { color: var(--ink); }",
		".session :is(.utility, .shortcuts-trigger):hover:not(:disabled) { background: var(--sunken); color: var(--ink); }")
	for _, m := range regexp.MustCompile(`(?m)^[^{}\n]*\.copy-id[^{}\n]*:(?:hover|focus-visible)[^{}\n]*\{[^}]*\}`).FindAllString(css, -1) {
		if strings.Contains(m, "background") || strings.Contains(m, "border") {
			t.Errorf("Copy ID takes a fill or border on hover or focus: %s", m)
		}
	}
}
