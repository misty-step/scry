package web_test

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
)

// BOARD-1. scripts/verify-storyboard.mjs also walks the viewer and the note lifecycle.
func TestStory_BOARD_1_ProductStoryboard(t *testing.T) {
	w := newWorld(t)
	get := func(path string) string {
		t.Helper()
		res, err := http.Get(w.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("%s returned %d, %v", path, res.StatusCode, err)
		}
		if path == "/storyboard" {
			if len(res.Cookies()) > 0 || res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("X-Robots-Tag") != "noindex, nofollow" {
				t.Error("review must be isolated from learner sessions and public search")
			}
			has(t, res.Header.Get("Content-Security-Policy"), "connect-src 'self'", "frame-src 'none'")
		}
		return string(body)
	}
	home, playground, board := get("/"), get("/playground"), get("/storyboard")
	hasNot(t, home, "/storyboard")
	has(t, playground, `href="/storyboard"`)
	has(t, board, `href="/playground"`, "Print studies", "Export Markdown", "/static/storyboard/board.js?v=")
	hasNot(t, board, "@example.com", "/static/app.js", "<iframe", "<form action=", "?token=")

	var journeys []struct {
		Title  string
		Frames []struct {
			ID, Title, Action, Path string
			Components              []string
			Print, Motion           bool
		}
	}
	data, err := os.ReadFile("storyboard.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &journeys); err != nil {
		t.Fatal(err)
	}
	routes, ids := map[string]bool{}, map[string]bool{}
	validPath := regexp.MustCompile(`^/[a-z/:_-]*$`)
	for _, j := range journeys {
		if j.Title == "" || len(j.Frames) == 0 {
			t.Fatalf("empty journey %q", j.Title)
		}
		for _, f := range j.Frames {
			if f.ID == "" || ids[f.ID] || !validPath.MatchString(f.Path) || f.Title == "" || f.Action == "" || len(f.Components) == 0 {
				t.Fatalf("incomplete, identifying, or duplicate frame %q", f.ID)
			}
			routes[f.Path], ids[f.ID] = true, true
			has(t, board, `data-id="`+f.ID+`"`)
			if f.Motion {
				path := "/static/storyboard/motion/" + f.ID + ".mp4"
				has(t, board, path+"?v=")
				if clip := get(path); len(clip) < 12 || clip[4:8] != "ftyp" {
					t.Fatalf("invalid clip %q", path)
				}
			}
			variants := []string{"desk", "phone"}
			if f.Print {
				variants = append(variants, "print-desk", "print-phone")
			}
			for _, v := range variants {
				path := "/static/storyboard/" + v + "/" + f.ID + ".webp"
				has(t, board, path+"?v=")
				img := get(path)
				if len(img) < 12 || img[:4] != "RIFF" || img[8:12] != "WEBP" {
					t.Fatalf("invalid capture %q", path)
				}
			}
		}
	}
	// Keep this inventory tied to registered learner pages. JSON endpoints,
	// downloads, redirects and HTML fragments do not own a page.
	src, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, match := range regexp.MustCompile(`mux\.Handle\("GET ([^"]+)", s\.(?:public|member|authed)\(`).FindAllSubmatch(src, -1) {
		path := string(match[1])
		switch path {
		case "/study/prefetch", "/study/ideas", "/settings/reminders/key", "/settings/export", "/plan/{proposal}/check", "/concepts/{id}/tutor":
			continue
		case "/diagrams/{id}":
			path = "/diagrams/delayed-judgment"
		}
		path = strings.NewReplacer("{$}", "", "{id}", ":id", "{proposal}", ":id").Replace(path)
		if !routes[path] {
			t.Errorf("missing learner page %q", path)
		}
	}
	if !routes["/offline"] || !ids["study-flag"] || !ids["study-almost"] || !ids["library-learning"] || !ids["account-faq"] {
		t.Error("missing key storyboard states")
	}
}
