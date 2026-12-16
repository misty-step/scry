package web_test

import (
	"strings"
	"testing"

	"scry/internal/store"
	"scry/internal/webpush"
)

func TestStory_DAILY_4_SharedImprint(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	check := func(path string) {
		t.Helper()
		page := b.mustGet(path)
		has(t, page, `class="wordmark"`, `class="colophon"`, `data-plate="delphi"`, `class="questions"`, `/static/daily.css?`)
		hasNot(t, page, "speech is simulated", "no real charges or model")
		if strings.Count(page, "<footer ") != 1 {
			t.Errorf("%s footer count", path)
		}
		if path == "/signup" && (strings.Count(page, "7-day trial") != 1 || strings.Count(page, "no card needed") != 1) {
			t.Error("state the terms once")
		}
	}
	for _, p := range []string{"/", "/signup", "/signin"} {
		check(p)
	}
	b.signUp("daily4@example.com")
	b.addSet("kitchen-numbers")
	for _, p := range []string{"/study", "/shelf", "/learn", "/library", "/settings", "/settings/practice", "/billing"} {
		check(p)
	}
}

func TestStory_DAILY_5_QueueAndChangesArePersonalAndOptional(t *testing.T) {
	const email = "private-queue@example.com"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	id := w.addCards(token, "Lenses", "What is focal length?", "The focal distance.")[0]
	if _, err := us.QueueQuestion(ctx, "Why does a rainbow curve?", "Why does a rainbow curve?", w.now()); err != nil {
		t.Fatal(err)
	}
	card, err := us.PlanCard(ctx, id, w.now())
	if err != nil {
		t.Fatal(err)
	}
	p, err := us.Propose(ctx, id, card.Revision, store.Insight{Kind: "edit", Title: "Clarify the question", Question: "Where does a thin lens focus parallel rays?", Answer: "At its focal point."}, "Learner", w.now())
	if err != nil {
		t.Fatal(err)
	}
	page := b.mustGet("/library")
	has(t, page, "data-unstarted", "Why does a rainbow curve?", "data-improvement", "/settings/practice?pick="+p.ID+"#suggestion", "Review an edit")
	hasNot(t, page, p.Answer, p.Question)
	has(t, b.mustGet("/settings/practice?pick="+p.ID), `id="suggestion"`, p.Answer, card.Reference, "Apply edit")
	hasNot(t, b.mustGet("/library?find=Lenses"), "data-unstarted", "data-improvement")
	other := w.browser()
	other.signUp("other-daily5@example.com")
	other.addSet("kitchen-numbers")
	hasNot(t, other.mustGet("/library"), p.ID, "Why does a rainbow curve?")
	if err := us.Decide(ctx, p.ID, "skip", "", "Learner", 0, w.now()); err != nil {
		t.Fatal(err)
	}
	hasNot(t, b.mustGet("/library"), "data-improvement")
	if after, e := us.PlanCard(ctx, id, w.now()); e != nil || after.Revision != card.Revision {
		t.Fatal("reading or skipping changed the card", e)
	}
}

func TestStory_DAILY_3_NextReviewLinksToReminderSettings(t *testing.T) {
	w := newWorld(t)
	w.app.Push = webpush.Fixture{}
	b := w.browser()
	b.signUp("daily3-link@example.com")
	b.addSet("nato-alphabet")
	done := b.finish(func(it store.Item) string { return it.Answer })
	has(t, between(t, done, `class="done-next"`, "</details>"), `href="/settings#reminders"`)
	hasNot(t, b.mustGet("/settings"), `aria-describedby="reminders-help reminders-state" checked`)
}
