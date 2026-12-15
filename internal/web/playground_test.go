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
	for _, want := range []string{"Design A", "Design B", "Design C", "Phases", "Study", "Answer", "Lesson", "Topics", "Finish", "Footer", "Logos", "Copy link"} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %s", want)
		}
	}
	for _, name := range []string{"manaburn.css", "study.css", "press.css", "plates.js", "study.js", "segment.js", "press.js"} {
		path := "/static/playground/" + name
		if !strings.Contains(html, path) {
			t.Errorf("missing %s", name)
		}
		get(path, "")
	}
	for _, name := range []string{"memory", "delphi", "globe", "frieze", "owl", "moon"} {
		get("/static/playground/"+name+".jpg", "image/jpeg")
	}
}
