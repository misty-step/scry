package web_test

import (
	"net/http"
	"strings"
	"testing"
)

func TestVOICE1_OnlyAskingAndPracticeCanUseTheMicrophone(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	check := func(path, microphone string) {
		t.Helper()
		response, err := b.c.Get(w.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if got := response.Header.Get("Permissions-Policy"); got != "microphone="+microphone+", camera=(), geolocation=()" {
			t.Errorf("%s: permissions %q", path, got)
		}
	}
	check("/signin", "()")
	b.signUp("voice-test@example.com")
	check("/study", "()")
	hasNot(t, b.mustGet("/study"), "data-voice", "/static/voice.js", "/static/recorder.js")
	check("/learn", "(self)")
	has(t, b.mustGet("/learn"), "data-ask-input", "data-voice", "/static/voice.js", "/static/recorder.js")
	b.addSet("nato-alphabet")
	check("/library", "()")
	check("/study", "(self)")
	page := b.mustGet("/study")
	has(t, page, `data-mic aria-label="Speak answer"`, `data-voice-cancel hidden`, "/static/voice.js", "/static/recorder.js")
	req, _ := http.NewRequest("POST", w.srv.URL+"/study/speech", strings.NewReader("say:invalid"))
	req.Header.Set("Content-Type", "audio/wav")
	if status, _ := b.do(req); status != http.StatusForbidden {
		t.Fatalf("speech without CSRF: %d", status)
	}
}
