package web

import (
	"strings"
	"time"
)

// The signed-in chrome (S3): a header centred on Study, one compact
// Auto / Light / Dark toggle, and the studio footer.

// themeCycle is the order the header's one toggle steps through: Auto
// (follow the system), then Light, then Dark, then Auto again.
var themeCycle = map[string]string{"system": "light", "light": "dark", "dark": "system"}

// themeNames are the toggle's words for each mode.
var themeNames = map[string]string{"system": "Auto", "light": "Light", "dark": "Dark"}

// nextTheme is the mode the header toggle switches to from theme.
func nextTheme(theme string) string {
	if n, ok := themeCycle[theme]; ok {
		return n
	}
	return "light"
}

// themeName is the toggle's word for a mode: Auto, Light or Dark.
func themeName(theme string) string {
	if n, ok := themeNames[theme]; ok {
		return n
	}
	return "Auto"
}

// studioNotes are the footer's one line about memory, one per day. They
// are plain statements about how recall works: no slogans, no praise.
var studioNotes = []string{
	"Recall is the rehearsal. Reading again is only the audience.",
	"A little forgetting first makes the next recall count for more.",
	"Five minutes today keeps a year of reading within reach.",
	"An answer in your own words is the one you keep.",
	"The best time to review is just before you would forget.",
	"Mixing decks feels harder and sticks longer.",
	"Saying it aloud is still recall. The mic counts.",
}

// studioNote is the footer's line for the learner's day: the same all day,
// a different one tomorrow.
func studioNote(now time.Time) string {
	day := now.UTC().YearDay() + now.UTC().Year()*366
	return studioNotes[day%len(studioNotes)]
}

// themeReturn is where a plain (scriptless) save from the header toggle
// goes back to: the page it was pressed on, when that is a local page a
// GET can open. A POST-only Settings page (a token just made) returns to
// Settings; anything else that is not a plain local path returns there too.
func themeReturn(next string) string {
	if next == "" || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") ||
		strings.ContainsAny(next, "\\\r\n") || strings.HasPrefix(next, "/settings") || strings.HasPrefix(next, "/api/") {
		return "/settings?ok=theme"
	}
	return next
}
