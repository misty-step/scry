package web_test

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestChrome_ThemeToggleCyclesAndReturnsWithoutJavaScript(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("chrome-theme@example.com")
	b.addSet("nato-alphabet")
	const route = "/library?q=letters"
	page := b.mustGet(route)
	for _, mode := range []struct {
		current, name, next, nextName string
	}{
		{"system", "Auto", "light", "Light"},
		{"light", "Light", "dark", "Dark"},
		{"dark", "Dark", "system", "Auto"},
	} {
		if n := strings.Count(page, "data-theme-switch"); n != 1 {
			t.Fatalf("theme control count = %d, want 1", n)
		}
		toggle := between(t, page, "data-theme-switch", "</form>")
		has(t, toggle, `name="return_to" value="`+route+`"`,
			`name="theme" value="`+mode.next+`" data-theme-choice="`+mode.current+`"`,
			`aria-label="Theme: `+mode.name+`. Switch to `+mode.nextName+`."`)
		status, returned := b.post("/settings/theme", "theme", mode.next, "return_to", route)
		if status != http.StatusOK || b.path != "/library" {
			t.Fatalf("theme submit = %d at %s", status, b.path)
		}
		page = returned
	}
	form := url.Values{"csrf": {b.csrf}, "theme": {"dark"}}
	req, err := http.NewRequest(http.MethodPost, w.srv.URL+"/settings/theme", strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("X-Requested-With", "fetch")
	if status, _ := b.do(req); status != http.StatusNoContent {
		t.Fatalf("in-place theme save = %d", status)
	}
	has(t, b.mustGet("/settings"), `value="dark" checked`)
	hasNot(t, w.browser().mustGet("/signin"), "data-theme-switch", "Made to stick.")
}

func TestChrome_SettingsGroupsTokenCopyAndStudioFooter(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("chrome-settings@example.com")
	b.addSet("nato-alphabet")
	settings := b.mustGet("/settings")
	has(t, settings, "Study & scheduling", "Time zone", "Voice & API tokens",
		"Voice and agent setup", `href="/llms.txt"`, "Appearance & notifications",
		"Account & billing", "Manage plan and billing", "Your data")
	footer := between(t, settings, `<footer class="foot-app">`, "</footer>")
	has(t, footer, "Made to stick.", "Set in Geist & Geist Mono.", "Back to Study",
		`<kbd>G</kbd><kbd>S</kbd>`, `target="_blank" rel="noopener noreferrer"`,
		"data-feedback-open", `href="/billing"`, `action="/signout"`)
	status, created := b.post("/settings/tokens", "name", "Muse")
	if status != http.StatusOK {
		t.Fatalf("create token = %d", status)
	}
	token := tokenRE.FindString(created)
	if token == "" {
		t.Fatal("created token missing")
	}
	copyPanel := between(t, created, `class="token-new" data-capture-private`, "</div>")
	has(t, copyPanel, `data-token-value>`+token, "data-token-copy", `data-token-status role="status"`)
	has(t, created, `class="token-example" data-capture-private`)
	hasNot(t, b.mustGet("/settings"), token)
}
