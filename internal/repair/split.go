// Package repair defines the content shared by the reviewer and the library.
// No learner, session or grading data belongs in a model request.
package repair

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

type Card struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

func (c Card) Revision() string {
	raw, _ := json.Marshal(c)
	return fmt.Sprintf("%x", sha256.Sum256(raw))
}

type Split struct {
	First  Card   `json:"first"`
	Second Card   `json:"second"`
	Reason string `json:"reason"`
}

func (s Split) Valid(original Card) bool {
	valid := func(t string, n int) bool {
		return strings.TrimSpace(t) == t && t != "" && utf8.ValidString(t) && len(t) <= n && !strings.ContainsAny(t, "\x00\r") && !strings.Contains(t, "[…]")
	}
	same := func(a, b string) bool {
		return strings.EqualFold(strings.Join(strings.Fields(a), " "), strings.Join(strings.Fields(b), " "))
	}
	for _, c := range []Card{s.First, s.Second} {
		if !valid(c.Question, 500) || !valid(c.Answer, 650) || same(c.Question, original.Question) {
			return false
		}
	}
	return valid(s.Reason, 340) && !same(s.First.Question, s.Second.Question) && !same(s.First.Answer, s.Second.Answer)
}

// Extractive is a necessary, never sufficient, condition for automatic edits.
// Require both answers verbatim, in order, and each cue drawn from the
// original question. Reframing a definition into recognition needs review.
// This is an editorial restriction, never a learner-answer matcher.
func (s Split) Extractive(c Card) bool {
	words := func(x string) []string {
		return strings.FieldsFunc(strings.ToLower(x), func(r rune) bool { return unicode.IsSpace(r) || strings.ContainsRune(",;:.?!“”\"", r) })
	}
	key := strings.Join(words(c.Answer), " ")
	a, b := strings.Join(words(s.First.Answer), " "), strings.Join(words(s.Second.Answer), " ")
	if a == "" || b == "" || key != a+" "+b && key != a+" and "+b {
		return false
	}
	source := words(c.Question)
	for _, q := range []string{s.First.Question, s.Second.Question} {
		for _, w := range words(q) {
			if !slices.Contains(source, w) {
				return false
			}
		}
	}
	return true
}
