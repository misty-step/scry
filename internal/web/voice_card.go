package web

import (
	"html"
	"regexp"
	"strings"
	"unicode/utf8"

	"scry/internal/store"
)

type voiceCard struct {
	SpokenPrompt string `json:"spoken_prompt"`
	SpokenAnswer string `json:"spoken_answer"`
	BridgeCue    string `json:"bridge_cue"`
}

func spokenCard(card store.AgentCard) voiceCard {
	voice := voiceCard{SpokenPrompt: spokenText(card.Prompt), SpokenAnswer: spokenText(card.Answer)}
	if title := strings.TrimRight(spokenText(card.IdeaTitle), ".!?… "); title != "" {
		voice.BridgeCue = capSpokenText("This card is part of " + title + ".")
	}
	return voice
}

var (
	spokenFence            = regexp.MustCompile("(?m)^[ \\t]*(?:`{3,}|~{3,})[^\\r\\n]*$")
	spokenBlock            = regexp.MustCompile(`(?m)^\s{0,3}(?:#{1,6}|>|[-+*])\s+`)
	spokenLink             = regexp.MustCompile(`!?\[([^\[\]]*)\]\([^\n)]*\)`)
	spokenTag              = regexp.MustCompile(`(?i)</?[a-z][a-z0-9:-]*(?:\s+(?:"[^"]*"|'[^']*'|[^'"<>])*)?\s*/?>|<!--[^>]*-->`)
	spokenTightPunctuation = strings.NewReplacer(" ?", "?", " !", "!", " ,", ",", " .", ".")
	spokenEmphasis         = regexp.MustCompile(`(?:\*\*|__)([^*\n]+?)(?:\*\*|__)|\*([^*\n]+)\*`)
	spokenPunctuation      = regexp.MustCompile(`([!?])(?:[!?])+|\.{3,}`)
	spokenMath             = regexp.MustCompile(`\$\$([^$]+)\$\$|\$([^$\n]+)\$|\\\((.*?)\\\)|\\\[(.*?)\\\]`)
	spokenFraction         = regexp.MustCompile(`\\(?:d?frac|tfrac)\{([^{}]+)\}\{([^{}]+)\}`)
	spokenSqrt             = regexp.MustCompile(`\\sqrt\{([^{}]+)\}`)
	spokenCommand          = regexp.MustCompile(`\\([A-Za-z]+)`)
	mathWords              = strings.NewReplacer(
		`\left`, "", `\right`, "", `\cdot`, " times ", `\times`, " times ",
		`\leq`, " at most ", `\geq`, " at least ", `\neq`, " does not equal ",
		`\pm`, " plus or minus ", "*", " times ", "-", " minus ", "/", " divided by ",
		"+", " plus ", "=", " equals ", "^", " to the power of ", "_", " sub ",
		"{", " ", "}", " ",
	)
)

func spokenText(raw string) string {
	text := spokenFence.ReplaceAllString(raw, " ")
	text = html.UnescapeString(text)
	text = spokenTag.ReplaceAllString(text, "")
	text = spokenLink.ReplaceAllString(text, "$1")
	text = spokenBlock.ReplaceAllString(text, "")
	text = strings.ReplaceAll(text, "`", "")
	text = spokenMath.ReplaceAllStringFunc(text, func(math string) string {
		groups := spokenMath.FindStringSubmatch(math)
		if strings.HasSuffix(groups[2], " ") {
			return math
		}
		math = strings.Join(groups[1:], "")
		math = spokenFraction.ReplaceAllString(math, " $1 over $2 ")
		math = spokenSqrt.ReplaceAllString(math, " square root of $1 ")
		math = mathWords.Replace(math)
		return " " + spokenCommand.ReplaceAllString(math, "$1") + " "
	})
	text = spokenEmphasis.ReplaceAllString(text, "${1}${2}")
	text = strings.Join(strings.Fields(text), " ")
	text = spokenPunctuation.ReplaceAllString(text, "$1")
	text = spokenTightPunctuation.Replace(text)
	return capSpokenText(text)
}

func capSpokenText(text string) string {
	const limit = 240
	if len(text) <= limit || utf8.RuneCountInString(text) <= limit {
		return text
	}
	runes := []rune(text)
	head := string(runes[:limit-1])
	if boundary := strings.LastIndexByte(head, ' '); boundary >= len(string(runes[:limit-30])) {
		head = head[:boundary]
	}
	return strings.TrimRight(head, " .,;:!?") + "…"
}
