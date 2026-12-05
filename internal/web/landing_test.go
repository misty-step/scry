package web_test

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

func TestLandingS2_SelfHostedWithStrictCSP(t *testing.T) {
	rig := newCSPRig(t, true, true)
	res, err := rig.srv.Client().Get(rig.srv.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET / returned %d", res.StatusCode)
	}
	csp := parseCSP(t, res.Header.Get("Content-Security-Policy"))
	for _, directive := range []string{"script-src", "style-src", "font-src", "connect-src"} {
		exactly(t, csp, directive, "'self'")
	}
	exactly(t, csp, "frame-src", "'none'")
	page := string(body)
	has(t, page, "/static/landing.css?v=", "/static/landing.js?v=", "landing-emblem", "memory-chart")
	hasNot(t, page, "<style", "<script>", " style=", clerkTestDomain, "Reset preview")
	for _, tag := range regexp.MustCompile(`<a\b[^>]+href="https://[^"]+"[^>]*>`).FindAllString(page, -1) {
		has(t, tag, `target="_blank" rel="noopener noreferrer"`)
	}
	for _, cta := range regexp.MustCompile(`<a class="landing-cta"[^>]+>([^<]+)`).FindAllStringSubmatch(page, -1) {
		if words := len(strings.Fields(cta[1])); words < 2 || words > 3 {
			t.Errorf("CTA %q has %d words", cta[1], words)
		}
	}
}

func TestLandingS2_ThemePreferenceRendersBeforeScript(t *testing.T) {
	w := newWorld(t)
	for _, tc := range []struct{ cookie, theme, color string }{
		{"light", "light", "#FFFFFF"},
		{"dark", "dark", "#12101A"},
		{"", "", ""},
		{"invalid", "", ""},
	} {
		t.Run(tc.cookie, func(t *testing.T) {
			cookies := map[string]string{"scry_landing_theme": tc.cookie}
			page := open(t, w, "/", cookies).body
			if tc.theme == "" {
				has(t, page, `media="(prefers-color-scheme: light)"`, `media="(prefers-color-scheme: dark)"`)
				hasNot(t, page, `<html lang="en" data-theme=`)
				return
			}
			has(t, page, `<html lang="en" data-theme="`+tc.theme+`"`,
				`<meta name="theme-color" content="`+tc.color+`" data-theme-color>`)
			// A public choice is local to the landing page.
			hasNot(t, open(t, w, "/signin", cookies).body, `<html lang="en" data-theme=`)
		})
	}
}
