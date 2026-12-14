package web_test

import (
	"fmt"
	"strings"
	"testing"
)

// [FOCUS-1] Save an intention at zero cost, find it before recall exists,
// and reopen the *entire* question, even when its display title is shorter.
func TestStory_FOCUS1_KeepTheQuestion(t *testing.T) {
	const email = "later@example.com"
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard(email)
	us := w.lib(email)
	start := b.mustGet("/study")
	has(t, start, "What do you want to know?", "Teach me", "Save for later", "data-mic")
	before, _ := us.Subscription(ctx)
	q := "Why can I recognize a word in another language when I see it but struggle to retrieve it during a conversation?"
	for range 2 {
		status, page := b.post("/learn/later", "q", q)
		if status != 200 {
			t.Fatalf("save returned %d", status)
		}
		has(t, page, "Saved for later.", `action="/learn"`, `value="`+q+`"`, "Teach me")
		hasNot(t, page, "Study this idea", "Check progress", "Learn this concept", "0 cards ·")
	}
	after, _ := us.Subscription(ctx)
	cards, _, err := us.Counts(ctx, w.now())
	if err != nil || cards != 0 || before.AllowanceMicros != after.AllowanceMicros || w.model.judgeCalls() != 0 {
		t.Fatalf("save changed study or allowance, cards=%d err=%v", cards, err)
	}
	index := b.mustGet("/library?state=queued&find=conversation")
	has(t, index, "Why can I recognize", "Queued 1")
	if strings.Count(index, "data-concept-row") != 1 {
		t.Fatal("expected one saved question")
	}
	has(t, b.mustGet("/study"), "Why can I recognize", "queued-reading")
	for _, input := range []string{"   ", strings.Repeat("語", 1001)} {
		status, page := b.post("/learn/later", "q", input)
		if status != 422 || !strings.Contains(page, "ask-error") {
			t.Fatalf("invalid save returned %d", status)
		}
	}
}

func TestStory_FOCUS1_ReadingBeforeRecall(t *testing.T) {
	w, b, token := agentWorld(t, "rain@example.com")
	status, out := w.api("POST", "/api/v1/ideas", token, `{"title":"Petrichor","ideaResources":[{"kind":"article","title":"After rain","url":"https://example.org/rain"}]}`)
	if status != 201 {
		t.Fatal(status, out)
	}
	id := int(out["idea"].(map[string]any)["id"].(float64))
	detail := fmt.Sprintf("/library/ideas/%d", id)
	has(t, b.mustGet("/study"), "Petrichor", detail)
	for _, find := range []string{"rain", "petrichor"} {
		has(t, b.mustGet("/library?state=queued&find="+find), "Petrichor", detail, "Queued 1")
	}
	page := b.mustGet(detail)
	has(t, page, "After rain", "https://example.org/rain")
	hasNot(t, page, "data-study-idea", "Learn this concept", "No items here yet", "Check progress")
	other := w.browser()
	other.signUpNoCard("other@example.com")
	hasNot(t, other.mustGet("/library?find=rain"), "Petrichor", "After rain")
	if status, _ := other.get(detail); status != 404 {
		t.Fatalf("foreign reading = %d", status)
	}
	status, out = w.api("POST", "/api/v1/items", token, `{"items":[{"idea":"Petrichor","question":"Which molecule smells earthy?","answer":"Geosmin"}]}`)
	if status != 201 {
		t.Fatal(status, out)
	}
	for _, find := range []string{"rain", "petrichor", "molecule", "geosmin"} {
		index := b.mustGet("/library?state=queued&find=" + find)
		has(t, index, "Petrichor", detail, "Queued 1")
		if strings.Count(index, "data-concept-row") != 1 {
			t.Fatal("reading counted twice")
		}
	}
	has(t, b.mustGet(detail), "After rain", "Study this idea", "Which molecule")
}
