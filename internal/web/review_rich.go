package web

import (
	"html"
	"html/template"
	"strconv"
	"strings"
	"unicode/utf8"

	"scry/internal/exact"
)

// Review content craft ([REV-1]): a card's correct answer may hold a
// fenced code block (```lang … ```), display math ($$ … $$) or inline math
// ($ … $). The review sets each as what it is, instead of showing the raw
// fences and dollar signs: code as a numbered, copyable block in Geist
// Mono, math as typeset text with real superscripts, subscripts and
// fractions. Everything is escaped; nothing the learner or an import wrote
// becomes markup. Plain text passes through unchanged.

type richSeg struct {
	Kind  string // "text", "code" or "math"
	Lang  string // a code block's language tag, when it has one
	Body  string
	Lines []string
}

// richSegments splits s into text, fenced code and display math. An
// unclosed fence or $$ is left as text, so nothing is ever dropped.
func richSegments(s string) []richSeg {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	var out []richSeg
	text := func(t string) {
		if t == "" {
			return
		}
		if n := len(out); n > 0 && out[n-1].Kind == "text" {
			out[n-1].Body += t
			return
		}
		out = append(out, richSeg{Kind: "text", Body: t})
	}
	for s != "" {
		fence, math := strings.Index(s, "```"), strings.Index(s, "$$")
		switch {
		case fence >= 0 && (math < 0 || fence < math):
			head := s[fence+3:]
			nl := strings.IndexByte(head, '\n')
			end := -1
			if nl >= 0 {
				end = strings.Index(head[nl+1:], "```")
			}
			if nl < 0 || end < 0 {
				text(s)
				return out
			}
			text(strings.TrimRight(s[:fence], "\n"))
			body := strings.TrimRight(head[nl+1:nl+1+end], "\n")
			out = append(out, richSeg{Kind: "code", Lang: strings.TrimSpace(head[:nl]), Body: body, Lines: strings.Split(body, "\n")})
			s = strings.TrimLeft(head[nl+1+end+3:], "\n")
		case math >= 0:
			end := strings.Index(s[math+2:], "$$")
			if end < 0 {
				text(s)
				return out
			}
			text(strings.TrimRight(s[:math], "\n"))
			out = append(out, richSeg{Kind: "math", Body: strings.TrimSpace(s[math+2 : math+2+end])})
			s = strings.TrimLeft(s[math+2+end+2:], "\n")
		default:
			text(s)
			return out
		}
	}
	return out
}

// hasRich reports whether s holds a code block or display math, which
// the review keeps whole rather than cutting at a sentence.
func hasRich(s string) bool {
	for _, seg := range richSegments(s) {
		if seg.Kind != "text" {
			return true
		}
	}
	return false
}

// reviewRichChars and reviewRichLines bound how much code or math the
// review's Correct answer shows whole: a code block cannot be cut at a
// sentence, so up to this size it is never hidden behind a link.
const (
	reviewRichChars = 1200
	reviewRichLines = 24
)

// richHTML renders s for the review. Text keeps its own line breaks (the
// container sets pre-wrap) and inline `code` and $math$.
func richHTML(s string) template.HTML {
	var b strings.Builder
	for _, seg := range richSegments(s) {
		switch seg.Kind {
		case "code":
			lang := seg.Lang
			label := "Code"
			if lang != "" {
				label = lang
			}
			b.WriteString(`<figure class="code-block" data-code-block>`)
			b.WriteString(`<figcaption class="code-head"><span class="code-lang">` + html.EscapeString(label) + `</span>`)
			b.WriteString(`<span class="copy-id-cell"><button type="button" class="copy-id copy-code" data-copy-ref="` + html.EscapeString(seg.Body) + `" data-copy-id data-copy-label="code" aria-label="Copy code" hidden>`)
			b.WriteString(`<span class="copy-id-glyph" aria-hidden="true"><span data-copy-glyph="copy">` + string(icon("copy")) + `</span><span data-copy-glyph="done">` + string(icon("check")) + `</span></span>`)
			b.WriteString(`<span class="copy-id-words" aria-hidden="true"><span data-copy-word="idle">Copy code</span><span data-copy-word="done">Copied</span><span data-copy-word="fail">Couldn't copy</span></span></button>`)
			b.WriteString(`<span class="sr" data-copy-feedback role="status" aria-live="polite"></span></span></figcaption>`)
			b.WriteString(`<pre class="code-body" tabindex="0" aria-label="` + html.EscapeString(label) + ` code, ` + plural(len(seg.Lines), "line", "lines") + `"><code>`)
			for _, line := range seg.Lines {
				b.WriteString(`<span class="code-line">` + html.EscapeString(strings.ReplaceAll(line, "\t", "    ")) + "</span>")
			}
			b.WriteString(`</code></pre></figure>`)
		case "math":
			b.WriteString(`<span class="math math-block" role="math" aria-label="` + html.EscapeString(seg.Body) + `">` + mathHTML(seg.Body) + `</span>`)
		default:
			b.WriteString(inlineHTML(seg.Body))
		}
	}
	return template.HTML(b.String())
}

