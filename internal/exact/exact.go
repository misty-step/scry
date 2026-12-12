// Package exact judges texts the learner marked exact, word for word.
// It is the one place Scry decides correctness without a model, and it
// does so only by comparing words in order.
package exact

import (
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Kind says what happened to one word.
type Kind string

const (
	Same    Kind = "same"    // the learner's word matches
	Missing Kind = "missing" // a word of the text the learner left out
	Wrong   Kind = "wrong"   // the learner's word, with the right word in Fix
	Extra   Kind = "extra"   // a word the learner added
)

// Op is one word of the judged text, in reading order.
type Op struct {
	Kind Kind   `json:"kind"`
	Word string `json:"word"`
	Fix  string `json:"fix,omitempty"`
}

// Result is a word-for-word judgment.
type Result struct {
	Ops     []Op `json:"ops"`
	Missing int  `json:"missing"`
	Swapped int  `json:"swapped"`
	Extra   int  `json:"extra"`
	Words   int  `json:"words"` // words in the text
}

type word struct {
	raw, key string
}

// Ignore prose punctuation but preserve the signs and separators in
// numbers. For example, the final period in "-3.14." is prose.
func comparisonKey(raw string) string {
	rs := []rune(norm.NFC.String(raw))
	var key strings.Builder
	for i, r := range rs {
		if unicode.IsPunct(r) {
			left := i > 0 && unicode.IsDigit(rs[i-1])
			right := i+1 < len(rs) && unicode.IsDigit(rs[i+1])
			separates := right && (left || r == '.' || r == ',')
			decimal := i+2 < len(rs) && (rs[i+1] == '.' || rs[i+1] == ',') && unicode.IsDigit(rs[i+2])
			sign := r == '-' && (right || decimal)
			suffix := left && r == '%'
			if !separates && !sign && !suffix {
				continue
			}
		}
		key.WriteRune(unicode.ToLower(r))
	}
	return key.String()
}

func words(s string) []word {
	var out []word
	for _, raw := range strings.Fields(s) {
		if key := comparisonKey(raw); key != "" {
			out = append(out, word{raw, key})
		}
	}
	return out
}

// A target made entirely of punctuation is itself the thing to recite.
func literal(s string) []word {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return []word{{s, s}}
}

// Diff compares the learner's answer with the text, word by word.
func Diff(text, answer string) Result {
	e, a := words(text), words(answer)
	if len(e) == 0 {
		e, a = literal(text), literal(answer)
	}
	n, m := len(e), len(a)
	// Longest common subsequence over normalized words.
	lcs := make([][]int, n+1)
	for i := range lcs {
		lcs[i] = make([]int, m+1)
	}
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if e[i].key == a[j].key {
				lcs[i][j] = lcs[i+1][j+1] + 1
			} else {
				lcs[i][j] = max(lcs[i+1][j], lcs[i][j+1])
			}
		}
	}
	res := Result{Words: n}
	flush := func(eRun, aRun []word) {
		k := min(len(eRun), len(aRun))
		for x := 0; x < k; x++ {
			res.Ops = append(res.Ops, Op{Kind: Wrong, Word: aRun[x].raw, Fix: eRun[x].raw})
			res.Swapped++
		}
		for _, wd := range eRun[k:] {
			res.Ops = append(res.Ops, Op{Kind: Missing, Word: wd.raw})
			res.Missing++
		}
		for _, wd := range aRun[k:] {
			res.Ops = append(res.Ops, Op{Kind: Extra, Word: wd.raw})
			res.Extra++
		}
	}
	i, j := 0, 0
	startE, startA := 0, 0
	for i < n && j < m {
		switch {
		case e[i].key == a[j].key:
			flush(e[startE:i], a[startA:j])
			res.Ops = append(res.Ops, Op{Kind: Same, Word: e[i].raw})
			i++
			j++
			startE, startA = i, j
		case lcs[i+1][j] >= lcs[i][j+1]:
			i++
		default:
			j++
		}
	}
	flush(e[startE:], a[startA:])
	return res
}

// Differences is the number of words that differ.
func (r Result) Differences() int { return r.Missing + r.Swapped + r.Extra }

// Perfect reports a word-for-word match.
func (r Result) Perfect() bool { return r.Differences() == 0 }

// Verdict is right only when word for word; any difference is missed.
func (r Result) Verdict() string {
	if r.Perfect() {
		return "right"
	}
	return "missed"
}

var numerals = []string{"no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"}

func count(n int, one, many string) string {
	num := ""
	if n < len(numerals) {
		num = numerals[n]
	} else {
		num = strconv.Itoa(n)
	}
	if n == 1 {
		return num + " " + one
	}
	return num + " " + many
}

// Why counts the differences in words, as one line.
func (r Result) Why() string {
	if r.Perfect() {
		return "Word for word."
	}
	var parts []string
	if r.Missing > 0 {
		parts = append(parts, count(r.Missing, "word missing", "words missing"))
	}
	if r.Swapped > 0 {
		if len(parts) == 0 {
			parts = append(parts, count(r.Swapped, "word swapped", "words swapped"))
		} else {
			parts = append(parts, count(r.Swapped, "swapped", "swapped"))
		}
	}
	if r.Extra > 0 {
		if len(parts) == 0 {
			parts = append(parts, count(r.Extra, "extra word", "extra words"))
		} else {
			parts = append(parts, count(r.Extra, "extra", "extra"))
		}
	}
	s := strings.Join(parts, ", ") + "."
	return strings.ToUpper(s[:1]) + s[1:]
}
