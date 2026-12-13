package web_test

import (
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"golang.org/x/net/html"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestNoSelfGradingControls(t *testing.T) {
	w := newWorld(t)
	specimen := specimenHTML(t, w.browser().mustGet("/"))
	noSelfGradingMarkup(t, "Specimen", specimen)
	has(t, specimen, "specimen-typed", "Return to check", ">Correct</span>", "specimen-schedule")

	b, token := s139Learner(t, w, "no-self-grading@example.com")
	w.addCards(token, "Recall", "What is alpha?", "The first letter.",
		"What is beta?", "The second letter.", "What is gamma?", "The third letter.")
	w.model.script = []ai.Judgment{
		{Verdict: srs.Right, Reason: "It identifies the letter."},
		{Verdict: srs.Close, Reason: "It leaves out the position."},
		{Verdict: srs.Missed, Reason: "It identifies a different letter."},
	}
	waiting := b.mustGet("/study")
	for _, verdict := range []string{"Correct", "Almost", "Incorrect"} {
		noSelfGradingMarkup(t, "Study", waiting)
		has(t, waiting, `action="/study/answer"`, "data-answer-input", "data-check>Check")
		has(t, waiting, `type="button" data-mic aria-label="Speak answer"`)
		item, ok := b.current(waiting)
		if !ok {
			t.Fatal("expected a waiting card")
		}
		answer := "My recall answer for " + verdict
		review := b.answer(item, answer)
		noSelfGradingMarkup(t, verdict+" review", review)
		has(t, review, "data-verdict-grade>"+verdict+"</span>", "data-submitted>"+answer, "data-next-review")
		waiting = b.next()
	}

	status, _ := w.api("POST", "/api/v1/items", token, `{"items":[{"idea":"Exact recall","question":"Recite the line","answer":"Measure twice","exact":true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("creating exact card: HTTP %d", status)
	}
	waiting = b.mustGet("/study")
	item, ok := b.current(waiting)
	if !ok || !item.Exact {
		t.Fatal("expected an exact-text card")
	}
	noSelfGradingMarkup(t, "exact Study", waiting)
	review := b.answer(item, "Measure once")
	noSelfGradingMarkup(t, "exact review", review)
	has(t, review, `data-kind="exact"`, `id="word-comparison"`, "x-wrong", "x-missing", "data-next-review")
	_, retry := b.post("/study/next", "again", "1")
	has(t, retry, "data-answer-input")
	hasNot(t, retry, "data-verdict-label")
	noSelfGradingMarkup(t, "exact retry", retry)

	templates, err := filepath.Glob("templates/*.html")
	if err != nil || len(templates) == 0 {
		t.Fatalf("finding embedded templates: %v", err)
	}
	for _, path := range templates {
		source, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		noSelfGradingMarkup(t, path, templateAction.ReplaceAllString(string(source), ""))
	}

	scripts, err := filepath.Glob("static/*.js")
	if err != nil || len(scripts) == 0 {
		t.Fatalf("finding embedded scripts: %v", err)
	}
	for _, path := range scripts {
		js, _ := staticAsset(t, w, "/"+path)
		noSelfGradingMarkup(t, path+" (HTML literals)", js)
		if label := scriptRatingLabel.FindString(js); label != "" {
			t.Errorf("%s defines a possible self-grading control: %s", path, label)
		}
	}
}

var (
	templateAction    = regexp.MustCompile(`(?s){{.*?}}`)
	ratingName        = regexp.MustCompile(`(?i)^(again|hard|good|easy|knew it|missed it)(\b|$)`)
	ratingField       = regexp.MustCompile(`(?i)^(rating|self[-_]?rat(e|ing)|self[-_]?grad(e|ing)|fsrs[-_]?rating)$`)
	ratingNumber      = regexp.MustCompile(`^[1-4]$`)
	scriptRatingLabel = regexp.MustCompile(`(?i)(?:\b(?:textContent|innerText|ariaLabel|label)\s*[:=]\s*|setAttribute\(\s*["']aria-label["']\s*,\s*)["'\x60](?:again|hard|good|easy|knew it|missed it)["'\x60]|["'\x60](?:again|hard|good|easy|knew it|missed it)["'\x60]\s*,\s*["'\x60](?:again|hard|good|easy|knew it|missed it)["'\x60]`)
)

func noSelfGradingMarkup(t *testing.T, surface, markup string) {
	t.Helper()
	root, err := html.Parse(strings.NewReader(markup))
	if err != nil {
		t.Fatal(err)
	}
	numbers := map[string]bool{}
	for node := range root.Descendants() {
		if node.Type != html.ElementNode {
			continue
		}
		attr := map[string]string{}
		for _, a := range node.Attr {
			attr[a.Key] = a.Val
		}
		switch {
		case node.Data == "button", node.Data == "a", node.Data == "option",
			node.Data == "input" && attr["type"] != "hidden",
			attr["role"] == "button", attr["role"] == "radio":
		default:
			continue
		}
		// [AX-1] reserves this exact control for reopening the answer field.
		_, exactRetry := attr["data-again"]
		if exactRetry && attr["name"] == "again" && attr["form"] == "review-next" && attr["value"] == "1" {
			continue
		}
		var label strings.Builder
		for child := range node.Descendants() {
			if child.Type == html.TextNode {
				label.WriteString(child.Data)
			}
		}
		for _, text := range []string{label.String(), attr["aria-label"], attr["title"], attr["value"]} {
			text = strings.Join(strings.Fields(text), " ")
			if ratingName.MatchString(text) || ratingField.MatchString(attr["name"]) {
				t.Errorf("%s renders a possible self-grading control: <%s> %q (%q)", surface, node.Data, text, attr["name"])
				break
			}
			if ratingNumber.MatchString(text) && node.Data != "a" {
				numbers[text] = true
			}
		}
	}
	if len(numbers) == 4 {
		t.Errorf("%s renders a 1–4 rating group", surface)
	}
}