// inlineHTML escapes text and sets `code` and $math$ spans in it. A lone
// dollar sign ("$5 a month") stays a dollar sign: inline math needs a
// closing $ on the same line with no space just inside either end.
func inlineHTML(s string) string {
	var b strings.Builder
	for s != "" {
		i := strings.IndexAny(s, "`$")
		if i < 0 {
			b.WriteString(html.EscapeString(s))
			break
		}
		b.WriteString(html.EscapeString(s[:i]))
		c := s[i]
		rest := s[i+1:]
		end := strings.IndexByte(rest, c)
		nl := strings.IndexByte(rest, '\n')
		ok := end > 0 && (nl < 0 || end < nl)
		if ok && c == '$' {
			inner := rest[:end]
			ok = inner[0] != ' ' && inner[len(inner)-1] != ' '
		}
		if !ok {
			b.WriteByte(c)
			s = rest
			continue
		}
		inner := rest[:end]
		if c == '`' {
			b.WriteString(`<code class="code-inline">` + html.EscapeString(inner) + `</code>`)
		} else {
			b.WriteString(`<span class="math" role="math" aria-label="` + html.EscapeString(inner) + `">` + mathHTML(inner) + `</span>`)
		}
		s = rest[end+1:]
	}
	return b.String()
}

var mathSymbols = map[string]string{
	"alpha": "α", "beta": "β", "gamma": "γ", "Gamma": "Γ", "delta": "δ", "Delta": "Δ", "epsilon": "ε",
	"theta": "θ", "lambda": "λ", "mu": "μ", "pi": "π", "Pi": "Π", "rho": "ρ", "sigma": "σ", "Sigma": "Σ",
	"tau": "τ", "phi": "φ", "Phi": "Φ", "omega": "ω", "Omega": "Ω", "infty": "∞", "cdot": "·", "times": "×",
	"div": "÷", "pm": "±", "le": "≤", "leq": "≤", "ge": "≥", "geq": "≥", "ne": "≠", "neq": "≠", "approx": "≈",
	"to": "→", "rightarrow": "→", "leftarrow": "←", "Rightarrow": "⇒", "sum": "∑", "prod": "∏", "int": "∫",
	"partial": "∂", "nabla": "∇", "in": "∈", "forall": "∀", "exists": "∃", "log": "log", "ln": "ln",
	"sin": "sin", "cos": "cos", "tan": "tan", "exp": "exp", "lim": "lim", ",": " ", ";": " ", "quad": "  ",
}

// mathHTML typesets a small, safe subset of TeX: \symbols, ^ and _ (one
// character or a {group}), \frac{a}{b}, \sqrt{x} and \text{…}. Anything it
// does not know is shown as written, escaped.
func mathHTML(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		c := s[i]
		switch {
		case c == '\\':
			j := i + 1
			for j < len(s) && (s[j] >= 'a' && s[j] <= 'z' || s[j] >= 'A' && s[j] <= 'Z') {
				j++
			}
			if j == i+1 && j < len(s) {
				j++ // \, \; \{ and the like
			}
			name := s[i+1 : j]
			switch name {
			case "frac":
				num, k := mathGroup(s, j)
				den, k2 := mathGroup(s, k)
				b.WriteString(`<span class="frac"><span class="frac-num">` + mathHTML(num) + `</span><span class="frac-den">` + mathHTML(den) + `</span></span>`)
				i = k2
				continue
			case "sqrt":
				arg, k := mathGroup(s, j)
				b.WriteString(`√<span class="sqrt">` + mathHTML(arg) + `</span>`)
				i = k
				continue
			case "text", "mathrm":
				arg, k := mathGroup(s, j)
				b.WriteString(`<span class="math-text">` + html.EscapeString(arg) + `</span>`)
				i = k
				continue
			case "{", "}":
				b.WriteString(name)
			default:
				if sym, ok := mathSymbols[name]; ok {
					b.WriteString(html.EscapeString(sym))
				} else {
					b.WriteString(html.EscapeString(s[i:j]))
				}
			}
			i = j
		case c == '^' || c == '_':
			arg, k := mathGroup(s, i+1)
			tag := "sup"
			if c == '_' {
				tag = "sub"
			}
			b.WriteString("<" + tag + ">" + mathHTML(arg) + "</" + tag + ">")
			i = k
		case c == '{' || c == '}':
			i++
		default:
			_, size := utf8.DecodeRuneInString(s[i:])
			b.WriteString(html.EscapeString(s[i : i+size]))
			i += size
		}
	}
	return b.String()
}

