package web

import (
	"os"
	"strings"
	"testing"
)

// [LEARN-3] The plate's 4:3 frame is reserved before any diagram exists:
// the skeleton and the drawn diagram fill the same box, so a diagram
// arriving moves nothing (CLS 0). The script decodes the image before the
// swap, waits out "Still drawing" (409), and enlarges a drawn plate in a
// dialog; its two inline icons are the exact markup icons.go draws.
func TestStory_LEARN3_PlateFrameReservesItsSpaceAndEnlarges(t *testing.T) {
	css, _ := os.ReadFile("static/app.css")
	js, _ := os.ReadFile("static/app.js")
	cs, jss := string(css), string(js)
	for _, want := range []string{
		".plate-frame {\n  position: relative; aspect-ratio: 4 / 3;",
		".plate-wait { position: absolute; inset: 0;",
		".plate-zoom { position: absolute; inset: 0;",
		".plate-frame img { display: block; width: 100%; height: 100%; object-fit: contain;",
		".session:has(.learn-teach.has-plate) { max-width: var(--frame); }",
		".learn-teach.has-plate { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); }",
		".tutor-skeleton span::after, .plate-wait::after {",
		".answer-status:has(.wait-words) .grading-mark, .plate-status .grading-mark {",
		".plate-wait::after { display: none; }",
	} {
		if !strings.Contains(cs, want) {
			t.Errorf("app.css is missing %q", want)
		}
	}
	for _, want := range []string{"img.decode", "res.status === 409", "Retry-After", "frame.replaceChildren(link)", "dialog.showModal()", "Still drawing."} {
		if !strings.Contains(jss, want) {
			t.Errorf("app.js is missing %q", want)
		}
	}
	for name, constant := range map[string]string{"expand": "EXPAND_ICON", "remove": "CLOSE_ICON"} {
		if !strings.Contains(jss, "var "+constant+" = '"+string(icon(name))+"';") {
			t.Errorf("app.js %s drifted from icons.go %q", constant, name)
		}
	}
}

// [S106-5] Snooze reads as "later": an alarm clock with a z on its face
// (owner ruling 2026-12-09), not the crescent moon that read as dark mode.
func TestS106_5_SnoozeIsAnAlarmClock(t *testing.T) {
	svg := string(icon("snooze"))
	if !strings.Contains(svg, `<circle cx="12" cy="13" r="7.5"/>`) || !strings.Contains(svg, "M9.75 10.5h4.5l-4.5 5h4.5") {
		t.Fatalf("snooze icon is not the alarm clock: %s", svg)
	}
	if strings.Contains(svg, "A8 8 0 1 1 9.5 4.5") {
		t.Fatal("snooze is still the crescent moon")
	}
}
