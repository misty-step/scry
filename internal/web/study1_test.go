package web_test

import (
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

// [STUDY-1] Study shows only the card in front of me: no rail, no answered
// rows, no upcoming cards, no creator line or date and no Copy ID (that
// lives on the card's own page); Snooze and Delete as quiet icon-and-label
// utilities. Proved through
// the server as a browser drives it (the headed half is
// scripts/verify-study1.mjs).

var (
	study1CopyRE   = regexp.MustCompile(`(?s)<button type="button" class="copy-id" data-copy-ref="(scry#\d+)" data-copy-id aria-label="Copy ID (scry#\d+)" title="(scry#\d+)">.*?</button>`)
	study1CountRE  = regexp.MustCompile(`data-session-count>Card (\d+) of (\d+)<`)
	study1DateRE   = regexp.MustCompile(`<time datetime="[0-9T:Z+-]+" title=`)
	study1HeadRE   = regexp.MustCompile(`(?s)<header class="sr" data-study-heading><h2>Study</h2><p>Recall what(?:&#39;|'|&rsquo;)s due today</p></header>`)
	study1RowsRE   = regexp.MustCompile(`(?s)<ol class="(scrollback|upcoming)"|<li class="answered">|class="tag tag-|Coming up`)
	study1ChipRE   = regexp.MustCompile(`ref-chip|data-card-meta|card-creator|By learner|By session miner`)
	study1VisRefRE = regexp.MustCompile(`>scry#\d+<`)
)

// study1Only checks one Study page (waiting or review) against STUDY-1.
func study1Only(t *testing.T, when, page string, id int64) {
	t.Helper()
	ref := "scry#" + strconv.FormatInt(id, 10) + `"`
	if !study1HeadRE.MatchString(page) {
		t.Errorf("%s: Study's heading and purpose are not kept for screen readers", when)
	}
	hasNot(t, page, `class="session-margin`, `<aside`, "margin-mode", "margin-purpose")
	if m := study1RowsRE.FindString(page); m != "" {
		t.Errorf("%s: another card shows beside the current one (%q)", when, m)
	}
	if m := study1ChipRE.FindString(page); m != "" {
		t.Errorf("%s: the creator line or the boxed reference is on the Study screen (%q)", when, m)
	}
	if study1DateRE.MatchString(page) {
		t.Errorf("%s: the card's creation date is on the Study screen", when)
	}
	if study1VisRefRE.MatchString(page) {
		t.Errorf("%s: the raw reference is printed on the card", when)
	}
	// Copy ID is not a Study control; the reference is nowhere on the card.
	hasNot(t, page, "data-copy-id", "data-copy-ref", "Copy ID", ref)
	// Feedback ([FB-1]) still picks up the current card.
	has(t, page, fmt.Sprintf(`data-feedback-card="%d"`, id))
}

func TestStory_STUDY1_StudyShowsOnlyTheCurrentCard(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("study1@example.com")
	b.addSet("nato-alphabet")
	w.model.script = []ai.Judgment{
		{Verdict: srs.Right, Reason: "Yes."},
		{Verdict: srs.Close, Reason: "Nearly."},
		{Verdict: srs.Missed, Reason: "Not it."},
		{Verdict: srs.Right, Reason: "Yes."},
	}
	body := b.mustGet("/study")
	var prompts []string
	for i := 0; i < 3; i++ {
		it, ok := b.current(body)
		if !ok {
			t.Fatalf("card %d is not waiting", i+1)
		}
		study1Only(t, "waiting card "+strconv.Itoa(i+1), body, it.ID)
		// The quiet progress count is the only sense of place.
		if c := study1CountRE.FindStringSubmatch(body); c == nil || c[1] != strconv.Itoa(i+1) {
			t.Errorf("card %d: count = %v", i+1, c)
		}
		for _, p := range prompts {
			hasNot(t, body, p) // no earlier question
		}
		review := b.answer(it, "x")
		study1Only(t, "review "+strconv.Itoa(i+1), review, it.ID)
		has(t, review, fmt.Sprintf(`data-session-count>Card %d of `, i+1))
		for _, p := range prompts {
			hasNot(t, review, p)
		}
		prompts = append(prompts, it.Prompt)
		body = b.next()
	}
	it, _ := b.current(body)
	// The card's own page keeps who made it and when ([AX-5]).
	card := b.mustGet("/library/items/" + strconv.FormatInt(it.ID, 10))
	has(t, card, `data-card-meta`, `class="card-creator">By `, fmt.Sprintf(`data-copy-ref="scry#%d"`, it.ID))
	if m := study1CopyRE.FindStringSubmatch(card); m == nil {
		t.Error("the card's own page lost Copy ID")
	} else {
		ref := "scry#" + strconv.FormatInt(it.ID, 10)
		if m[1] != ref || m[2] != ref || m[3] != ref {
			t.Errorf("Copy ID copies %q, names %q, tooltip %q; want %q", m[1], m[2], m[3], ref)
		}
		has(t, m[0], ">Copy ID<", ">Copied<", "icon-copy", "icon-check")
		hasNot(t, m[0], `class="btn`)
	}
	if !study1DateRE.MatchString(card) {
		t.Error("the card's own page lost its creation date")
	}
}

// Waiting: Snooze then Delete, after Check in keyboard order, in one row
// under the answer controls, then the key hints. Review: Edit card, Snooze,
// Delete in the card-management row, not in the dock. Neither holds Copy ID.
func TestStory_STUDY1_CardUtilitiesOrderAndShape(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("utilities@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	item, _ := b.current(page)
	order := []string{`data-answer-line`, `data-check>Check</button>`, `data-card-utilities`, `data-snooze`, `data-delete`, `data-shortcuts`, `data-manage-status`}
	last := -1
	for _, mark := range order {
		i := strings.Index(page, mark)
		if i < 0 || i < last {
			t.Fatalf("waiting card: %q is missing or out of order", mark)
		}
		last = i
	}
	row := between(t, page, "data-card-utilities", "data-manage-status")
	has(t, row, `<button class="utility" data-snooze aria-keyshortcuts="S">`, "icon-snooze", `<button class="utility" data-delete>`, "icon-bin")
	hasNot(t, row, item.Answer, `class="btn`, "data-copy-id", "Copy ID")

	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: "Nearly."}}
	review := b.answer(item, "almost")
	dock := between(t, review, `class="review-dock"`, `data-next-status`)
	hasNot(t, dock, "data-copy-id", "data-snooze", "data-delete")
	foot := between(t, review, `class="review-foot card-utilities"`, `data-manage-status`)
	last = -1
	for _, mark := range []string{`data-edit-toggle`, `data-snooze`, `data-delete`} {
		i := strings.Index(foot, mark)
		if i < 0 || i < last {
			t.Fatalf("review: %q is missing or out of order", mark)
		}
		last = i
	}
	has(t, foot, `<summary class="utility edit-toggle" data-edit-toggle aria-keyshortcuts="E">`)
	hasNot(t, foot, `class="btn edit-toggle`, `class="btn manage-btn`, `ref-chip`, "data-copy-id", "Copy ID")
}

