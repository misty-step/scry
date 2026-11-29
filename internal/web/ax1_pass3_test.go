package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// [AX-1] Pass 3. An answer to a card that is not the one waiting is
// refused (409) before anything moves: an exact text's judgment that is
// still up keeps its Again, and the session keeps its place.
func TestAX1_API_OutOfOrderReviewKeepsTheAgainOffer(t *testing.T) {
	const email = "order@example.com"
	w, _, token := agentWorld(t, email)
	lib := w.lib(email)
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [
		{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true},
		{"question": "Recite the second maxim", "answer": "Nothing in excess", "idea": "Mottos", "exact": true},
		{"question": "Recite the third maxim", "answer": "Surety brings ruin", "idea": "Mottos", "exact": true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("adding exact cards: %d %v", status, out)
	}
	var ids []int64
	for _, id := range list(t, out["ids"]) {
		ids = append(ids, num(id))
	}
	a1, a2, a3 := ids[0], ids[1], ids[2]
	answer := func(id int64, text string) (int, map[string]any) {
		return w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": %q}`, id, text))
	}
	again := func(id int64, text string) (int, map[string]any) {
		return w.api("POST", fmt.Sprintf("/api/v1/items/%d/again", id), token, fmt.Sprintf(`{"answer": %q}`, text))
	}
	reviews := func(id int64) int {
		h, _ := lib.History(ctx, id)
		return len(h)
	}
	if _, due := w.api("GET", "/api/v1/due", token, ""); num(obj(t, due["current"])["id"]) != a1 {
		t.Fatalf("the first maxim should wait: %v", due["current"])
	}
	status, scored := answer(a1, "Know yourself")
	if status != http.StatusCreated || num(obj(t, scored["again"])["item_id"]) != a1 || num(obj(t, scored["next"])["id"]) != a2 {
		t.Fatalf("the scored answer: %d %v", status, scored)
	}
	pending := num(obj(t, scored["review"])["id"])

	// A card from later in the session, and a card added after it was
	// planned (in no session at all): refused, and nothing moves.
	status, out = w.api("POST", "/api/v1/items", token, `{"items": [{"question": "What is the SI unit of force?", "answer": "The newton", "idea": "Physics"}]}`)
	if status != http.StatusCreated {
		t.Fatalf("adding a card: %d %v", status, out)
	}
	outside := num(list(t, out["ids"])[0])
	for _, id := range []int64{a3, outside} {
		status, out := answer(id, "Surety brings ruin")
		if status != http.StatusConflict {
			t.Fatalf("answering card %d out of order: %d %v", id, status, out)
		}
		if phase := w.phaseOf(email); phase != "pending-review" {
			t.Fatalf("an out-of-order answer moved the session to %s", phase)
		}
		_, due := w.api("GET", "/api/v1/due", token, "")
		if offer := obj(t, due["again"]); num(offer["item_id"]) != a1 || num(offer["review_id"]) != pending || num(due["pending_review_id"]) != pending {
			t.Fatalf("after the out-of-order answer to %d, due = %v", id, due)
		}
		if reviews(id) != 0 {
			t.Fatalf("the out-of-order answer to %d was recorded", id)
		}
		// The refusal names the waiting card and the Again still on offer.
		if num(obj(t, out["current"])["id"]) != a2 || num(obj(t, out["again"])["item_id"]) != a1 ||
			!strings.Contains(fmt.Sprint(out["error"]), fmt.Sprintf("card %d is", a2)) {
			t.Fatalf("the refusal of card %d: %v", id, out)
		}
	}
	if w.model.judgeCalls() != 0 {
		t.Fatalf("an out-of-order answer reached the model (%d calls)", w.model.judgeCalls())
	}
	// Again is still on offer for the first maxim, and is taken.
	if status, out = again(a1, "Know thyself"); status != http.StatusCreated || obj(t, out["review"])["practice"] != true || obj(t, out["review"])["verdict"] != "correct" {
		t.Fatalf("Again after the refused answers: %d %v", status, out)
	}
	// The waiting card's answer moves on, as it always did.
	if status, out = answer(a2, "Nothing in excess"); status != http.StatusCreated || num(obj(t, out["again"])["item_id"]) != a2 || num(obj(t, out["next"])["id"]) != a3 {
		t.Fatalf("answering the waiting card: %d %v", status, out)
	}

	// The session's last card: its judgment is up and nothing waits behind
	// it. A card from outside the session is refused there too, and the
	// last card's Again survives.
	if status, out = answer(a3, "Surety"); status != http.StatusCreated || out["next"] != nil || num(obj(t, out["again"])["item_id"]) != a3 {
		t.Fatalf("the last card: %d %v", status, out)
	}
	if status, out = answer(outside, "The newton"); status != http.StatusConflict || out["current"] != nil || num(obj(t, out["again"])["item_id"]) != a3 ||
		!strings.Contains(fmt.Sprint(out["error"]), "GET /api/v1/due moves on") {
		t.Fatalf("answering outside the session on its last judgment: %d %v", status, out)
	}
	if w.phaseOf(email) != "pending-review" || reviews(outside) != 0 {
		t.Fatalf("the refusal moved the session (%s) or recorded something (%d)", w.phaseOf(email), reviews(outside))
	}
	if status, out = again(a3, "Surety brings ruin"); status != http.StatusCreated || obj(t, out["review"])["practice"] != true {
		t.Fatalf("Again on the last card after the refusal: %d %v", status, out)
	}
}

// [AX-1] Pass 3. POST /api/v1/items/{id}/again needs an answer: a JSON
// string, which may be blank. null, {"answer": null} and {} are 400 and
// change nothing; {"answer": ""} is a blank practice attempt.
func TestAX1_API_AgainRefusesANullAnswer(t *testing.T) {
	const email = "nulls@example.com"
	w, _, token := agentWorld(t, email)
	lib := w.lib(email)
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("exact card: %d %v", status, out)
	}
	motto := num(list(t, out["ids"])[0])
	if _, due := w.api("GET", "/api/v1/due", token, ""); num(obj(t, due["current"])["id"]) != motto {
		t.Fatalf("the exact text should wait: %v", due)
	}
	if status, out = w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Know"}`, motto)); status != http.StatusCreated {
		t.Fatalf("exact answer: %d %v", status, out)
	}
	path := fmt.Sprintf("/api/v1/items/%d/again", motto)
	for _, body := range []string{`null`, ` null `, `{"answer": null}`, `{}`} {
		status, out := w.api("POST", path, token, body)
		if status != http.StatusBadRequest || !strings.Contains(fmt.Sprint(out["error"]), `{"answer": "…"}`) {
			t.Errorf("POST again %q: %d %v, want 400", body, status, out)
		}
		if h, _ := lib.History(ctx, motto); len(h) != 1 || w.phaseOf(email) != "pending-review" {
			t.Fatalf("POST again %q recorded (%d reviews) or moved (%s) something", body, len(h), w.phaseOf(email))
		}
	}
	// A blank string is an answer: a practice attempt, judged word for word.
	status, out = w.api("POST", path, token, `{"answer": ""}`)
	if rv := obj(t, out["review"]); status != http.StatusCreated || rv["practice"] != true || rv["verdict"] != "incorrect" || rv["answer"] != "" {
		t.Fatalf(`POST again {"answer": ""}: %d %v`, status, out)
	}
	if c, _ := lib.ReviewCounts(ctx, motto); c.Total != 1 || c.Practice != 1 {
		t.Errorf("review counts after a blank attempt: %+v", c)
	}
}
