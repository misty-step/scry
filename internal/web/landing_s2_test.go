package web_test

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

func TestS2PublicLandingIsSelfHostedWithIntegrationsConfigured(t *testing.T) {
	rig := newCSPRig(t, true, true)
	resp, err := noRedirect().Get(rig.srv.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET / = %d, want 200", resp.StatusCode)
	}

	policy := parseCSP(t, resp.Header.Get("Content-Security-Policy"))
	for _, directive := range []string{"script-src", "style-src", "font-src", "connect-src"} {
		exactly(t, policy, directive, "'self'")
	}
	exactly(t, policy, "frame-src", "'none'")

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	page := string(body)
	has(t, page, `href="/static/app.css?v=`, `src="/static/app.js?v=`, `href="/static/landing.css?v=`, `src="/static/landing.js?v=`,
		"data-constellation", "data-landing-theme", `href="https://mistystep.io/"`)
	hasNot(t, page, "<style", "<script>", " style=", "clerk.browser.js", "js.stripe.com", "FSRS", "Factory", "Quintessence")
	for _, match := range regexp.MustCompile(`<script[^>]+src="([^"]+)"`).FindAllStringSubmatch(page, -1) {
		if !strings.HasPrefix(match[1], "/static/") {
			t.Errorf("landing script is not local: %q", match[1])
		}
	}
	for _, match := range regexp.MustCompile(`<a[^>]+href="https?://[^>]+>`).FindAllString(page, -1) {
		has(t, match, `target="_blank"`, `rel="noopener noreferrer"`)
	}
}

func TestS2PublicLandingKeepsTheStageFooterAndSignupLinksScopedToHome(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	home := b.mustGet("/")
	has(t, home, `href="#practice"`, `id="practice"`, `href="#features"`, `id="features"`, `href="#trial"`, `id="trial"`,
		`href="#privacy"`, `id="privacy"`, `href="/signup"`, `href="/signin"`, "MISTY STEP",
		`<footer class="landing-footer foot-public"`, "landing-footer-stone")
	for _, path := range []string{"/signin", "/signup"} {
		hasNot(t, b.mustGet(path), "data-landing-stage", "landing-footer", "/static/landing.js", "/static/landing.css")
	}
}