// A focused session's line sits under the subject header at every width
// (there is no rail to hold it on desktop).
func TestStory_STUDY1_FocusedLineUnderTheSubjectHeader(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("focus1@example.com")
	b.addSet("kitchen-numbers")
	lib := w.lib("focus1@example.com")
	b.addSet("nato-alphabet")
	outline, _ := lib.Outline(ctx)
	var kitchen int64
	for _, o := range outline {
		if o.ParentID == 0 && o.Origin == "starter:kitchen-numbers" {
			kitchen = o.ID
		}
	}
	if kitchen == 0 {
		t.Fatal("no kitchen numbers deck")
	}
	body := b.mustGet("/study/idea/" + strconv.FormatInt(kitchen, 10))
	if _, ok := b.current(body); !ok {
		t.Fatal("no focused waiting card")
	}
	if strings.Count(body, "data-focused") != 1 {
		t.Fatalf("focused line appears %d times", strings.Count(body, "data-focused"))
	}
	head := strings.Index(body, "data-subject-header")
	focus := strings.Index(body, `<p class="meta focus-line" data-focused>`)
	prompt := strings.Index(body, `id="prompt"`)
	if head < 0 || focus < head || prompt < focus {
		t.Fatal("the focused line is not directly under the subject header")
	}
	hasNot(t, body, "desktop-focus", "phone-focus")
	css, _ := os.ReadFile("static/app.css")
	hasNot(t, string(css), ".phone-focus", ".desktop-focus", ".margin-focus")
}

// One centered column at every width, the same as the review's; Empty
// Study's kicker is visually hidden (never display: none) at every width.
func TestStory_STUDY1_OneCenteredColumnNoRail(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	session := cssRule(t, css, ".session")
	has(t, session, "display: block; max-width: 720px; margin-inline: auto;")
	hasNot(t, session, "grid-template-columns")
	hasNot(t, css, "196px")
	kicker := cssRule(t, css, ".study-kicker")
	has(t, kicker, "clip-path: inset(50%)")
	hasNot(t, kicker, "display: none")
	// Utilities: quiet, unbordered, 44 px tall; Copy ID is Meta mono in
	// ink-muted, never a chip.
	has(t, cssRule(t, css, ".utility"), "min-height: var(--touch);", "border: 0;", "background: transparent;", "font: 500 var(--body)/1.35 var(--text); color: var(--ink-body);")
	has(t, cssRule(t, css, ".copy-id"), "min-height: var(--touch);", "border: 0;", "background: none;", "font: 400 var(--meta)/1.4 var(--mono); color: var(--ink-muted);")

	empty := w.browser()
	empty.signUp("empty-study1@example.com")
	page := empty.mustGet("/study")
	has(t, page, `<p class="meta page-kicker study-kicker" data-study-kicker>`, `data-study-empty-heading>No cards to study yet.</h1>`)
	hasNot(t, page, `class="session-margin`)

	// The Copy ID script: "Copied" for about 2 s, the polite announcement
	// names the reference, "Couldn't copy" when the clipboard is missing.
	js, _ := staticAsset(t, w, "/static/app.js")
	has(t, js, `button.hasAttribute("data-copy-id")`, `"Copied " + ref`, `"Couldn't copy"`, `study ? 2000 : 2500`)
}

// The browser shows no other card, but GET /api/v1/due ([AX-1]) still lists
// the cards after the waiting one.
func TestStory_STUDY1_APIStillListsTheQueue(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "queue1@example.com")
	w.addCards(token, "Queue", "Q one?", "A one", "Q two?", "A two", "Q three?", "A three")
	page := b.mustGet("/study")
	for _, q := range []string{"Q one?", "Q two?", "Q three?"} {
		if strings.Count(page, q) > 1 {
			t.Errorf("%q shows more than once", q)
		}
	}
	shown := 0
	for _, q := range []string{"Q one?", "Q two?", "Q three?"} {
		if strings.Contains(page, q) {
			shown++
		}
	}
	if shown != 1 {
		t.Errorf("the Study page shows %d cards' questions, want only the current one", shown)
	}
	status, out := w.api("GET", "/api/v1/due", token, "")
	if status != 200 || len(list(t, out["queue"])) != 3 {
		t.Fatalf("due: %d %v", status, out)
	}
}
