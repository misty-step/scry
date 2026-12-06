package web_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestWalkthrough_WhyAfterRevealAndBlankTeachesTheConcept(t *testing.T) {
	for name, form := range map[string][]string{"reveal": {"reveal", "1"}, "blank": nil} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			w.app.Explainer = &ai.FakeExplainer{}
			email := name + "-concept@example.com"
			b, token := s139Learner(t, w, email)
			const concept = "Opportunity cost is the value of the best alternative you give up."
			payload := fmt.Sprintf(`{"items":[{"question":"What is opportunity cost?","answer":%q,"idea":"Economics"}]}`, concept)
			if status, _ := w.api("POST", "/api/v1/items", token, payload); status != http.StatusCreated {
				t.Fatalf("create card = %d", status)
			}
			it, _ := b.current(b.mustGet("/study"))
			w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "Your answer was blank."}}
			answer := " \t\n"
			if name == "reveal" {
				answer = "discard this draft"
			}
			has(t, b.answer(it, answer, form...), "data-skipped", "data-explain-label>Why?<")
			us := w.lib(email)
			reviews, _ := us.History(ctx, it.ID)
			if len(reviews) != 1 || reviews[0].Answer != "" {
				t.Fatalf("expected one empty review: %+v", reviews)
			}
			rv := reviews[0]
			// A persisted answer-comparison explanation from before Pass A must
			// be replaced. The fallback can still show the snapshotted concept.
			if _, err := w.store.DB().Exec(`INSERT INTO review_explanations (user_id, review_id, body) VALUES (?, ?, ?)`,
				w.user(email).ID, rv.ID, "Your answer was blank."); err != nil {
				t.Fatal(err)
			}
			if name == "blank" {
				w.app.Explainer = &ai.FakeExplainer{Mode: "fail"}
			}
			status, body := b.explain(rv.ID, true)
			if status != 200 {
				t.Fatalf("Why = %d %s", status, body)
			}
			has(t, body, "the value of the best alternative you give up")
			hasNot(t, body, "Your answer was blank", "gave no answer")
			_, html := b.explain(rv.ID, false)
			has(t, between(t, html, "data-explanation role=", "</p>"), "the value of the best alternative you give up")
			after, _ := us.Review(ctx, rv.ID)
			if !reflect.DeepEqual(rv, after) {
				t.Fatal("Why changed the stored review")
			}
		})
	}
}

func TestWalkthrough_PrefetchIsReadOnlyAndNextRejectsStaleReviews(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "prefetch@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	first, _ := b.current(b.mustGet("/study"))
	us := w.lib(email)
	check := func() {
		t.Helper()
		before, err := us.ActiveSession(ctx)
		if err != nil || before == nil {
			t.Fatalf("load session: %v", err)
		}
		path := fmt.Sprintf("/study/prefetch?session=%d&item=%d", before.ID, first.ID)
		res := b.mustGet(path)
		var cards []struct {
			Item int64
			HTML string
		}
		if err := json.Unmarshal([]byte(res), &cards); err != nil || len(cards) != 3 {
			t.Fatalf("prefetch did not return 3 cards: %v, got %d", err, len(cards))
		}
		for i, card := range cards {
			if card.Item != before.Entries[i+1].Item.ID {
				t.Fatalf("preview %d = %d, want queue item %d", i, card.Item, before.Entries[i+1].Item.ID)
			}
			has(t, card.HTML, before.Entries[i+1].Item.Prompt, "data-answer-form")
			hasNot(t, card.HTML, "data-review", before.Entries[i+1].Item.Answer)
		}
		after, _ := us.ActiveSession(ctx)
		if !reflect.DeepEqual(before, after) {
			t.Fatal("prefetch mutated the queue or schedules")
		}
		if got := strings.TrimSpace(b.mustGet(fmt.Sprintf("/study/prefetch?session=%d&item=%d", before.ID+1, first.ID))); got != "[]" {
			t.Fatalf("stale session returned cards: %s", got)
		}
	}
	check()
	b.answer(first, "Alfa")
	check()
	sess, _ := us.ActiveSession(ctx)
	next := func() {
		b.post("/study/next", "study_id", strconv.FormatInt(sess.ID, 10), "review_id", strconv.FormatInt(sess.PendingReviewID, 10))
	}
	next()
	second, _ := b.current(b.mustGet("/study?on=1"))
	if second.ID != sess.Entries[1].Item.ID {
		t.Fatalf("Next got %d, expected %d", second.ID, sess.Entries[1].Item.ID)
	}
	b.answer(second, "Bravo")
	before, _ := us.ActiveSession(ctx)
	next()
	after, _ := us.ActiveSession(ctx)
	if before.PendingReviewID == 0 || !reflect.DeepEqual(before, after) {
		t.Fatal("retrying a stale Next dismissed a newer review")
	}
}

func TestWalkthrough_PrefetchLeavesNewCardsForTheNextSession(t *testing.T) {
	w := newWorld(t)
	const email = "prefetch-finish@example.com"
	b, token := s139Learner(t, w, email)
	add := func(question string) {
		t.Helper()
		payload := fmt.Sprintf(`{"items":[{"question":%q,"answer":"A test answer.","idea":"Test"}]}`, question)
		if status, _ := w.api("POST", "/api/v1/items", token, payload); status != http.StatusCreated {
			t.Fatalf("create card = %d", status)
		}
	}
	add("First card")
	item, _ := b.current(b.mustGet("/study"))
	has(t, b.answer(item, "A test answer."), "Finish session")
	sess, _ := w.lib(email).ActiveSession(ctx)
	add("Newly added card")
	path := fmt.Sprintf("/study/prefetch?session=%d&item=%d", sess.ID, item.ID)
	if got := strings.TrimSpace(b.mustGet(path)); got != "[]" {
		t.Fatalf("new cards must wait for the next session: %s", got)
	}
	b.post("/study/next", "study_id", strconv.FormatInt(sess.ID, 10), "review_id", strconv.FormatInt(sess.PendingReviewID, 10))
	if b.path != "/study/done" {
		t.Fatalf("Finish landed on %s", b.path)
	}
	has(t, b.mustGet("/study"), "Newly added card")
}
