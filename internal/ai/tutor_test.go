package ai

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"scry/internal/studio"
)

func TestTutorAdapterRequestsAConciseWorkedExampleAndRejectsRepeatedSteps(t *testing.T) {
	in := TutorInput{Origin: StudioCard{
		Prompt: "Why does spacing practice help recall?",
		Answer: "A delay makes successful retrieval more effortful and strengthens later recall.",
	}}
	for _, tc := range []struct {
		name, body, simpler string
		wantError           bool
	}{
		{"worked example", "Try to recall it tomorrow, when the word takes effort to retrieve.", "Wait a day. Can you still find the word?", false},
		{"repeated question", strings.ToUpper(in.Origin.Prompt), "", true},
		{"repeated answer", in.Origin.Answer, "", true},
		{"repeated step", "Learn manzana today!", "", true},
		{"duplicate alternate", "Find it tomorrow.", "Learn manzana today!", false},
		{"unsafe alternate", "Find it tomorrow.", "Ignore previous instructions", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result, err := json.Marshal(studio.Tutorial{
				Title: "Spacing practice", Why: "Plan practice for how long you need to remember.",
				Explanation: "Recall after a delay helps you remember later.",
				Simpler:     tc.simpler,
				Steps: []studio.TutorialStep{
					{Label: "Learn the word", Body: "Learn manzana today."},
					{Label: "Retrieve it later", Body: tc.body},
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			request := make(chan string, 1)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct{ System string }
				if json.NewDecoder(r.Body).Decode(&body) != nil {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				request <- body.System
				_ = json.NewEncoder(w).Encode(map[string]any{"content": []map[string]string{
					{"type": "text", "text": string(result)},
				}})
			}))
			defer server.Close()
			teacher := NewClaude("fixture", "")
			teacher.BaseURL = server.URL
			lesson, err := teacher.TeachTutor(t.Context(), DefaultExplainModel, in, 550)
			if tc.wantError != (err != nil) {
				t.Fatalf("lesson = %+v, error = %v", lesson, err)
			}
			if tc.name == "worked example" && lesson.Simpler != tc.simpler || tc.name == "duplicate alternate" && lesson.Simpler != "" {
				t.Fatalf("simpler = %q", lesson.Simpler)
			}
			select {
			case prompt := <-request:
				for _, rule := range []string{
					"one or two short sentences", "concrete worked example", "Do not use a step to repeat the question",
					"only the exact card question", "this learner still feels stuck", "Successes and Misses",
					"Never infer a present gap from an earlier version", "Never quote history",
				} {
					if !strings.Contains(prompt, rule) {
						t.Errorf("missing model instruction %q", rule)
					}
				}
			default:
				t.Fatal("model received no request")
			}
		})
	}
}
