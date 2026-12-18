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

// The newest additions can be outside both the first page of Topics and
// the scheduler's ordinary candidate window. Choosing them stays optional.
func TestStory_DAILY_5_FindAndPinRecentConceptBeyondBacklog(t *testing.T) {
	const email = "backlog@example.test"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	us := w.lib(email)
	for i := range 25 {
		title := "Earlier topic " + string(rune('A'+i))
		idea, err := us.CreateIdea(ctx, 0, title, "", "", w.now())
		if err != nil {
			t.Fatal(err)
		}
		for j := range 9 {
			if _, err := us.AddItem(ctx, store.NewItem{IdeaID: idea, Prompt: title + string(rune('a'+j)), Answer: "Answer"}, w.now()); err != nil {
				t.Fatal(err)
			}
		}
	}
	it := mustItem(t, us, w.addCards(token, "Newest topic", "What is a solstice?", "A seasonal extreme")[0])
	id := learnID(it.IdeaID)
	index := "/library?state=queued"
	page := b.mustGet(index)
	has(t, page, "Newest first", "Newest topic", "Earlier topic Y", `href="/study/idea/`+id+`"`, `action="/library/ideas/`+id+`/pin"`)
	hasNot(t, page, "Earlier topic A")
	if strings.Index(page, "Newest topic") > strings.Index(page, "Earlier topic Y") {
		t.Fatal("the most recent concept should lead the page")
	}
	has(t, b.mustGet(index+"&page=2"), "Earlier topic A")
	hasNot(t, b.mustGet(index+"&page=2"), "Newest topic")
	has(t, b.mustGet(index+"&find=topic"), "Newest topic")
	hasNot(t, b.mustGet("/library"), "Newest first")
	b.post("/library/ideas/"+id+"/pin", "pinned", "1", "index", index)
	_, current := learnStage(t, b.mustGet("/study"))
	if current != it.ID {
		t.Fatalf("Study started with %d instead of pinned %d", current, it.ID)
	}
}
