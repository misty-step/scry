package web_test

import (
	"net/http"
	"strings"
	"testing"
)

func TestStory_ATLAS1_ATLAS2_ExampleAndMemberBoundaries(t *testing.T) {
	w, b, token := agentWorld(t, "atlas@example.test")
	w.addCards(token, "Private work", "Private prompt", "Private answer")
	anon := w.browser()
	has(t, b.mustGet("/library"), `href="/library/atlas"`)
	has(t, b.mustGet("/library/atlas"), "Currents", `name="csrf"`)
	hasNot(t, b.mustGet("/playground/atlas"), "Private work", "Private prompt", `name="csrf"`, b.csrf)
	query := func(b *browser, url string, csrf string) (int, string) {
		req, _ := http.NewRequest("POST", w.srv.URL+url, strings.NewReader(`{"Currents":true}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-CSRF-Token", csrf)
		return b.do(req)
	}
	if code, _ := query(b, "/library/atlas", ""); code != 403 {
		t.Fatal(code)
	}
	_, body := query(anon, "/library/atlas", "")
	hasNot(t, body, "Private work", `"Traces"`)
	_, body = query(b, "/playground/atlas", b.csrf)
	has(t, body, "Learning science")
	hasNot(t, body, "Private work")
	_, body = query(b, "/library/atlas", b.csrf)
	has(t, body, "Private work", `"Traces"`)
	hasNot(t, body, "Private prompt", "Private answer", "Learning science")
}
