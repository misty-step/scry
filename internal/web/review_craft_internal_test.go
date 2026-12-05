package web

import (
	"strings"
	"testing"

	"scry/internal/exact"
)

func rcHas(t *testing.T, body string, wants ...string) {
	t.Helper()
	for _, w := range wants {
		if !strings.Contains(body, w) {
			t.Errorf("missing %q in %q", w, body)
		}
	}
}

func rcHasNot(t *testing.T, body string, nots ...string) {
	t.Helper()
	for _, n := range nots {
		if strings.Contains(body, n) {
			t.Errorf("unexpected %q in %q", n, body)
		}
	}
}

// Review craft ([REV-1], [S139-1]): every kind of correct answer is set as
// what it is in the post-answer review.

func TestReviewCraft_RichText_CodeBlocksAreNumberedCopyableAndEscaped(t *testing.T) {
	got := string(richHTML("Call it:\n```go\nx := a < b\n\tif x {\n```\nDone."))
	rcHas(t, got,
		`Call it:`,
		`<figure class="code-block" data-code-block>`,
		`<span class="code-lang">go</span>`,
		`data-copy-ref="x := a &lt; b`+"\n\t"+`if x {"`, // the copied text is the code exactly
		`data-copy-label="code" aria-label="Copy code" hidden>`,
		`<span class="code-line">x := a &lt; b</span><span class="code-line">    if x {</span>`,
		`aria-label="go code, 2 lines"`,
		`Done.`)
	rcHasNot(t, got, "```", "<b ", "x := a < b")
	// An unclosed fence is never dropped: it stays text.
	if got := string(richHTML("```go\nno end")); !strings.Contains(got, "```go") {
		t.Errorf("unclosed fence lost: %q", got)
	}
	// Markup in an answer is text, never markup.
	if got := string(richHTML("<script>alert(1)</script> `<b>`")); strings.Contains(got, "<script>") || strings.Contains(got, "<b>") {
		t.Errorf("unescaped: %q", got)
	}
}

func TestReviewCraft_RichText_MathIsTypesetAndPlainDollarsStay(t *testing.T) {
	got := string(richHTML(`$$R = e^{-t/S}$$`))
	rcHas(t, got, `<span class="math math-block" role="math" aria-label="R = e^{-t/S}">R = e<sup>-t/S</sup></span>`)
	rcHas(t, string(richHTML(`Area is $\pi r^2$ here`)), `role="math"`, `π r<sup>2</sup>`)
	rcHas(t, mathHTML(`\frac{a}{b} + \sqrt{x}`), `<span class="frac"><span class="frac-num">a</span><span class="frac-den">b</span></span>`, `√<span class="sqrt">x</span>`)
	// Prices are not math.
	if got := string(richHTML("Costs $5 a month, or $50 a year")); got != "Costs $5 a month, or $50 a year" {
		t.Errorf("dollars became math: %q", got)
	}
	// Plain text is unchanged apart from escaping.
	if got := string(richHTML("Tom & Jerry's\nsecond line")); got != "Tom &amp; Jerry&#39;s\nsecond line" {
		t.Errorf("plain text: %q", got)
	}
}

// A code answer cannot be cut at a sentence, so up to a bound it shows
// whole in the Correct answer cell rather than behind a link.
func TestReviewCraft_CodeAnswersShowWholeInTheComparison(t *testing.T) {
	code := "Call os.ReadFile:\n```go\ndata, err := os.ReadFile(\"a\")\nif err != nil {\n\treturn err\n}\n```"
	if core, extended := reviewCanonical(code); core != code || extended {
		t.Errorf("code answer: core %q extended %v", core, extended)
	}
	huge := "```\n" + strings.Repeat("line\n", reviewRichLines+5) + "```"
	if _, extended := reviewCanonical(huge); !extended {
		t.Error("a very long code block should keep its full-text link")
	}
}

func TestReviewCraft_ExactRibbonLegendAndLetterMarks(t *testing.T) {
	ops := []exact.Op{{Kind: exact.Same, Word: "in"}, {Kind: exact.Wrong, Word: "forest", Fix: "forests"}, {Kind: exact.Missing, Word: "the"}, {Kind: exact.Extra, Word: "so"}}
	if got := exactStats(ops).Legend(); got != "1 of 3 words match · 1 swapped · 1 missing · 1 extra" {
		t.Errorf("legend %q", got)
	}
	if got := (diffStats{Same: 1, Words: 1}).Legend(); got != "1 of 1 word matches" {
		t.Errorf("legend %q", got)
	}
	if got := string(fixHTML("forest", "forests")); got != `forest<b class="x-char">s</b>` {
		t.Errorf("letter marks %q", got)
	}
	// Words that share little are shown whole.
	if got := string(fixHTML("Lord", "Father")); got != "Father" {
		t.Errorf("unrelated words %q", got)
	}
}
