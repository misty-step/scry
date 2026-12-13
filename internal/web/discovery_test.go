package web

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"scry/internal/app"
)

func TestAX4_DiscoveryMatchesRegisteredRoutes(t *testing.T) {
	cfg := app.DefaultConfig()
	cfg.TestMode = true
	server := New(&app.App{Cfg: cfg}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	local := httptest.NewServer(server)
	defer local.Close()
	client := local.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	request := func(method, path, accept string, status int, media string) string {
		t.Helper()
		req, err := http.NewRequest(method, local.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Accept", accept)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != status || !strings.HasPrefix(res.Header.Get("Content-Type"), media) ||
			(method == "HEAD" && len(b) != 0) || (status == 302 && res.Header.Get("Location") != llmsPath) {
			t.Fatalf("%s %s: status %d, headers %v, read error %v", method, path, res.StatusCode, res.Header, err)
		}
		return string(b)
	}
	guide := request("GET", llmsPath, "", 200, "text/plain; charset=utf-8")
	raw := request("GET", openAPIPath, "", 200, jsonType)
	markdown := request("GET", indexPath, "", 200, "text/markdown; charset=utf-8")
	request("HEAD", indexPath, "", 200, "text/markdown; charset=utf-8")
	request("HEAD", llmsPath, "", 200, "text/plain; charset=utf-8")
	request("HEAD", openAPIPath, "", 200, jsonType)
	request("GET", apiRoot, "text/html,application/xhtml+xml", 302, "")
	if links := request("GET", apiRoot, "application/json, text/html;q=0", 200, jsonType); !strings.Contains(links, openAPIPath) {
		t.Fatal("API discovery did not link to OpenAPI")
	}
	for _, want := range []string{"# Scry", "spaced repetition", "[API guide](" + llmsPath + ")", "[OpenAPI description](" + openAPIPath + ")"} {
		if !strings.Contains(markdown, want) {
			t.Errorf("Markdown home missing %q", want)
		}
	}
	for _, want := range []string{local.URL, "Authorization: Bearer <token>", "Settings → API Tokens", "curl -fsS", "scry-cli stats", "429", `{"error":`} {
		if !strings.Contains(guide, want) {
			t.Errorf("guide missing %q", want)
		}
	}
	var spec struct {
		OpenAPI string
		Info    struct{ Title, Version string }
		Servers []struct{ URL string }
		Paths   map[string]map[string]struct {
			RequestBody struct {
				Required bool
				Content  map[string]struct{ Schema object }
			}
			Responses map[string]object
			Security  []object
		}
		Components struct{ SecuritySchemes map[string]map[string]string }
	}
	if err := json.Unmarshal([]byte(raw), &spec); err != nil || spec.OpenAPI != "3.1.0" || spec.Info.Title == "" ||
		spec.Info.Version == "" || len(spec.Servers) != 1 || spec.Servers[0].URL != local.URL || spec.Components.SecuritySchemes["bearerAuth"]["scheme"] != "bearer" {
		t.Fatalf("malformed OpenAPI 3.1 discovery document: %v", err)
	}
	if media, ok := spec.Paths[indexPath]["get"].Responses["200"]["content"].(map[string]any); !ok || media["text/markdown"] == nil {
		t.Fatal("OpenAPI does not describe the Markdown response")
	}
	speech := spec.Paths["/api/v1/study/speech"]["post"]
	if !speech.RequestBody.Required || len(speech.RequestBody.Content) != 1 ||
		speech.RequestBody.Content["audio/wav"].Schema["format"] != "binary" ||
		!strings.Contains(guide, "16-bit PCM") || !strings.Contains(guide, "caught") {
		t.Error("speech discovery must document raw WAV input and whether speech was caught")
	}
	for _, code := range []string{"200", "401", "402", "413", "415", "429", "503"} {
		if media, ok := speech.Responses[code]["content"].(object); !ok || media[jsonType] == nil {
			t.Errorf("speech response %s needs a JSON schema", code)
		}
	}
	for _, route := range server.discoveryRoutes() {
		method, path, _ := strings.Cut(route.pattern, " ")
		op := spec.Paths[path][strings.ToLower(method)]
		if !strings.Contains(guide, "- "+route.pattern+" —") || len(op.Responses) == 0 {
			t.Errorf("catalog missing %s", route.pattern)
		}
		if route.access == publicAPI {
			if op.Security == nil || len(op.Security) != 0 || len(spec.Paths[path]["head"].Responses) == 0 {
				t.Errorf("public discovery operation not correctly documented: %s", path)
			}
		} else {
			// Exercise the registered method on the real handler, not a copy of the mux.
			actual := strings.NewReplacer("{id}", "1", "{slug}", "nato-alphabet").Replace(path)
			request(method, actual, "", 401, jsonType)
		}
	}
}
