package web

import (
	"strings"
	"testing"
	"unicode/utf8"

	"scry/internal/store"
)

func TestAgentBatch_SpokenText(t *testing.T) {
	for _, test := range []struct{ raw, want string }{
		{"## What does **len** return?!?\n```go\nlen(items)\n```", "What does len return? len(items)"},
		{`<p>Compute \(x^{2}+1=5\)</p>`, "Compute x to the power of 2 plus 1 equals 5"},
		{`**Answer:** $\frac{3}{4}$ &amp; [one half](https://example.test)`, "Answer: 3 over 4 & one half"},
		{"Compare $10 to $20.", "Compare $10 to $20."},
	} {
		if got := spokenText(test.raw); got != test.want {
			t.Errorf("spokenText(%q) = %q, want %q", test.raw, got, test.want)
		}
	}
	got := spokenText(strings.Repeat("Énergie utile ", 30))
	if !utf8.ValidString(got) || utf8.RuneCountInString(got) > 240 || !strings.HasSuffix(got, "…") {
		t.Fatalf("poorly truncated text: %q", got)
	}
	if cue := spokenCard(store.AgentCard{}).BridgeCue; cue != "" {
		t.Fatalf("empty context produced %q", cue)
	}
}
