package web_test

import (
	"fmt"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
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
	has(t, start, "data-shelf", `href="/learn" data-create-own`)
	has(t, b.mustGet("/learn"), "What do you want to know?", "Start a lesson", "Queue for later", "data-mic")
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

// A past difficulty is a reason to offer one useful reminder, never a
// reason to leak it on the waiting card or to turn it into another task.
func TestStory_FOCUS1_RemindOnlyAfterAMiss(t *testing.T) {
	for _, verdict := range []srs.Verdict{srs.Close, srs.Missed, srs.Right} {
		t.Run(string(verdict), func(t *testing.T) {
			const email = "reminder@example.com"
			w, b, token := agentWorld(t, email)
			us := w.lib(email)
			source, err := us.Item(ctx, w.addCards(token, "Recall", "What changes when I get a cue?", "Ease of retrieval.")[0])
			if err != nil {
				t.Fatal(err)
			}
			target, err := us.Item(ctx, w.addCards(token, "Practice", "Why test myself before looking?", "To practice finding the answer.")[0])
			if err != nil {
				t.Fatal(err)
			}
			now := w.now()
			_, err = us.RecordReview(ctx, store.Review{ItemID: source.ID, At: now, Answer: "My memory", GradedPrompt: source.Prompt, GradedExpected: source.Answer, Verdict: srs.Close, Judge: "model"}, srs.State{Reps: 1, Last: now, Due: now.AddDate(0, 0, 3), Stability: 2}, false)
			if err != nil {
				t.Fatal(err)
			}
			if err = us.SetConceptEdge(ctx, source.IdeaID, target.IdeaID, store.Prerequisite, 1); err != nil {
				t.Fatal(err)
			}
			page := b.mustGet("/study")
			has(t, page, target.Prompt)
			hasNot(t, page, source.Answer, "data-reminder")
			w.model.script = []ai.Judgment{{Verdict: verdict, Reason: ai.CriterionSentence(verdict)}}
			reply := "So it lasts."
			if verdict == srs.Right {
				reply = target.Answer
			}
			review := b.answer(target, reply)
			has(t, review, "data-next", target.Answer)
			if verdict == srs.Right {
				hasNot(t, review, "data-reminder", source.Answer)
				has(t, review, "data-same-answer hidden")
			} else {
				has(t, review, "data-reminder", source.Prompt, source.Answer)
			}
			if w.model.judgeCalls() != 1 {
				t.Fatal("a reminder spent a second judgment")
			}
			if history, err := us.History(ctx, source.ID); err != nil || len(history) != 1 {
				t.Fatalf("affected prerequisite history: %v %v", history, err)
			}
		})
	}
}

// A shared, shortened title cannot strand either question.
func TestStory_FOCUS1_DistinctQuestionsWithTheSameTitle(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard("shared-title@example.com")
	const start = "When a test in my second language asks about words that I studied this morning, what happens if I "
	first, second := start+"try to recall them?", start+"see them on a list?"
	b.post("/learn/later", "q", first)
	status, page := b.post("/learn/later", "q", second)
	if status != 200 {
		t.Fatal(status)
	}
	has(t, page, `value="`+first+`"`, `value="`+second+`"`)
	if strings.Count(page, `class="idea-head saved-question"`) != 2 {
		t.Fatal("both saved questions need a direct route to their own explanation")
	}
}

func TestStory_FOCUS1_SaveAndReturn(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard("resume@example.com")
	b.addSet("nato-alphabet")
	card, ok := b.current(b.mustGet("/study"))
	if !ok {
		t.Fatal("no card waiting")
	}
	status, page := b.post("/learn/later", "q", "What makes a sound carry?")
	got, ok := b.current(page)
	if status != 200 || !ok || got.ID != card.ID || len(w.model.drafts) > 0 {
		t.Fatalf("save displaced the waiting card, status=%d", status)
	}
	has(t, page, "Saved for later.")
	has(t, b.mustGet("/library?find=sound"), "What makes a sound carry?")
}
