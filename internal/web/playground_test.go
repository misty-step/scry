package web_test

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

// PRINT-1 is deliberately public and self-contained, with no user session.
// scripts/verify-playground.mjs also exercises the comparison in a browser.
func TestStory_PRINT_1_DesignPlayground(t *testing.T) {
	w := newWorld(t)
	get := func(path, mime string) string {
		t.Helper()
		res, err := http.Get(w.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 200 || len(b) == 0 || !strings.HasPrefix(res.Header.Get("Content-Type"), mime) {
			t.Fatalf("%s: %d %q (%d bytes)", path, res.StatusCode, res.Header.Get("Content-Type"), len(b))
		}
		if len(res.Cookies()) > 0 {
			t.Errorf("session created for %s", path)
		}
		if path == "/playground" && res.Header.Get("X-Robots-Tag") != "noindex, nofollow" {
			t.Error("exclude the playground from search indexes")
		}
		return string(b)
	}
	html := get("/playground", "text/html")
	has(t, html, `name="print"><option value="fine">Fine</option>`, `value="regular">Regular`, `value="coarse">Coarse`)
	for _, want := range []string{"Design A", "Design B", "Design C", "Design D", "Design E", "Design F", "Footer", "Copy link", "Customize", "Halftone", "Motion", "Illustration"} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %s", want)
		}
	}
	home := get("/", "text/html")
	hasNot(t, home, "Design playground", "compare.css", "press.js", "segment.js", "art-sappho")
	for _, page := range []string{home, html} {
		has(t, page, `data-edition="c" data-ending="a"`, `data-plate="globe"`, `data-plate="delphi"`, `href="/signup"`, `href="/signin"`)
		hasNot(t, page, "data-specimen", "Try a session", "Sample lesson", "study.js")
		footer := between(t, page, "<footer", "</footer>")
		has(t, footer, `href="#top"`, `href="https://mistystep.io/"`, `<details name="about"><summary>`)
		hasNot(t, footer, "<svg", "↗", "↑")
	}
	for _, name := range []string{"compare.css", "press.css", "plates.js", "segment.js", "press.js"} {
		path := "/static/playground/" + name
		if !strings.Contains(html, path) {
			t.Errorf("missing %s", name)
		}
		get(path, "")
	}
	for _, name := range []string{"sappho", "delphi", "globe", "frieze", "owl", "gate", "atlas"} {
		get("/static/playground/"+name+".jpg", "image/jpeg")
	}
}
