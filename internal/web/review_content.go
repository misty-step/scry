package web

import (
	"html"
	"html/template"
	"regexp"
	"strings"
)

var (
	codeFence     = regexp.MustCompile("(?m)^ {0,3}```([a-zA-Z0-9_+#-]*)[ \\t]*\\r?\\n([\\s\\S]*?)^ {0,3}```[ \\t]*\\r?$")
	inlineContent = regexp.MustCompile("(?s)`([^`\\n]+)`|\\$\\$([^$]+)\\$\\$|\\\\\\[([^\\n]*?)\\\\\\]|\\\\\\(([^\\n]*?)\\\\\\)|\\$([^$\\n]+)\\$|\\[…\\]")
	codeAtoms     = `"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|` + "`[^`]*`" +
		`|[0-9]+(?:\.[0-9]+)?|[[:alpha:]_$][[:alnum:]_$]*`
	genericTokens = regexp.MustCompile(`//[^\n]*|/\*[\s\S]*?\*/|` + codeAtoms)
	sqlTokens     = regexp.MustCompile(`--[^\n]*|/\*[\s\S]*?\*/|` + codeAtoms)
	shellTokens   = regexp.MustCompile(`#[^\n]*|` + codeAtoms)
	codeLanguages = map[string]string{
		"go": "Go", "golang": "Go", "ts": "TypeScript", "typescript": "TypeScript",
		"js": "JavaScript", "javascript": "JavaScript", "sql": "SQL",
		"sh": "Shell", "shell": "Shell", "bash": "Bash", "py": "Python", "python": "Python",
		"json": "JSON", "html": "HTML", "css": "CSS", "rust": "Rust",
	}
	codeKeywords = " as async await break case catch class const continue create default defer delete do else enum export false finally for from func function go group having if import in insert interface into join let limit map match new nil none null on order package panic pass range return select struct switch then throw true try type union update use var where while with yield "
)

func writeEscaped(out *strings.Builder, value string) {
	out.WriteString(html.EscapeString(value))
}

// reviewContent emits only fixed HTML and escaped card text. Exact texts
// keep literal notation so punctuation remains available for verbatim recall.
func reviewContent(text string, exact bool) template.HTML {
	if exact {
		return template.HTML(html.EscapeString(text))
	}
	var out strings.Builder
	end := 0
	for _, match := range codeFence.FindAllStringSubmatchIndex(text, -1) {
		writeReviewInline(&out, text[end:match[0]])
		language := text[match[2]:match[3]]
		key := strings.ToLower(language)
		label := codeLanguages[key]
		if label == "" {
			label = language
		}
		if label == "" {
			label = "Code"
		}
		out.WriteString(`<span class="recall-code"><span class="recall-code-bar"><span>`)
		writeEscaped(&out, label)
		out.WriteString(`</span><button type="button" class="recall-copy" data-copy-code hidden aria-label="Copy code">Copy</button></span><code class="recall-code-body">`)
		writeCode(&out, text[match[4]:match[5]], key)
		out.WriteString(`</code><span class="sr" role="status" data-code-status></span></span>`)
		end = match[1]
	}
	writeReviewInline(&out, text[end:])
	return template.HTML(out.String())
}

func writeReviewInline(out *strings.Builder, text string) {
	end := 0
	for _, match := range inlineContent.FindAllStringSubmatchIndex(text, -1) {
		writeEscaped(out, text[end:match[0]])
		switch {
		case match[2] >= 0:
			out.WriteString(`<code class="recall-inline-code">`)
			writeEscaped(out, text[match[2]:match[3]])
			out.WriteString("</code>")
		case match[4] >= 0:
			writeMath(out, text[match[4]:match[5]], true)
		case match[6] >= 0:
			writeMath(out, text[match[6]:match[7]], true)
		case match[8] >= 0:
			writeMath(out, text[match[8]:match[9]], false)
		case match[10] >= 0:
			raw := text[match[10]:match[11]]
			// A pair of currency amounts is ordinary prose.
			if strings.HasSuffix(raw, " ") {
				writeEscaped(out, text[match[0]:match[1]])
			} else {
				writeMath(out, raw, false)
			}
		default:
			out.WriteString(`<span class="recall-blank" aria-label="Recall blank">[…]</span>`)
		}
		end = match[1]
	}
	writeEscaped(out, text[end:])
}

func writeCode(out *strings.Builder, code, language string) {
	tokens := genericTokens
	switch language {
	case "sql":
		tokens = sqlTokens
	case "sh", "shell", "bash", "py", "python":
		tokens = shellTokens
	}
	end := 0
	for _, match := range tokens.FindAllStringIndex(code, -1) {
		writeEscaped(out, code[end:match[0]])
		token := code[match[0]:match[1]]
		word := token
		if language == "sql" {
			word = strings.ToLower(word)
		}
		var kind string
		switch {
		case strings.HasPrefix(token, "//"), strings.HasPrefix(token, "/*"), strings.HasPrefix(token, "--"), strings.HasPrefix(token, "#"):
			kind = "comment"
		case strings.ContainsRune("\"'`", rune(token[0])):
			kind = "string"
		case token[0] >= '0' && token[0] <= '9':
			kind = "number"
		case strings.Contains(codeKeywords, " "+word+" "):
			kind = "keyword"
		}
		if kind != "" {
			out.WriteString(`<span class="syntax-` + kind + `">`)
		}
		writeEscaped(out, token)
		if kind != "" {
			out.WriteString("</span>")
		}
		end = match[1]
	}
	writeEscaped(out, code[end:])
}

func richReviewLead(text string, exact bool, lead string, extended bool) (string, bool) {
	if exact || !extended || lead == "" {
		return lead, extended
	}
	text = strings.TrimSpace(text)
	// Long fenced code and formulas keep their original whitespace below
	// the fold. A compact lead is safe only when it is an intact prefix.
	if (codeFence.MatchString(text) || inlineContent.MatchString(text)) &&
		!strings.HasPrefix(strings.TrimSpace(text), lead) {
		return "", true
	}
	for _, match := range append(codeFence.FindAllStringIndex(text, -1), inlineContent.FindAllStringIndex(text, -1)...) {
		if match[0] < len(lead) && match[1] > len(lead) {
			return "", true
		}
	}
	return lead, extended
}
