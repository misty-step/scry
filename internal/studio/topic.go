package studio

import (
	"regexp"
	"strings"
)

// Topic carries the outline and one representative recall card into discovery.
type Topic struct {
	Parent, Title, Prompt, Answer string
}

func (t Topic) Query() string {
	parts := []string{}
	for _, part := range []string{t.Parent, t.Title, t.Prompt, t.Answer} {
		if part != "" {
			parts = append(parts, part)
		}
	}
	return strings.Join(parts, " — ")
}

var chunkTitle = regexp.MustCompile(`(?i)^(letters?|parts?|chapters?|sections?|units?|lessons?|pages?)\s+([a-z]|\d+)(\b|$)`)

func IsOutlineChunk(title string) bool { return chunkTitle.MatchString(strings.TrimSpace(title)) }
