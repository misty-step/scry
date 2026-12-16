package web_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"
)

// Follow the form on screen, including its session and version guards.
// A different browser always submits with its own anti-forgery token.
func submitTopic(t *testing.T, b *browser, page, action string) string {
	t.Helper()
	for _, form := range formRE.FindAllStringSubmatch(page, -1) {
		if form[1] != "/study/topic/"+action {
			continue
		}
		fields := url.Values{}
		for _, input := range hiddenRE.FindAllStringSubmatch(form[2], -1) {
			if input[1] != "csrf" {
				fields.Set(input[1], input[2])
			}
		}
		status, result := b.postValues(form[1], fields)
		if status != http.StatusOK {
			t.Fatalf("%s returned %d", action, status)
		}
		return result
	}
	t.Fatalf("missing %s form", action)
	return ""
}

func TestStory_DAILY_2_SwitchTopicWithoutGrading(t *testing.T) {
	w := newWorld(t)
	const email = "switch@example.com"
	b := w.browser()
	b.signUp(email)
	b.addSet("nato-alphabet")
	b.addSet("kitchen-numbers")
	us := w.lib(email)
	// Pin the order of this queue. A regular plan can fill its entire
	// daily budget from the first set and replan on pause instead.
	_, cards, err := us.StudyCandidates(ctx, w.now().Add(time.Hour), 0, 1, 100)
	if err != nil || len(cards) < 3 || cards[0].Deck == cards[len(cards)-1].Deck {
		t.Fatalf("expected two subjects, got %d candidates: %v", len(cards), err)
	}
	if _, err := us.StartSession(ctx, []int64{cards[0].ID, cards[len(cards)-1].ID, cards[1].ID}, w.now()); err != nil {
		t.Fatal(err)
	}
	page := b.mustGet("/study")
	has(t, page, "Pause topic")
	hasNot(t, page, "data-suggest-pause")
	card, ok := b.current(page)
	if !ok {
		t.Fatal("no first card")
	}
	place, err := us.IdeaPlace(ctx, card.IdeaID)
	if err != nil || !place.Nested {
		t.Fatalf("expected a starter section, got %+v: %v", place, err)
	}
	before, _ := us.ActiveSession(ctx)
	next := submitTopic(t, b, page, "pause")
	has(t, next, "Topic paused", "Undo")
	current, ok := b.current(next)
	if !ok {
		t.Fatal("no alternative")
	}
	nextPlace, _ := us.IdeaPlace(ctx, current.IdeaID)
	after, _ := us.ActiveSession(ctx)
	if nextPlace.TopicID == place.TopicID || before.ID != after.ID {
		t.Fatal("switch must stay in the mixed session and leave the entire set")
	}
	paused, _ := us.PausedTopics(ctx)
	if len(paused) != 1 || !paused[place.TopicID] {
		t.Fatalf("paused %+v, expected only %d", paused, place.TopicID)
	}
	for _, entry := range after.Entries {
		p, _ := us.IdeaPlace(ctx, entry.Item.IdeaID)
		if p.TopicID == place.TopicID {
			t.Fatal("a sibling section leaked through the pause")
		}
	}
	restored := submitTopic(t, b, next, "resume")
	if item, ok := b.current(restored); !ok || item.ID != card.ID {
		t.Fatal("undo did not return to the skipped card")
	}
	later := submitTopic(t, b, restored, "pause")
	has(t, later, "Topic paused")
	// A second tab still has the first Undo, fired within the same second.
	submitTopic(t, b, next, "resume")
	index := b.mustGet("/library?paused=1")
	has(t, index, "Paused topics", place.Topic, "Resume")
	submitTopic(t, b, index, "resume")
	paused, _ = us.PausedTopics(ctx)
	original, _ := us.Item(ctx, card.ID)
	history, _ := us.History(ctx, card.ID)
	if len(paused) != 0 || original.Sched != card.Sched || len(history) != 0 || w.model.judgeCalls() != 0 {
		t.Fatalf("resume left pause, changed schedule or judged the card: %+v, %+v", paused, history)
	}
}