// mathGroup reads one argument at i: a {balanced group} or one character
// (a whole \command counts as one).
func mathGroup(s string, i int) (string, int) {
	for i < len(s) && s[i] == ' ' {
		i++
	}
	if i >= len(s) {
		return "", i
	}
	if s[i] == '{' {
		depth := 0
		for j := i; j < len(s); j++ {
			switch s[j] {
			case '{':
				depth++
			case '}':
				depth--
				if depth == 0 {
					return s[i+1 : j], j + 1
				}
			}
		}
		return s[i+1:], len(s)
	}
	if s[i] == '\\' {
		j := i + 1
		for j < len(s) && (s[j] >= 'a' && s[j] <= 'z' || s[j] >= 'A' && s[j] <= 'Z') {
			j++
		}
		return s[i:j], j
	}
	_, size := utf8.DecodeRuneInString(s[i:])
	return s[i : i+size], i + size
}

// ---- Exact texts: the word-by-word ribbon -------------------------------

// diffStats counts an exact text's word comparison in words for the
// ribbon's legend.
type diffStats struct {
	Same, Missing, Swapped, Extra, Words int
}

func exactStats(ops []exact.Op) diffStats {
	var d diffStats
	for _, op := range ops {
		switch op.Kind {
		case exact.Same:
			d.Same++
			d.Words++
		case exact.Missing:
			d.Missing++
			d.Words++
		case exact.Wrong:
			d.Swapped++
			d.Words++
		default:
			d.Extra++
		}
	}
	return d
}

// Legend reads the comparison in words: "9 of 11 words match · 1 swapped
// · 1 missing · 1 extra". Zero counts are left out.
func (d diffStats) Legend() string {
	verb := " match"
	if d.Words == 1 {
		verb = " matches"
	}
	parts := []string{strconv.Itoa(d.Same) + " of " + plural(d.Words, "word", "words") + verb}
	if d.Swapped > 0 {
		parts = append(parts, strconv.Itoa(d.Swapped)+" swapped")
	}
	if d.Missing > 0 {
		parts = append(parts, strconv.Itoa(d.Missing)+" missing")
	}
	if d.Extra > 0 {
		parts = append(parts, strconv.Itoa(d.Extra)+" extra")
	}
	return strings.Join(parts, " · ")
}

// fixHTML is the right word of a swapped pair, with the characters the
// learner's word lacked marked (<b class="x-char">), when the two words
// share most of their letters ("forest" → "forest<b>s</b>"). Words that
// share little are shown whole: marking every letter says nothing.
func fixHTML(wrote, fix string) template.HTML {
	a, b := []rune(strings.ToLower(wrote)), []rune(fix)
	lb := []rune(strings.ToLower(fix))
	n, m := len(a), len(b)
	if n == 0 || m == 0 || n > 64 || m > 64 {
		return template.HTML(html.EscapeString(fix))
	}
	// Longest common subsequence, then walk it to mark b's extra runes.
	dp := make([][]int, n+1)
	for i := range dp {
		dp[i] = make([]int, m+1)
	}
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if a[i] == lb[j] {
				dp[i][j] = dp[i+1][j+1] + 1
			} else {
				dp[i][j] = max(dp[i+1][j], dp[i][j+1])
			}
		}
	}
	if 2*dp[0][0] < max(n, m) {
		return template.HTML(html.EscapeString(fix))
	}
	var out strings.Builder
	marked := false
	flush := func(on bool) {
		if on != marked {
			if on {
				out.WriteString(`<b class="x-char">`)
			} else {
				out.WriteString(`</b>`)
			}
			marked = on
		}
	}
	i, j := 0, 0
	for j < m {
		switch {
		case i < n && a[i] == lb[j]:
			flush(false)
			out.WriteString(html.EscapeString(string(b[j])))
			i++
			j++
		case i < n && dp[i+1][j] >= dp[i][j+1]:
			i++
		default:
			flush(true)
			out.WriteString(html.EscapeString(string(b[j])))
			j++
		}
	}
	flush(false)
	return template.HTML(out.String())
}
