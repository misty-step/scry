package app_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"scry/internal/app"
	"scry/internal/speech"
	"scry/internal/store"
)

type speechTransport func(*http.Request) (*http.Response, error)

func (f speechTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestVOICE1GeminiTranscribeMetersAudioOnly(t *testing.T) {
	w := newTrialWorld(t)
	const key = "standin-speech-key"
	wav := wav16k(16000)
	calls := 0
	client := &http.Client{Transport: speechTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != "https://generativelanguage.googleapis.com/v1beta/models/gemini-transcribe-1:generateContent" ||
			r.Method != "POST" || r.Header.Get("x-goog-api-key") != key || r.Header.Get("Content-Type") != "application/json" {
			t.Fatal("incorrect Google speech endpoint or headers")
		}
		var payload struct {
			Contents []struct {
				Parts []struct {
					InlineData struct {
						MIMEType string
						Data     []byte
					}
				}
			}
			GenerationConfig struct{ AudioTranscriptionConfig *struct{} }
		}
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&payload); err != nil || len(payload.Contents) != 1 || len(payload.Contents[0].Parts) != 1 ||
			payload.GenerationConfig.AudioTranscriptionConfig == nil {
			t.Fatalf("expected only one recording and no prompt: %v", err)
		}
		data := payload.Contents[0].Parts[0].InlineData
		if data.MIMEType != "audio/wav" || !bytes.Equal(data.Data, wav) {
			t.Fatal("audio changed in transit")
		}
		response := `{"usageMetadata":{"promptTokenCount":25,"candidatesTokenCount":4},"candidates":[{"finishReason":"STOP","content":{"parts":[{"thought":true,"text":"ignore"},{"text":" Bonjour"},{"text":" monde. "}]}}]}`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(response))}, nil
	})}
	w.app.Speech = speech.Gemini{APIKey: key, HTTP: client}
	got, err := w.app.Transcribe(w.ctx, w.user, speech.Audio{Data: wav, Seconds: 1e-9})
	if err != nil || got != "Bonjour monde." || calls != 1 || w.sub(t).UsedMicros != 62 {
		t.Fatalf("transcript %q err %v calls %d cost %d", got, err, calls, w.sub(t).UsedMicros)
	}
}

func TestVOICE1GeminiTranscribeProtectsRecordingsAndKeys(t *testing.T) {
	const private = "standin-private-audio-or-key"
	wav := speech.Audio{Data: wav16k(8000)}
	for _, test := range []struct {
		name string
		code int
		body string
	}{
		{"transport", 0, ""},
		{"redirect", 307, ""},
		{"echoed credential", 401, private},
		{"malformed", 200, private},
		{"error envelope", 200, `{"error":{"message":"` + private + `"}}`},
		{"oversized", 200, `{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}` + strings.Repeat(" ", 1<<20)},
		{"partial", 200, `{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"fragment"}]}}]}`},
		{"missing", 200, `{"candidates":[]}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			g := speech.Gemini{APIKey: private, HTTP: &http.Client{Transport: speechTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if test.code == 0 {
					return nil, errors.New(private)
				}
				return &http.Response{StatusCode: test.code, Header: http.Header{"Location": {"https://other.invalid"}}, Body: io.NopCloser(strings.NewReader(test.body))}, nil
			})}}
			text, err := g.Transcribe(t.Context(), wav)
			if calls != 1 || text != "" || err == nil || strings.Contains(err.Error(), private) {
				t.Fatal("expected one attempt and a private failure without any transcript")
			}
		})
	}
}

func TestVOICE1SpeechLimitIsGlobalAtomicAndBasedOnAudio(t *testing.T) {
	w := newTrialWorld(t)
	other, err := w.app.CreateUser(w.ctx, "second@example.com", "second-subject", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	w.app.Cfg.SpeechMonthlyMinutes = 1
	// Neither silence nor a failed personal allowance hold uses any of
	// the shared minute. A supplied short duration cannot bypass the cap.
	clip := speech.Audio{Data: wav16k(16000 * 15), Seconds: 0.01}
	silent := wav16k(16000)
	clear(silent[44:])
	if got, err := w.app.Transcribe(w.ctx, w.user, speech.Audio{Data: silent}); err != nil || got != "" {
		t.Fatalf("silence: %q, %v", got, err)
	}
	if _, err := w.us.ChangeSubscription(w.ctx, func(s *store.Subscription) { s.UsedMicros = s.AllowanceMicros }); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.Transcribe(w.ctx, w.user, clip); !errors.Is(err, app.ErrAllowance) {
		t.Fatalf("personal cap: %v", err)
	}
	if _, err := w.us.ChangeSubscription(w.ctx, func(s *store.Subscription) { s.UsedMicros = 0 }); err != nil {
		t.Fatal(err)
	}
	w.app.Speech = failingSpeech{}
	if _, err := w.app.Transcribe(w.ctx, w.user, clip); !errors.Is(err, app.ErrSpeechUnavailable) {
		t.Fatalf("provider error: %v", err)
	}
	w.app.Speech = speech.Fake{}
	results := make(chan error, 12)
	for i := range cap(results) {
		user := []store.User{w.user, other}[i%2]
		go func() { _, err := w.app.Transcribe(w.ctx, user, clip); results <- err }()
	}
	admitted := 0
	for range cap(results) {
		switch err := <-results; {
		case err == nil:
			admitted++
		case !errors.Is(err, app.ErrSpeechLimit):
			t.Fatal(err)
		}
	}
	if admitted != 3 {
		t.Fatalf("admitted %d after a 15 second failed call, want 3", admitted)
	}
	var held, seconds int64
	if err := w.st.DB().QueryRow("SELECT (SELECT COUNT(*) FROM reservations), SUM(seconds) FROM usage WHERE kind='speech'").Scan(&held, &seconds); err != nil || held != 0 || seconds != 60 {
		t.Fatalf("held %d seconds %d err %v", held, seconds, err)
	}
}
