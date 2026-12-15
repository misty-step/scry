package web_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestStory_REV2_AutomaticWhyIsBoundToANewAttempt(t *testing.T) {
	for _, tc := range []struct {
		name, answer, reason string
		grade                srs.Verdict
		want                 bool
	}{
		{"almost", "Only speed.", ai.CriterionSentence(srs.Close), srs.Close, true},
		{"incorrect", "Neither.", ai.CriterionSentence(srs.Missed), srs.Missed, true},
		{"tailored", "Speed.", "You omitted direction.", srs.Close, false},
		{"correct", "Direction.", ai.CriterionSentence(srs.Right), srs.Right, false},
		{"blank", " ", ai.CriterionSentence(srs.Missed), srs.Missed, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, b, token := agentWorld(t, "why@example.com")
			w.addCards(token, "Motion", "What does velocity add to speed?", "Direction.")
			w.model.script = []ai.Judgment{{Verdict: tc.grade, Reason: tc.reason}}
			item, _ := b.current(b.mustGet("/study"))
			submit := func() string {
				body := url.Values{"csrf": {b.csrf}, "item_id": {fmt.Sprint(item.ID)}, "answer": {tc.answer}}
				req, err := http.NewRequest("POST", w.srv.URL+"/study/answer", strings.NewReader(body.Encode()))
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
				req.Header.Set("X-Requested-With", "fetch")
				res, err := b.c.Do(req)
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				if res.StatusCode != 200 {
					t.Fatalf("status %d", res.StatusCode)
				}
				return res.Request.URL.Query().Get("feedback")
			}
			actual := submit()
			s, err := w.lib("why@example.com").ActiveSession(ctx)
			if err != nil || s == nil || s.PendingReviewID == 0 {
				t.Fatal("expected pending review", err)
			}
			want := ""
			if tc.want {
				want = fmt.Sprint(s.PendingReviewID)
			}
			if actual != want {
				t.Fatalf("feedback = %q, want %q", actual, want)
			}
			if submit() != "" || w.model.judgeCalls() != 1 {
				t.Fatal("stale answer retriggered feedback or judgment")
			}
		})
	}
}

func TestStory_REV2_FollowUpKeepsTheSameReview(t *testing.T) {
	const email = "followup@example.com"
	w, b, token := agentWorld(t, email)
	_, other := s139Learner(t, w, "other-learner@example.com")
	const question = "Why do delayed cue-only judgments of learning predict recall better than immediate ratings?"
	w.addCards(token, "Memory", question, "The cue must retrieve the answer from long-term memory.", "What is prediction?", "An estimate.")
	card := s139Item(t, w.lib(email), question)
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: ai.CriterionSentence(srs.Close)}}
	hasNot(t, b.mustGet("/study"), "data-review-ask", "data-review-check", "data-review-diagram")
	page := b.answer(card, "There's time to forget.")
	id, ok := b.reviewed(page)
	if !ok {
		t.Fatal("review missing")
	}
	has(t, page, "data-review-diagram", "data-review-ask", "data-review-check", "Can “river” bring back “glass”?")
	route := fmt.Sprintf("/api/v1/reviews/%d/ask", id)
	const body = `{"ask":"Give me another example."}`
	if code, _ := w.api("POST", route, other, body); code != 404 {
		t.Fatalf("another learner: %d", code)
	}
	if code, _ := w.api("POST", route, token, `{"ask":"  "}`); code != 422 {
		t.Fatalf("empty question: %d", code)
	}
	code, turn := w.api("POST", route, token, body)
	if code != 200 || turn["reply"] == nil {
		t.Fatalf("follow-up: %d %v", code, turn)
	}
	status, page := b.post("/study/ask", "item_id", fmt.Sprint(card.ID), "review_id", fmt.Sprint(id), "ask", "Why does that matter?")
	if status != 200 {
		t.Fatalf("reply status %d", status)
	}
	has(t, page, "Give me another example.", fmt.Sprint(turn["reply"]), "Earlier questions", "data-last-reply", "Why does that matter?", `data-explain aria-expanded="true"`)
	if rid, ok := b.reviewed(page); !ok || rid != id || w.model.judgeCalls() != 1 {
		t.Fatal("question moved or regraded the review")
	}
	b.next()
	if code, _ := w.api("POST", route, token, body); code != 409 {
		t.Fatalf("advanced review: %d", code)
	}
	hasNot(t, b.mustGet("/study"), "Why does that matter?", "Give me another example.")
}
