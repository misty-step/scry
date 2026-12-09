package ai

import (
	"context"
	"strings"
	"testing"

	"scry/internal/studio"
)

// Learn first ([LEARN-1]): what the tutor may put on stage is parsed,
// bounded and guarded before a learner reads it.

func TestParseGroundingBoundsAndGuards(t *testing.T) {
	long := strings.Repeat("word ", 200)
	full := `Here you go: {"what":"It is **the** idea.","why":"` + long + `","analogy":"A  kettle\nboiling.","contrast":"heat",
		"probe_question":"What would you guess?","probe_expected":"The idea.",
		"check_question":"Use it on a kettle.","check_expected":"It boils.",
		"devil_question":"A sceptic says no. What is wrong?","devil_expected":"The sceptic forgets heat.",
		"visual":"A kettle on a stove."} Thanks.`
	g, ok := ParseGrounding(full)
	if !ok {
		t.Fatal("a complete grounding was rejected")
	}
	if len([]rune(g.Why)) > GroundLineChars || strings.Contains(g.Analogy, "\n") || strings.Contains(g.Analogy, "  ") {
		t.Errorf("lines are not bounded plain text: why %d runes, analogy %q", len([]rune(g.Why)), g.Analogy)
	}
	if g.Probe.Question != "What would you guess?" || g.Check.Expected != "It boils." || g.Devil.Expected != "The sceptic forgets heat." || g.Contrast != "heat" {
		t.Errorf("questions lost in parsing: %+v", g)
	}
	if g.Plate != nil {
		t.Error("a provider cannot name a static plate")
	}

	// A question without its expected answer cannot be judged: the pair goes.
	g, ok = ParseGrounding(`{"what":"a","why":"b","analogy":"c","probe_question":"Guess?","devil_expected":"Because."}`)
	if !ok || g.Probe != (studio.GroundingCheck{}) || g.Devil != (studio.GroundingCheck{}) || g.Check != (studio.GroundingCheck{}) {
		t.Errorf("half a question survived: %+v ok=%v", g, ok)
	}

	for name, bad := range map[string]string{
		"not JSON":        "I would rather chat.",
		"no analogy":      `{"what":"a","why":"b","analogy":""}`,
		"no what":         `{"what":"  ","why":"b","analogy":"c"}`,
		"grading copy":    `{"what":"a","why":"b","analogy":"c","devil_question":"Per the rubric, what is wrong?","devil_expected":"x"}`,
		"grading in what": `{"what":"The rubric says so.","why":"b","analogy":"c"}`,
	} {
		if g, ok := ParseGrounding(bad); ok {
			t.Errorf("%s was accepted: %+v", name, g)
		}
	}
}

func TestFakeExplainerGroundsAndFollowsUpDeterministically(t *testing.T) {
	ctx := context.Background()
	f := &FakeExplainer{}
	in := GroundInput{Topic: "Bonds", Question: "Why do bond prices fall when rates rise?", Expected: "Fixed payments are worth less when new bonds pay more"}
	g, use, err := f.Ground(ctx, in)
	again, _, _ := f.Ground(ctx, in)
	if err != nil || g != again || use.Model != "test-explain" || use.InputTokens == 0 {
		t.Fatalf("test grounding is not deterministic and metered: %+v %+v %v", g, use, err)
	}
	if !SafeGrounding(g) || g.What != "Fixed payments are worth less when new bonds pay more." {
		t.Errorf("test grounding = %+v", g)
	}
	// Every question is labelled as a fixture and judged against the card's answer.
	for _, c := range []studio.GroundingCheck{g.Probe, g.Devil} {
		if !strings.Contains(c.Question, "(Test tutor: a fixed question, not a model.)") || c.Expected != in.Expected {
			t.Errorf("test question = %+v", c)
		}
	}
	if g.Check.Question != FallbackCheckQuestion || !strings.HasPrefix(g.Analogy, "Test tutor:") {
		t.Errorf("test check = %+v, analogy %q", g.Check, g.Analogy)
	}

	seen := map[string]bool{}
	for _, kind := range []string{FollowWhy, FollowExample, FollowCompare, ""} {
		reply, use, err := f.FollowUp(ctx, FollowUpInput{Question: in.Question, Expected: in.Expected, Kind: kind, Ask: "Does this hold for shares?"})
		if err != nil || !strings.HasSuffix(reply, "(Test tutor: a fixed reply, not a model.)") || len([]rune(reply)) > FollowReplyChars || use.OutputTokens == 0 || seen[reply] {
			t.Errorf("follow-up %q = %q %+v %v", kind, reply, use, err)
		}
		seen[reply] = true
	}
	if f.Calls() != 6 {
		t.Errorf("calls = %d, want 6", f.Calls())
	}
	if _, _, err := (&FakeExplainer{Mode: "fail"}).Ground(ctx, in); err == nil {
		t.Error("a scripted failure grounded")
	}
	if _, _, err := (&FakeExplainer{Mode: "fail"}).FollowUp(ctx, FollowUpInput{}); err == nil {
		t.Error("a scripted failure followed up")
	}
}

func TestFollowUpTextIsClampedAndGuarded(t *testing.T) {
	if got := ClampFollowUp("  First line.\n\nSecond   line.  "); got != "First line. Second line." {
		t.Errorf("clamp = %q", got)
	}
	if got := ClampFollowUp(strings.Repeat("long ", 400)); len([]rune(got)) > FollowReplyChars || got == "" {
		t.Errorf("clamp kept %d runes", len([]rune(got)))
	}
	if got := ClampFollowUp("The rubric awards this two points."); got != "" {
		t.Errorf("grading copy reached the learner: %q", got)
	}
	if FollowAsk(FollowCompare, "reasoning by analogy") != "How is this different from reasoning by analogy?" ||
		FollowAsk(FollowWhy, "") != "Why is that true?" || FollowAsk("grade me", "") != "" {
		t.Error("quick follow-ups do not stand for their sentences")
	}
}
