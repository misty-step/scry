package web_test

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"scry/internal/auth"
)

// Slice 12: under Clerk auth every structured request line carries the
// signed-in learner's id, as it already did under local auth.
func TestClerkRequestLogsCarryUserID(t *testing.T) {
	w := newWorld(t)
	w.app.Auth = &auth.Clerk{SecretKey: "stand-in-only", Resolve: func(_ context.Context, token, _ string) (string, string, error) {
		if token != "verified" {
			return "", "", errors.New("verify email")
		}
		return "user_clerk_log", "logged@example.com", nil
	}}
	b := w.browser()
	target, _ := url.Parse(w.srv.URL)
	b.c.Jar.SetCookies(target, []*http.Cookie{{Name: "__session", Value: "verified"}})
	b.get("/billing")
	b.get("/settings")
	u := w.user("logged@example.com")
	if u.ID == 0 {
		t.Fatal("no learner")
	}
	// A signed-out request logs user 0.
	anon := w.browser()
	anon.c.Jar.SetCookies(target, []*http.Cookie{{Name: "__session", Value: "forged"}})
	anon.get("/settings")

	seen := map[string]float64{}
	var anonUser float64 = -1
	sc := bufio.NewScanner(strings.NewReader(w.logs.String()))
	sc.Buffer(make([]byte, 0, 1<<20), 1<<20)
	for sc.Scan() {
		var line map[string]any
		if err := json.Unmarshal(sc.Bytes(), &line); err != nil || line["msg"] != "request" {
			continue
		}
		path, _ := line["path"].(string)
		user, _ := line["user"].(float64)
		if path == "/billing" || path == "/settings" {
			if _, ok := seen[path]; !ok {
				seen[path] = user
			} else if path == "/settings" {
				anonUser = user
			}
		}
	}
	if seen["/billing"] != float64(u.ID) || seen["/settings"] != float64(u.ID) {
		t.Fatalf("Clerk request logs user = %v, want %d\n%s", seen, u.ID, w.logs.String())
	}
	if anonUser != 0 {
		t.Fatalf("signed-out request logged user %v", anonUser)
	}
}

// /healthz keeps the fields the deploy gate and scry-watch read, and adds
// readiness: build, mode and adapter labels, never a credential.
func TestHealthzReadinessFields(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.BuildSHA = "0123abc"
	w.app.Auth = &auth.Clerk{PublishableKey: "pk_test_standin", SecretKey: "sk_test_SHOULDNOTLEAK"}
	check := func(wantStatus int) string {
		t.Helper()
		get := func(path string) string {
			t.Helper()
			resp, err := http.Get(w.srv.URL + path)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			raw, err := io.ReadAll(resp.Body)
			if err != nil {
				t.Fatal(err)
			}
			if resp.StatusCode != wantStatus || resp.Header.Get("Cache-Control") != "no-store" ||
				resp.Header.Get("Content-Type") != "application/json; charset=utf-8" {
				t.Fatalf("%s: status %d, headers %v, body %s", path, resp.StatusCode, resp.Header, raw)
			}
			return string(raw)
		}
		body := get("/healthz")
		if alias := get("/api/health"); alias != body {
			t.Fatalf("health alias returned %s, want %s", alias, body)
		}
		return body
	}
	body := check(http.StatusOK)
	var h map[string]any
	if err := json.Unmarshal([]byte(body), &h); err != nil {
		t.Fatal(err)
	}
	if h["service"] != "scry" || h["status"] != "ok" || h["database"] != "ok" || h["db"] != true {
		t.Fatal(body)
	}
	if h["build_sha"] != "0123abc" || h["mode"] != "test" || h["auth_mode"] != "clerk-test" || h["billing_mode"] != "test" {
		t.Fatal(body)
	}
	for _, k := range []string{"grading", "drafting", "explainer", "speech"} {
		if h[k] != false {
			t.Fatalf("%s = %v with test adapters", k, h[k])
		}
	}
	p, _ := h["providers"].(map[string]any)
	if p["grading"] != "spy" || p["drafting"] != "spy" || p["auth"] != "clerk-test" || p["explainer"] != "none" {
		t.Fatal(p)
	}
	if strings.Contains(body, "SHOULDNOTLEAK") || strings.Contains(body, "sk_") || strings.Contains(body, "pk_") {
		t.Fatalf("/healthz leaks a key: %s", body)
	}
	w.store.Close()
	body = check(http.StatusServiceUnavailable)
	if !strings.Contains(body, `"service":"scry"`) || !strings.Contains(body, `"status":"unhealthy"`) {
		t.Fatal(body)
	}
}
