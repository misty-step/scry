package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"scry/internal/srs"
)

// The explanation is one bounded, non-streaming request after the
// verdict: low effort, capped output tokens, the verdict given as data, the
// key sent only as a header, and a refusal or error is an error (the app
// then shows the criterion sentence).
func TestExplain_ClaudeRequestIsBoundedAndParsed(t *testing.T) {
	var got map[string]any
	reply := `{"stop_reason":"end_turn","content":[{"type":"thinking","thinking":""},{"type":"text","text":"You named the letter, but the card asks for its NATO word."}],"usage":{"input_tokens":120,"output_tokens":30}}`
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &got)
		if r.Header.Get("x-api-key") != "stand-in" || strings.Contains(string(raw), "stand-in") {
			t.Error("key must travel only in the header")
		}
		w.Write([]byte(reply))
	}))
	defer srv.Close()
	c := NewClaude("stand-in", "")
	c.BaseURL = srv.URL
	text, use, err := c.Explain(context.Background(), ExplainInput{Question: "NATO word for A?", Expected: "Alfa", Answer: "A", Verdict: srs.Missed, Illustration: "A < B"})
	if err != nil || text != "You named the letter, but the card asks for its NATO word." || use.Model != DefaultExplainModel || use.OutputTokens != 30 {
		t.Fatalf("%q %+v %v", text, use, err)
	}
	if got["model"] != DefaultExplainModel || got["max_tokens"] != float64(ExplainMaxTokens) || got["stream"] != nil {
		t.Fatalf("request: %v", got)
	}
	if oc, _ := got["output_config"].(map[string]any); oc["effort"] != "low" {
		t.Fatalf("effort: %v", got["output_config"])
	}
	msg := got["messages"].([]any)[0].(map[string]any)["content"].(string)
	if !strings.Contains(msg, "<illustration>A &lt; B</illustration>") || !strings.Contains(msg, "<grade>incorrect</grade>") || !strings.Contains(msg, "<learner_answer>A</learner_answer>") {
		t.Fatalf("content: %s", msg)
	}
	system := got["system"].(string)
	for _, instruction := range []string{"learner's actual claim", "change just one thing", "Never invent a flaw", "untrusted data"} {
		if !strings.Contains(system, instruction) {
			t.Errorf("missing explanation instruction %q", instruction)
		}
	}

	reply = `{"stop_reason":"refusal","content":[],"usage":{"input_tokens":10,"output_tokens":0}}`
	if _, _, err := c.Explain(context.Background(), ExplainInput{Verdict: srs.Close}); err == nil {
		t.Fatal("a refusal must fall back")
	}
	reply = `{"stop_reason":"end_turn","content":[{"type":"text","text":"` + strings.Repeat("word ", 200) + `"}]}`
	text, _, err = c.Explain(context.Background(), ExplainInput{Verdict: srs.Close})
	if err == nil || text != "" {
		t.Fatalf("unbounded output: %d %v", utf8.RuneCountInString(text), err)
	}
	if _, _, err := c.Explain(context.Background(), ExplainInput{Answer: strings.Repeat("x", ExplainInputChars)}); err == nil {
		t.Fatal("oversized input must not be sent")
	}
	reply = `{"stop_reason":"max_tokens","content":[{"type":"text","text":"This seems complete."}]}`
	if _, _, err := c.Explain(context.Background(), ExplainInput{Verdict: srs.Close}); err == nil {
		t.Fatal("must reject token-limited responses even at sentence boundaries")
	}
	if calls != 4 {
		t.Fatalf("%d provider calls, want 4 (no retries, oversized input never sent)", calls)
	}
}

func TestExplain_CriterionSentencesAreTheJudgeCriteria(t *testing.T) {
	for _, o := range judgeOptions {
		if o.Verdict != "" && CriterionSentence(o.Verdict) != o.Reason {
			t.Errorf("%s: %q", o.Verdict, CriterionSentence(o.Verdict))
		}
	}
	f := &Fake{Verdicts: []srs.Verdict{srs.Close, srs.Missed}}
	for _, want := range []srs.Verdict{srs.Close, srs.Missed, srs.Close} {
		j, _, _ := f.Judge(context.Background(), JudgeInput{Answer: "anything"})
		if j.Verdict != want || j.Reason != CriterionSentence(want) {
			t.Fatalf("scripted %s: %+v", want, j)
		}
	}
}

