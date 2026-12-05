package web

import (
	"strings"
	"testing"
)

func TestReviewCodeBlockHighlightsAndKeepsCopyTextSafe(t *testing.T) {
	code := "func label() string {\n\treturn \"<script>&\" // example\n}\n"
	rendered := string(reviewContent("Try this.\n\n```go\n"+code+"```", false))
	for _, marker := range []string{">Go</span>", "data-copy-code", "data-code-status", "recall-code-body",
		`class="syntax-keyword">func`, `class="syntax-comment">// example`, "\t",
		"&#34;&lt;script&gt;&amp;&#34;"} {
		if !strings.Contains(rendered, marker) {
			t.Errorf("missing %q in %s", marker, rendered)
		}
	}
	if strings.Contains(rendered, "<script>") {
		t.Fatal("code escaped its frame")
	}
}

func TestReviewMathFormatsFractionsAndScriptsWithoutTeXDelimiters(t *testing.T) {
	rendered := string(reviewContent(`For \(a_i^2\), use $$\frac{\Delta x}{\sqrt{n}}$$.`, false))
	for _, marker := range []string{"<math>", "<msubsup>", "<mfrac>", "<msqrt>", "recall-math-display", "Δ"} {
		if !strings.Contains(rendered, marker) {
			t.Errorf("missing %q in %s", marker, rendered)
		}
	}
	if strings.ContainsAny(rendered, "$\\") {
		t.Fatalf("math syntax leaked into %s", rendered)
	}
	if rendered := reviewContent(`Copy $x_1$ literally.`, true); rendered != "Copy $x_1$ literally." {
		t.Fatalf("exact text changed: %s", rendered)
	}
	if rendered := reviewContent("Budget from $5 to $10.", false); rendered != "Budget from $5 to $10." {
		t.Fatalf("currency changed: %s", rendered)
	}
}

func TestReviewRichContentKeepsFullCodeWhenCompactLeadWouldSplitFence(t *testing.T) {
	prompt := "```go\n" + strings.Repeat("// A comment.\n", 30) + "```"
	if lead, extended := reviewPromptContent(prompt, false); lead != "" || !extended {
		t.Fatalf("lead=%q extended=%v", lead, extended)
	}
}
