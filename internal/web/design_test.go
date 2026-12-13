package web

import (
	"strings"
	"testing"
)

func TestDesign_TouchTargetsAndFocusedInbox(t *testing.T) {
	b, err := staticFS.ReadFile("static/app.css")
	if err != nil {
		t.Fatal(err)
	}
	css := string(b)
	for _, want := range []string{
		"align-items: center; min-height: var(--touch);",
		"a.row-main { min-height: var(--touch); }",
		".sug:focus, .sug:focus-within { background: var(--raised); }",
	} {
		if !strings.Contains(css, want) {
			t.Errorf("missing design rule %q", want)
		}
	}
}
func TestDesign_ScrollbackIsOneLineAndMicroIsOnlyForKeys(t *testing.T) {
	b, _ := templateFS.ReadFile("templates/study.html")
	if strings.Contains(string(b), "answered-why sr") {
		t.Fatal("right-answer reasons must remain visible")
	}
	b, _ = templateFS.ReadFile("templates/layout.html")
	if !strings.Contains(string(b), `class="meta">test mode`) {
		t.Fatal("non-keyboard text must use meta, not micro")
	}
}

func TestG6_CheckUsesAccentForeground(t *testing.T) {
	b, _ := templateFS.ReadFile("templates/study.html")
	if strings.Contains(string(b), "btn-accent check") {
		t.Fatal("checkbox label color overrides accent contrast")
	}
	css, _ := staticFS.ReadFile("static/app.css")
	for _, token := range []string{"--on-accent: #F3EFE5;", "--on-accent: #0E1115;", ".btn-accent, .btn-ink {\n  background: var(--ink); border-color: var(--ink); color: var(--on-accent);"} {
		if !strings.Contains(string(css), token) {
			t.Fatalf("missing accent contrast token: %s", token)
		}
	}
}

func TestG7_MissedStrikeFollowsText(t *testing.T) {
	b, _ := templateFS.ReadFile("templates/study.html")
	if strings.Contains(string(b), `class="struck-line"`) {
		t.Fatal("overlay strike cannot follow wrapped text")
	}
	css, _ := staticFS.ReadFile("static/app.css")
	if !strings.Contains(string(css), ".struck-text { text-decoration: line-through;") {
		t.Fatal("missing native multiline strike")
	}
}

func TestVOICE1_CaptureIsAnExplicitStudyEnhancement(t *testing.T) {
	js, err := staticFS.ReadFile("static/voice.js")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"getUserMedia", "audio/wav", "/study/speech", "X-CSRF-Token", "pagehide", "visibilitychange"} {
		if !strings.Contains(string(js), want) {
			t.Errorf("missing %s", want)
		}
	}
	for _, forbidden := range []string{"SpeechRecognition", "requestSubmit", "/study/answer", "localStorage", "sessionStorage"} {
		if strings.Contains(string(js), forbidden) {
			t.Errorf("voice capture must stay separate from %s", forbidden)
		}
	}
}

func TestG14_InlineLinksKeepTouchTargets(t *testing.T) {
	b, _ := staticFS.ReadFile("static/app.css")
	if strings.Contains(string(b), "p .link, .meta .link { display: inline; min-height: 0; }") {
		t.Fatal("inline links override 44px minimum")
	}
}

func TestVerifierDesignRegressions(t *testing.T) {
	for file, wants := range map[string][]string{
		"static/app.css":       {"animation: strike 200ms", ".wordmark, .nav a, [data-again]"},
		"templates/draft.html": {"Not enough allowance"},
	} {
		var b []byte
		if strings.HasPrefix(file, "static/") {
			b, _ = staticFS.ReadFile(file)
		} else {
			b, _ = templateFS.ReadFile(file)
		}
		for _, want := range wants {
			if !strings.Contains(string(b), want) {
				t.Errorf("%s missing %s", file, want)
			}
		}
	}
}

func TestD8_ReadingMeasure(t *testing.T) {
	b, _ := staticFS.ReadFile("static/app.css")
	for _, rule := range []string{"--measure: 68ch;", "p { max-width: var(--measure); }", ".lede { font-size: var(--reading); max-width: var(--measure); }"} {
		if !strings.Contains(string(b), rule) {
			t.Errorf("reading measure missing %s", rule)
		}
	}
}

func TestD11_KeyboardShortcutsLiveInOneDisclosure(t *testing.T) {
	layout, _ := templateFS.ReadFile("templates/layout.html")
	if strings.Contains(string(layout), "data-keys") {
		t.Fatal("the shell still prints key hints")
	}
	study, _ := templateFS.ReadFile("templates/study.html")
	for _, entry := range []string{
		`aria-label="Keyboard shortcuts" aria-expanded="false" aria-controls="study-shortcuts"`,
		"<dt>Check answer</dt><dd><kbd>Enter</kbd>",
		"<dt>New line</dt><dd><kbd>Shift</kbd> + <kbd>Enter</kbd>",
		"<dt>Study</dt><dd><kbd>G</kbd> then <kbd>S</kbd>",
		"<dt>Billing</dt><dd><kbd>G</kbd> then <kbd>B</kbd>",
		"<dt>Try the line again</dt><dd><kbd>A</kbd>",
	} {
		if !strings.Contains(string(study), entry) {
			t.Errorf("missing shortcut entry %s", entry)
		}
	}
	for _, hint := range []string{"data-answer-hint", "Return to check", "enter or space for", "g i inbox"} {
		if strings.Contains(string(study), hint) {
			t.Errorf("the Study canvas still includes %q", hint)
		}
	}
}