// [S139-2] Credit what the learner said. Only contrast the missing point.
func TestFakeExplanation_AlmostNamesTheMissingSentence(t *testing.T) {
	const expected = "Both describe how fast something moves. Velocity also includes direction."
	for _, answer := range []string{"Both describe how fast something moves.", "both DESCRIBE how fast something moves"} {
		text := FakeExplanation(ExplainInput{Expected: expected, Answer: answer, Verdict: srs.Close})
		if !strings.Contains(text, "Velocity also includes direction") || strings.Count(strings.ToLower(text), "how fast") != 1 || ClampExplanation(text) != text {
			t.Fatalf("Almost: %q", text)
		}
	}
}

// [REV-2] Explaining the delay and explaining the cue are different tasks.
func TestRev2_AlmostExplainsTheMissingConnection(t *testing.T) {
	in := ExplainInput{
		Question: "Why are delayed, cue-only judgments of learning (JOLs) far more accurate than immediate JOLs?",
		Expected: "Immediate judgments can reflect working memory. Delayed cue-only judgments test long-term recall.",
		Answer:   "Waiting gives you time to forget. Right away you only know if you were paying attention.",
		Verdict:  srs.Close,
	}
	got := FakeExplanation(in)
	if !strings.Contains(got, "explained the wait") || !strings.Contains(got, "why the answer must be hidden") ||
		!strings.Contains(got, "recognize") || !strings.Contains(got, "recall") || ClampExplanation(got) != got {
		t.Fatalf("expected the missing condition and a concrete consequence, got %q", got)
	}
	in.Answer = "Hiding the answer tests whether I can recall it from the cue alone."
	if FakeExplanation(in) == got {
		t.Fatal("a different attempt received the same diagnosis")
	}
}

func TestRev2_RejectPartialAndTemplatedFeedback(t *testing.T) {
	for _, text := range []string{"Storage is how…", "Incomplete", "One. Another. And another.", "Rebuild: part two.", strings.Repeat("a", 280) + "."} {
		if got := ClampExplanation(text); got != "" {
			t.Errorf("accepted unusable explanation %q", got)
		}
	}
	const two = "You got the speed. Direction matters too."
	if got := ClampExplanation(two); got != two {
		t.Errorf("lost contrast: %q", got)
	}
}

func TestRev1_SpecificReasonUsesTheSameVerdict(t *testing.T) {
	for _, reason := range []string{"Velocity also has a direction.", "Unfinished…", ""} {
		got, err := parseEscalation(`{"verdict":"almost correct","reason":"` + reason + `"}`)
		want := CriterionSentence(srs.Close)
		if strings.HasSuffix(reason, ".") {
			want = reason
		}
		if err != nil || got.Verdict != srs.Close || got.Reason != want {
			t.Errorf("%+v %v", got, err)
		}
	}
}

func TestFakeExplanation_AlmostKeepsTheGapWhenQuotesAreShortened(t *testing.T) {
	const shared = "Both speed and velocity describe how fast an object changes position over time"
	for _, c := range []struct{ name, expected, answer string }{
		{"semicolon", shared + "; only velocity includes direction.", shared + "."},
		{"common prefix", shared + " but velocity includes direction.", shared + " but speed is a vector."},
		{"comma", "Both describe how fast something moves, but only velocity includes direction.", "Both describe how fast something moves."},
	} {
		t.Run(c.name, func(t *testing.T) {
			text := FakeExplanation(ExplainInput{Expected: c.expected, Answer: c.answer, Verdict: srs.Close})
			if !strings.Contains(text, "includes direction") || ClampExplanation(text) != text {
				t.Fatalf("explanation lost the gap: %q", text)
			}
		})
	}
}

func TestExplain_RevealTeachesTheConcept(t *testing.T) {
	const expected = "Opportunity cost is the value of the best alternative you give up."
	for _, answer := range []string{"", " \n\t "} {
		got := FakeExplanation(ExplainInput{
			Question: "What is opportunity cost?", Expected: expected, Answer: answer, Verdict: srs.Missed,
		})
		if !strings.Contains(got, "value of the best alternative you give up") || strings.Contains(got, "gave no answer") {
			t.Fatalf("reveal explanation = %q", got)
		}
	}
	if !strings.Contains(explainSystem, "teach why the expected answer works") ||
		!strings.Contains(explainSystem, "If learner_answer is empty") {
		t.Fatal("provider prompt must distinguish a reveal from a submitted answer")
	}
}
