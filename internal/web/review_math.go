package web

import (
	"strings"
	"unicode"
)

var mathSymbols = map[string]string{
	"alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "theta": "θ",
	"lambda": "λ", "mu": "μ", "pi": "π", "rho": "ρ", "sigma": "σ", "phi": "φ", "omega": "ω",
	"Gamma": "Γ", "Delta": "Δ", "Sigma": "Σ", "Omega": "Ω",
	"times": "×", "cdot": "·", "pm": "±", "div": "÷", "le": "≤", "leq": "≤", "ge": "≥", "geq": "≥",
	"ne": "≠", "neq": "≠", "approx": "≈", "infty": "∞", "to": "→", "rightarrow": "→", "sum": "∑",
	"prod": "∏", "int": "∫", "partial": "∂", "nabla": "∇", "in": "∈", "log": "log", "ln": "ln",
	"sin": "sin", "cos": "cos", "tan": "tan", "lim": "lim",
}

// The card notation subset maps to native MathML. The depth limit keeps
// deeply nested learner input bounded, including during server rendering.
type mathReader struct{ rest []rune }

func writeMath(out *strings.Builder, raw string, display bool) {
	parser := mathReader{rest: []rune(raw)}
	class := "recall-math"
	if display {
		class += " recall-math-display"
	}
	out.WriteString(`<span class="` + class + `"><math>`)
	out.WriteString(parser.row(0, false))
	out.WriteString("</math></span>")
}

func mathNode(tag, text string) string {
	return "<" + tag + ">" + text + "</" + tag + ">"
}

func (p *mathReader) skipSpaces() {
	for len(p.rest) > 0 && unicode.IsSpace(p.rest[0]) {
		p.rest = p.rest[1:]
	}
}

func (p *mathReader) row(depth int, group bool) string {
	var out strings.Builder
	for p.skipSpaces(); len(p.rest) > 0; p.skipSpaces() {
		if group && p.rest[0] == '}' {
			p.rest = p.rest[1:]
			break
		}
		base := p.atom(depth)
		var sub, sup string
		for p.skipSpaces(); len(p.rest) > 0; p.skipSpaces() {
			mark := p.rest[0]
			if mark != '_' && mark != '^' || mark == '_' && sub != "" || mark == '^' && sup != "" {
				break
			}
			p.rest = p.rest[1:]
			if mark == '_' {
				sub = p.atom(depth)
			} else {
				sup = p.atom(depth)
			}
		}
		switch {
		case sub != "" && sup != "":
			base = mathNode("msubsup", base+sub+sup)
		case sub != "":
			base = mathNode("msub", base+sub)
		case sup != "":
			base = mathNode("msup", base+sup)
		}
		out.WriteString(base)
	}
	return mathNode("mrow", out.String())
}

func (p *mathReader) atom(depth int) string {
	p.skipSpaces()
	if len(p.rest) == 0 {
		return "<mrow></mrow>"
	}
	r := p.rest[0]
	p.rest = p.rest[1:]
	if depth >= 16 {
		return mathNode("mtext", "…")
	}
	switch {
	case r == '{':
		return p.row(depth+1, true)
	case r == '\\':
		return p.command(depth + 1)
	case unicode.IsDigit(r):
		return mathNode("mn", string(r))
	case unicode.IsLetter(r):
		return mathNode("mi", string(r))
	default:
		var escaped strings.Builder
		writeEscaped(&escaped, string(r))
		return mathNode("mo", escaped.String())
	}
}

func (p *mathReader) command(depth int) string {
	n := 0
	for n < len(p.rest) && unicode.IsLetter(p.rest[n]) {
		n++
	}
	command := string(p.rest[:n])
	p.rest = p.rest[n:]
	switch command {
	case "frac", "dfrac", "tfrac":
		numerator := p.atom(depth)
		return mathNode("mfrac", numerator+p.atom(depth))
	case "sqrt":
		return mathNode("msqrt", p.atom(depth))
	case "hat":
		return mathNode("mover", p.atom(depth)+mathNode("mo", "^"))
	case "bar", "overline":
		return mathNode("mover", p.atom(depth)+mathNode("mo", "¯"))
	case "vec":
		return mathNode("mover", p.atom(depth)+mathNode("mo", "→"))
	case "text", "mathrm", "mathbf", "mathit":
		return p.atom(depth)
	case "left", "right":
		return p.atom(depth)
	case "":
		return p.atom(depth)
	}
	if symbol, ok := mathSymbols[command]; ok {
		return mathNode("mo", symbol)
	}
	// Keep unfamiliar command names readable without printing TeX escapes.
	return mathNode("mi", command)
}
