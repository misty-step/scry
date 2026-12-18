package web_test

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

// The playground uses only public assets even if the browser has an account.
// scripts/verify-explore.mjs drives the six designs and checks their effects.
func TestStory_EXPLORE1_EXPLORE2_IsolatedDiscovery(t *testing.T) {
	w := newWorld(t)
	res, err := http.Get(w.srv.URL + "/playground/explore")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("X-Robots-Tag") != "noindex, nofollow" ||
		len(res.Cookies()) != 0 || !strings.Contains(res.Header.Get("Content-Security-Policy"), "script-src 'self'") {
		t.Fatalf("expected independent playground, got %d %v", res.StatusCode, res.Header)
	}
	b, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	page := string(b)
	has(t, page, "Example library", "Compare six designs", "Reset changes")
	hasNot(t, page, "/api/", "/study", "/library/", "/static/app.js", "<form")
	for _, letter := range "abcdef" {
		has(t, page, `href="#`+string(letter)+`"`)
	}
	for _, file := range []string{"library.js", "studies.js", "prints.js", "studies.css"} {
		has(t, page, "/static/explore/"+file+"?v=")
	}
}
