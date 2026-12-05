package web

import (
	"html"
	"html/template"
	"strings"
	"unicode/utf8"
)

// The post-answer review's text helpers (Review S1). They shape how a
// stored answer is set on the page; none of them takes part in judging.

// reviewText sets a card's text (a question, an answer, a learner's
// submission or a material's body) for the review. Plain text comes back
// unchanged, as a string, so html/template escapes it exactly as before.
// Text that holds a Markdown code fence (```lang ... ```) or `inline code`
// comes back as escaped HTML in which each fenced block is a <pre
// class="code-block"> (its language, when given, as a Meta caption) and
// each inline span is a <code>. Nothing else of Markdown is interpreted,
// and every character of the text is escaped.
func reviewText(s string) any {
	if !strings.Contains(s, "`") {
		return s
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	var b strings.Builder
	lines := strings.Split(s, "\n")
	var prose []string
	flush := func() {
		if len(prose) == 0 {
			return
		}
		b.WriteString(inlineCode(strings.Join(prose, "\n")))
		prose = prose[:0]
	}
	for i := 0; i < len(lines); i++ {
		line := lines[i]
		fence := strings.TrimSpace(line)
		if !strings.HasPrefix(fence, "```") {
			prose = append(prose, line)
			continue
		}
		// Find the closing fence; an unclosed fence is plain text.
		end := -1
		for j := i + 1; j < len(lines); j++ {
			if strings.HasPrefix(strings.TrimSpace(lines[j]), "```") {
				end = j
				break
			}
		}
		if end < 0 {
			prose = append(prose, line)
			continue
		}
		flush()
		// The newline before and after a block belongs to the block.
		trimTrailingNewline(&b)
		lang := strings.TrimSpace(strings.TrimPrefix(fence, "```"))
		b.WriteString(`<pre class="code-block"`)
		if lang != "" && utf8.RuneCountInString(lang) <= 24 && !strings.ContainsAny(lang, " \t`") {
			b.WriteString(` data-lang="` + html.EscapeString(lang) + `"`)
		}
		b.WriteString(`><code>`)
		b.WriteString(html.EscapeString(strings.Join(lines[i+1:end], "\n")))
		b.WriteString(`</code></pre>`)
		i = end
		if i+1 < len(lines) && lines[i+1] == "" && i+2 < len(lines) {
			i++ // one blank line after a block is the block's own margin
		}
	}
	flush()
	return template.HTML(b.String())
}

func trimTrailingNewline(b *strings.Builder) {
	s := b.String()
	if strings.HasSuffix(s, "\n") {
		b.Reset()
		b.WriteString(strings.TrimSuffix(s, "\n"))
	}
}

// inlineCode escapes s and sets each `span` in a <code>. A lone backtick
// stays a backtick.
func inlineCode(s string) string {
	var b strings.Builder
	for {
		open := strings.IndexByte(s, '`')
		if open < 0 {
			break
		}
		close := strings.IndexByte(s[open+1:], '`')
		if close <= 0 || strings.Contains(s[open+1:open+1+close], "\n") {
			b.WriteString(html.EscapeString(s[:open+1]))
			s = s[open+1:]
			continue
		}
		b.WriteString(html.EscapeString(s[:open]))
		b.WriteString(`<code>` + html.EscapeString(s[open+1:open+1+close]) + `</code>`)
		s = s[open+1+close+1:]
	}
	b.WriteString(html.EscapeString(s))
	return b.String()
}

// codeFenceLines is how many lines of s sit inside closed code fences,
// fences included: the review's six-line allowance counts a code block as
// one line, since it is read as one unit.
func codeFenceLines(s string) int {
	lines := strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n")
	n := 0
	for i := 0; i < len(lines); i++ {
		if !strings.HasPrefix(strings.TrimSpace(lines[i]), "```") {
			continue
		}
		for j := i + 1; j < len(lines); j++ {
			if strings.HasPrefix(strings.TrimSpace(lines[j]), "```") {
				n += j - i + 1
				i = j
				break
			}
		}
	}
	return n
}

// reviewCodeLines is the most lines a fenced code block may run to and
// still be shown whole in the compact comparison.
const reviewCodeLines = 16

// typoMarks sets the text's word (fix) against the learner's word for an
// exact text's "wrong" op. When the two are a typo apart (at most two
// characters inserted, removed or changed, in a word of four or more
// letters) the characters the learner got wrong are wrapped in <b
// class="x-char">, so "recieve" against "receive" marks "ei". Otherwise,
// and for short words, it is the escaped fix alone. The mark is a
// display aid only: the verdict is already decided word for word.
func typoMarks(word, fix string) template.HTML {
	a, b := []rune(word), []rune(fix)
	if len(b) < 4 || len(a) < 3 || word == fix {
		return template.HTML(html.EscapeString(fix))
	}
	// Levenshtein with a traceback over the fix.
	n, m := len(a), len(b)
	d := make([][]int, n+1)
	for i := range d {
		d[i] = make([]int, m+1)
		d[i][0] = i
	}
	for j := 0; j <= m; j++ {
		d[0][j] = j
	}
	for i := 1; i <= n; i++ {
		for j := 1; j <= m; j++ {
			cost := 1
			if a[i-1] == b[j-1] {
				cost = 0
			}
			d[i][j] = min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1]+cost)
		}
	}
	if d[n][m] > 2 || d[n][m] == 0 {
		return template.HTML(html.EscapeString(fix))
	}
	marked := make([]bool, m)
	for i, j := n, m; i > 0 || j > 0; {
		switch {
		case i > 0 && j > 0 && a[i-1] == b[j-1] && d[i][j] == d[i-1][j-1]:
			i, j = i-1, j-1
		case i > 0 && j > 0 && d[i][j] == d[i-1][j-1]+1:
			marked[j-1] = true
			i, j = i-1, j-1
		case j > 0 && d[i][j] == d[i][j-1]+1:
			marked[j-1] = true
			j--
		default:
			i-- // a character the learner added: nothing in the fix to mark
		}
	}
	var out strings.Builder
	for j := 0; j < m; {
		if !marked[j] {
			out.WriteString(html.EscapeString(string(b[j])))
			j++
			continue
		}
		k := j
		for k < m && marked[k] {
			k++
		}
		out.WriteString(`<b class="x-char">` + html.EscapeString(string(b[j:k])) + `</b>`)
		j = k
	}
	return template.HTML(out.String())
}
