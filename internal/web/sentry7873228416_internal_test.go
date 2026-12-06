package web

import (
	"regexp"
	"sort"
	"strings"
	"testing"
)

// Sentry scry #7873228416 arrived as code=DOMException: app.js knew only a
// few DOMException names and sent every other one as the bare class, so the
// event could not say what failed. app.js and the server must name the same
// closed set: every standard DOMException name and JavaScript error class.
func TestClientErrorClassesMatchAppJS(t *testing.T) {
	src, err := staticFS.ReadFile("static/app.js")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`var classes = new RegExp\(((?:"[^"]*"\s*\+?\s*)+)\);`).FindSubmatch(src)
	if m == nil {
		t.Fatal("app.js has no `var classes = new RegExp(...)` list")
	}
	var joined strings.Builder
	for _, lit := range regexp.MustCompile(`"([^"]*)"`).FindAllSubmatch(m[1], -1) {
		joined.Write(lit[1])
	}
	body := strings.TrimSuffix(strings.TrimPrefix(joined.String(), "^("), ")$")
	client := strings.Split(body, "|")
	var server []string
	for name := range errorClasses {
		if name != "UnhandledRejection" { // the server's fallback, never sent by app.js
			server = append(server, name)
		}
	}
	sort.Strings(client)
	sort.Strings(server)
	if strings.Join(client, ",") != strings.Join(server, ",") {
		t.Fatalf("app.js classes and server errorClasses differ:\napp.js %v\nserver %v", client, server)
	}
	for _, name := range []string{"InvalidStateError", "NotAllowedError", "QuotaExceededError", "NotSupportedError", "TimeoutError", "SecurityError", "AbortError"} {
		ev, ok := sanitizeClientReport(clientReport{Kind: "unhandled_rejection", ErrorClass: name}, uriPolicy{})
		if !ok || ev.code != name {
			t.Errorf("unhandled_rejection %q = %q, want the DOMException name", name, ev.code)
		}
	}
	for _, code := range []string{"clerk_load_failed", "clerk_mount_failed"} {
		if ev, _ := sanitizeClientReport(clientReport{Kind: "integration_error", Code: code}, uriPolicy{}); ev.code != code {
			t.Errorf("integration_error %q = %q, want it kept", code, ev.code)
		}
	}
}
