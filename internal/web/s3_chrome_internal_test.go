package web

import (
	"regexp"
	"strings"
	"testing"
	"time"
)

// S3: the header toggle's plain save returns only to a local page a GET
// can open.
func TestS3_ThemeToggle_ReturnsOnlyToLocalPages(t *testing.T) {
	// Only local, GET-able pages are returned to.
	for in, want := range map[string]string{
		"/library": "/library", "//evil.example": "/settings?ok=theme", "https://evil.example/": "/settings?ok=theme",
		"/settings/tokens": "/settings?ok=theme", "/x\\y": "/settings?ok=theme", "": "/settings?ok=theme", "/api/v1/due": "/settings?ok=theme",
	} {
		if got := themeReturn(in); got != want {
			t.Errorf("themeReturn(%q) = %q, want %q", in, got, want)
		}
	}
	if nextTheme("system") != "light" || nextTheme("light") != "dark" || nextTheme("dark") != "system" || themeName("system") != "Auto" {
		t.Error("the toggle does not step Auto, Light, Dark")
	}
}

// S3: the studio footer's note on memory changes once a day.
func TestS3_Footer_StudioNoteChangesDaily(t *testing.T) {
	// The day's note is the same all day and moves on tomorrow.
	day := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	if studioNote(day) != studioNote(day.Add(20*time.Hour)) || studioNote(day) == studioNote(day.Add(24*time.Hour)) {
		t.Error("the studio note does not change once a day")
	}
}

// S3: the chrome's templates carry no inline style or script (strict CSP).
func TestS3_Chrome_TemplatesHaveNoInlineStyleOrScript(t *testing.T) {
	for _, name := range []string{"templates/layout.html", "templates/settings.html"} {
		raw, err := templateFS.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		s := string(raw)
		if strings.Contains(s, " style=") || strings.Contains(s, "<style") || regexp.MustCompile(`<script>|<script [^>]*>[^<]`).MatchString(s) || strings.Contains(s, " onclick=") {
			t.Errorf("%s carries inline style or script", name)
		}
	}
}