func TestStory_DAILY_2_FocusedLessonSwitchAndPrivateUndo(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b, other := w.browser(), w.browser()
	const email = "focus-switch@example.com"
	b.signUp(email)
	b.addSet("mental-models")
	b.addSet("kitchen-numbers")
	us := w.lib(email)
	initial := b.mustGet("/study")
	_, cardID := learnStage(t, initial)
	card, err := us.Item(ctx, cardID)
	if err != nil {
		t.Fatal(err)
	}
	place, _ := us.IdeaPlace(ctx, card.IdeaID)
	focused := b.mustGet("/study/idea/" + learnID(place.TopicID))
	has(t, focused, "data-focused", "data-learn")
	other.signUp("other-switch@example.com")
	other.addSet("mental-models")
	submitTopic(t, other, focused, "pause")
	if p, _ := us.PausedTopics(ctx); len(p) != 0 {
		t.Fatal("another account paused the learner's topic")
	}
	switched := submitTopic(t, b, focused, "pause")
	has(t, switched, "data-topic-note", "data-learn")
	hasNot(t, switched, "data-focused")
	_, nextID := learnStage(t, switched)
	next, _ := us.Item(ctx, nextID)
	nextPlace, _ := us.IdeaPlace(ctx, next.IdeaID)
	session, err := us.ActiveSession(ctx)
	if err != nil || session == nil || session.Scope != 0 || nextPlace.TopicID == place.TopicID {
		t.Fatal("focused session did not hand off to a different subject in mixed Study")
	}
	submitTopic(t, other, switched, "resume")
	hasNot(t, other.mustGet("/library"), "Paused topics")
	if p, _ := us.PausedTopics(ctx); !p[place.TopicID] {
		t.Fatal("another account resumed the learner's topic")
	}
}

func TestStory_DAILY_2_RepeatedMissOffersChangeWithoutDiscardingReview(t *testing.T) {
	w, b, item, review := struggling(t)
	has(t, review, "data-suggest-pause", "Pause this topic?")
	us := w.lib("alice@example.com")
	before, _ := us.Item(ctx, item.ID)
	if p, _ := us.PausedTopics(ctx); len(p) != 0 {
		t.Fatal("a miss alone must never pause a topic")
	}
	other := submitTopic(t, b, review, "pause")
	has(t, other, "data-topic-note", "Choose a new topic")
	after, _ := us.Item(ctx, item.ID)
	history, _ := us.History(ctx, item.ID)
	if before.Sched != after.Sched || len(history) != 2 {
		t.Fatal("pausing a reviewed subject changed the schedule or score")
	}
	if s, _ := us.ActiveSession(ctx); s != nil {
		t.Fatal("empty session was left open")
	}
}

func TestStory_DAILY_2_StalePauseKeepsNewJudgment(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "stale-switch@example.com"
	b.signUp(email)
	b.addSet("kitchen-numbers")
	page := b.mustGet("/study")
	card, _ := b.current(page)
	review := b.answer(card, card.Answer)
	hasNot(t, review, "data-suggest-pause")
	result := submitTopic(t, b, page, "pause")
	has(t, result, "data-review")
	if p, _ := w.lib(email).PausedTopics(ctx); len(p) != 0 {
		t.Fatal("a stale pause dismissed a newer judgment")
	}
}

func TestStory_DAILY_5_OffersUnstartedQuestionWhenLastTopicPaused(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "neglected@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	us := w.lib(email)
	paused, err := us.QueueQuestion(ctx, "An older, paused question", "Old question?", w.now())
	if err != nil {
		t.Fatal(err)
	}
	if err := us.SetTopicPaused(ctx, paused, true, w.now()); err != nil {
		t.Fatal(err)
	}
	id, err := us.QueueQuestion(ctx, "Why do tides shift?", "Why do tides shift?", w.now())
	if err != nil {
		t.Fatal(err)
	}
	page := submitTopic(t, b, b.mustGet("/study"), "pause")
	has(t, page, "From your queue", "Why do tides shift?", `href="/library/ideas/`+learnID(id)+`"`, `href="/shelf"`, "Undo")
	hasNot(t, page, "An older, paused question")
	if len(w.model.drafts) != 0 || w.model.judgeCalls() != 0 {
		t.Fatal("surfacing a saved question caused work without consent")
	}
}
