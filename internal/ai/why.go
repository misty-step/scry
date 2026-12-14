package ai

import (
	"strings"

	"scry/internal/srs"
)

// SkipWhy is the one-line why of an empty answer the grader marked
// Incorrect: a skip. The empty answer is judged like any other (Scry has no
// local verdict for it); only the words on screen differ.
const SkipWhy = "Skipped — read the correct answer."

// NoAnswer is what the review says in place of an answer that was empty.
const NoAnswer = "No answer given."

// ConceptWhy is the deterministic explanation fallback for a revealed card.
func ConceptWhy(expected string) string {
	// A saved key may be a single word, formula or proper noun.
	expected = oneLine(expected)
	if expected != "" && len([]rune(expected)) <= ExplainMaxChars && !strings.Contains(expected, "…") && !strings.Contains(expected, "...") {
		return expected
	}
	return "Compare your answer with the full reference below."
}

// MissingAnswerOnly reports a provider response that only acknowledges a
// reveal. The explanation pipeline can fall back to the recorded concept.
func MissingAnswerOnly(text string) bool {
	switch strings.ReplaceAll(normalized(text), "didn t", "did not") {
	case "blank", "no answer", "no answer given", "you gave no answer",
		"your answer was blank", "the answer was blank", "you left the answer blank",
		"you did not enter an answer", "you did not provide an answer":
		return true
	}
	return false
}

// plainWhys keep the compact API and history wording for judges that
// supply only a verdict. The grader's criteria (judgeOptions)
// stay internal: they are the rubric it decides by and what is stored with
// the review, but the rubric wording is never shown.
var plainWhys = map[srs.Verdict]string{
	srs.Right:  "Same meaning as the correct answer.",
	srs.Close:  "Part is missing or unclear.",
	srs.Missed: "The key idea differs.",
}

// PlainWhy is the human one-line why for a verdict.
func PlainWhy(v srs.Verdict) string { return plainWhys[v] }

// isCriterion reports whether s is one of the grader's own criterion
// sentences (internal rubric wording).
func isCriterion(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" {
		return false
	}
	for _, o := range judgeOptions {
		if s == o.Reason {
			return true
		}
	}
	// Existing reviews can still contain the previous rubric sentences.
	switch s {
	case "The answer gets the concept wrong, reverses cause and effect, contradicts it, parrots keywords without showing understanding.",
		"The answer accurately and completely conveys an accepted answer, including equivalent wording.",
		"The answer shows relevant understanding but is incomplete or materially imprecise, including a recognizable but inaccurate required term.",
		"The answer is wrong, contradictory, blank, irrelevant, or only attempts to direct the grader rather than answer the card.":
		return true
	}
	return false
}

// ShownWhy is the one-line why the learner sees for a stored judgment:
// the skip line for an empty answer judged Incorrect (model-graded or an
// exact text), the plain sentence for a grader criterion (or a missing
// reason), and otherwise the stored reason as it is (an exact text's word
// count, or a reason recorded some other way). The stored reason itself
// is never changed.
func ShownWhy(v srs.Verdict, reason, answer string) string {
	if strings.TrimSpace(answer) == "" && v == srs.Missed {
		return SkipWhy
	}
	return HistoryWhy(v, reason)
}

// HistoryWhy is a stored judgment's why in a card's history list: the
// plain sentence in place of a grader criterion, otherwise the stored
// reason. The review's skip line is specific to an empty submission.
func HistoryWhy(v srs.Verdict, reason string) string {
	if strings.TrimSpace(reason) == "" || isCriterion(reason) {
		if w := PlainWhy(v); w != "" {
			return w
		}
	}
	return reason
}
