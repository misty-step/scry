package main

import (
	"strings"
	"testing"

	"scry/internal/speech"
)

func TestVOICE1GeminiSpeechConfiguration(t *testing.T) {
	const key = "gemini-key-standin"
	modeEnv(t, "live", liveKeys, map[string]string{"SCRY_GEMINI_API_KEY": key, "OPENAI_API_KEY": ""})
	a, err := tryBuild(t)
	if err != nil {
		t.Fatal(err)
	}
	status, raw, h := getHealthz(t, a)
	if status != 200 || strings.Contains(raw, key) || h["speech"] != true || h["speech_route"] != "generateContent" ||
		h["models"].(map[string]any)["speech"] != speech.GeminiModel || h["providers"].(map[string]any)["speech"] != "gemini" ||
		h["providers"].(map[string]any)["drafting"] != "openrouter" || a.Cfg.SpeechMonthlyMinutes != 600 {
		t.Fatal("expected a private Gemini route and the default monthly limit, leaving other providers unchanged")
	}
	modeEnv(t, "test", map[string]string{"SCRY_GEMINI_API_KEY": key, "SCRY_SPEECH_MONTHLY_MINUTES": "0"})
	if a, err := tryBuild(t); err != nil || a.Speech.Name() != "test" || a.Cfg.SpeechMonthlyMinutes != 0 {
		t.Fatalf("test mode or zero-minute limit ignored: %v", err)
	}
	for _, bad := range []string{"-1", "0.5", "9999999999999999"} {
		modeEnv(t, "test", map[string]string{"SCRY_SPEECH_MONTHLY_MINUTES": bad})
		mustFail(t, "SCRY_SPEECH_MONTHLY_MINUTES")
	}
	for _, bad := range []map[string]string{
		{"SCRY_GEMINI_API_KEY": "eyJhbGci.bad.jwt"},
		{"SCRY_SPEECH_MODEL": "another/model"},
		{"SCRY_SPEECH_ROUTE": "chat"},
	} {
		modeEnv(t, "live", liveKeys, map[string]string{"SCRY_GEMINI_API_KEY": key}, bad)
		mustFail(t, "SCRY_GEMINI_API_KEY")
	}
}
