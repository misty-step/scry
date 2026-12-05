package web

import (
	"html/template"
	"strings"
	"testing"
)

// Review S1 helpers: code fences, typo marks and the whole-answer
// allowance. Their pages are proved in review_s1_test.go.

func TestReviewS1_ReviewTextSetsCodeFencesAndInlineCode(t *testing.T) {
	got := reviewText("Use this:\n```go\nif a < b {\n\treturn \"<x>\"\n}\n```\nthen `len(s)` works.")
	h, ok := got.(template.HTML)
	if !ok {
		t.Fatalf("reviewText returned %T for fenced text", got)
	}
	want := "Use this:<pre class=\"code-block\" data-lang=\"go\"><code>if a &lt; b {\n\treturn &#34;&lt;x&gt;&#34;\n}</code></pre>then <code>len(s)</code> works."
	if string(h) != want {
		t.Errorf("reviewText =\n%s\nwant\n%s", h, want)
	}
	if s, ok := reviewText("plain <b>text</b>").(string); !ok || s != "plain <b>text</b>" {
		t.Errorf("plain text must stay a string for html/template to escape, got %#v", reviewText("plain <b>text</b>"))
	}
	if h := reviewText("an ``` unclosed fence <i>"); string(h.(template.HTML)) != "an ``` unclosed fence &lt;i&gt;" {
		t.Errorf("unclosed fence = %q", h)
	}
	code := "```go\ntotal := 0\nfor _, x := range xs {\n\ttotal += x\n}\n```"
	if core, ext := reviewCanonical(code); core != code || ext {
		t.Errorf("a seven-line code answer should be shown whole, got %q, %v", core, ext)
	}
}

func TestReviewS1_ShortMultilineAllowance(t *testing.T) {
	if !wholeInReview("It spreads people evenly.\nSo the groups compare.") ||
		wholeInReview("Dr. Rivera compared the results.\n"+strings.Repeat("x", 180)) ||
		wholeInReview("one\ntwo\nthree\nfour\nfive") {
		t.Error("wholeInReview misjudges the allowance")
	}
}

// A typo in an exact text marks only the characters that differ; a
// different word is not dressed up as a typo.
func TestReviewS1_TypoMarksTheCharacters(t *testing.T) {
	for _, tc := range []struct{ word, fix, want string }{
		{"recieve", "receive", `rec<b class="x-char">ei</b>ve`},
		{"conclusin", "conclusion", `conclusi<b class="x-char">o</b>n`},
		{"Lord", "Father", "Father"},
		{"an", "a", "a"},
		{"<scrpt>", "<script>", `&lt;scr<b class="x-char">i</b>pt&gt;`},
	} {
		if got := string(typoMarks(tc.word, tc.fix)); got != tc.want {
			t.Errorf("typoMarks(%q, %q) = %q, want %q", tc.word, tc.fix, got, tc.want)
		}
	}
}
