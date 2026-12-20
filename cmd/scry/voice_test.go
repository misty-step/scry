package main

import (
	"testing"
)

func TestVOICE1RetiredSpeechConfiguration(t *testing.T) {
	const key = "standin"
	modeEnv(t, "live", liveKeys, map[string]string{"SCRY_GEMINI_API_KEY": key})
	mustFail(t, "SCRY_GEMINI_API_KEY")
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
